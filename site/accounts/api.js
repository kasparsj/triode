import {
  activePublication, handlePublication, matchPublication, publicationPathId, validPublicationId, writePublicationHeart,
} from "./publications.js";
import { handlePrivateSketch, matchPrivateSketch, prepareForkSource } from "./private-sketches.js";
import { buildAuthorizationUrl, exchangeIdentity } from "./providers.js";

const sessionCookie = "__Host-triode-session";
const flowCookie = (state) => "__Host-triode-flow-" + state;
const flowTtl = 10 * 60 * 1000;
const sessionTtl = 8 * 60 * 60 * 1000;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const issuers = { github: "https://github.com", google: "https://accounts.google.com" };
const publicRoutes = new Set(["gallery", "current", "original", "viewer", "demo"]);
const blankHeart = { count: 0, selected: false };

function json(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

const deny = (status) => json({ error: {
  400: "Invalid request", 401: "Sign in required", 403: "Action unavailable", 404: "Not found",
  405: "Method not allowed", 409: "The draft changed or the request was already used",
  412: "The editor runtime could not be verified", 503: "Accounts unavailable",
}[status] }, status);

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function digest(token) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function readCookie(request, name) {
  const prefix = name + "=";
  const matches = (request.headers.get("Cookie") ?? "").split(";").map((entry) => entry.trim())
    .filter((entry) => entry.startsWith(prefix));
  const token = matches.length === 1 ? matches[0].slice(prefix.length) : "";
  return tokenPattern.test(token) ? token : null;
}

function cookie(name, value, duration) {
  return `${name}=${value}; Path=/; Max-Age=${Math.floor(duration / 1000)}; Secure; HttpOnly; SameSite=Lax`;
}

function equalToken(expected, received) {
  if (!received || expected.length !== received.length) return false;
  let different = 0;
  for (let index = 0; index < expected.length; index++) {
    different |= expected.charCodeAt(index) ^ received.charCodeAt(index);
  }
  return different === 0;
}

async function jsonInput(request, maximum = 4096) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") ?? "") || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const value = JSON.parse(text + decoder.decode());
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function configuredProviders(providers, allowedIdentities) {
  return Object.keys(issuers).filter((provider) => {
    const config = providers?.[provider];
    return typeof config?.clientId === "string" && config.clientId.trim() &&
      typeof config.clientSecret === "string" && config.clientSecret.trim() &&
      Array.isArray(allowedIdentities) && allowedIdentities.some((identity) =>
        identity?.issuer === issuers[provider] && typeof identity.subject === "string" && identity.subject
      );
  });
}

function providerConfig(provider, options, appOrigin) {
  const { clientId, clientSecret } = options[provider];
  return { provider, clientId, clientSecret, appOrigin, callbackUrl: `${appOrigin}/api/auth/callback/${provider}` };
}

function allowedIdentity(allowed, { issuer, subject }) {
  return allowed.some((identity) => identity.issuer === issuer && identity.subject === subject);
}

function approvedReturnPath(routes, requested) {
  if (publicationPathId(requested)) return requested;
  if (typeof requested !== "string" || !Object.hasOwn(routes, requested)) return null;
  const { kind, path } = routes[requested];
  return publicRoutes.has(kind) ? path : null;
}

function returnRedirect(appOrigin, path, status, state, cookies = []) {
  const target = new URL(path, appOrigin);
  target.searchParams.set("auth", status);
  if (state) target.searchParams.set("flow", state);
  const headers = new Headers({ Location: target.href, "Cache-Control": "no-store" });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, { status: 303, headers });
}

function readIntent(intent, catalog) {
  if (intent === undefined || intent === null) return { kind: null, id: null, desired: null };
  if (intent.kind === "fork") {
    if (intent.revisionId === undefined && intent.id === undefined) return { kind: "fork", id: null, desired: null };
    if (typeof intent.revisionId === "string" && typeof intent.id === "string") {
      return { kind: "fork", id: intent.id, desired: null, revisionId: intent.revisionId };
    }
    return null;
  }
  if (intent.kind === "heart" && typeof intent.id === "string" &&
      (Object.hasOwn(catalog, intent.id) || validPublicationId(intent.id)) &&
      typeof intent.selected === "boolean") {
    return { kind: "heart", id: intent.id, desired: Number(intent.selected) };
  }
  return null;
}

async function startSignIn(request, context) {
  const { db, routes, catalog, config, now } = context;
  const body = await jsonInput(request);
  const returnPath = approvedReturnPath(routes, body?.returnPath);
  const intent = readIntent(body?.intent, catalog);
  if (!returnPath || !intent) return deny(400);
  const detailPublicationId = publicationPathId(returnPath);
  const actionPublicationId = validPublicationId(intent.id) ? intent.id : undefined;
  const galleryHeart = !detailPublicationId && routes[body.returnPath]?.kind === "gallery" && intent.kind === "heart";
  if ((detailPublicationId && intent.kind && actionPublicationId !== detailPublicationId) ||
      (actionPublicationId && !detailPublicationId && !galleryHeart)) return deny(400);
  const publicationId = detailPublicationId ?? actionPublicationId;
  if (publicationId && !await activePublication(db, publicationId)) return deny(404);
  const pin = intent.revisionId === undefined ? null : await prepareForkSource(context, intent);
  if (intent.revisionId !== undefined && !pin) return deny(400);

  const state = randomToken();
  const browserToken = randomToken();
  const verifier = randomToken();
  const nonce = randomToken();
  const authorizationUrl = await buildAuthorizationUrl(config, { state, verifier, nonce });
  await db.batch([
    ...(pin ? [pin] : []),
    db.prepare("DELETE FROM account_flows WHERE expires_at <= ?").bind(now),
    db.prepare("DELETE FROM account_returns WHERE expires_at <= ?").bind(now),
    db.prepare("DELETE FROM account_sessions WHERE expires_at <= ?").bind(now),
    db.prepare(`INSERT INTO account_flows
      (state, provider, browser_hash, verifier, nonce, return_path, intent_kind, example_id, desired, expires_at, fork_revision_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
      state, config.provider, await digest(browserToken), verifier, nonce, returnPath, intent.kind, intent.id,
      intent.desired, now + flowTtl, intent.revisionId ?? null,
    ),
  ]);
  const response = json({ state, authorizationUrl: authorizationUrl.href });
  response.headers.append("Set-Cookie", cookie(flowCookie(state), browserToken, flowTtl));
  return response;
}

async function finishSignIn(request, context) {
  const { db, config, now, routes, allowed, deps } = context;
  const { appOrigin, provider } = config;
  const { searchParams } = new URL(request.url);
  const [state] = searchParams.getAll("state");
  const browserToken = tokenPattern.test(state) && readCookie(request, flowCookie(state));
  if (!browserToken || searchParams.getAll("state").length !== 1) return returnRedirect(appOrigin, "/", "cancel");

  const flow = await db.prepare(`DELETE FROM account_flows
    WHERE state = ? AND provider = ? AND browser_hash = ? RETURNING *`)
    .bind(state, provider, await digest(browserToken)).first();
  if (!flow) return returnRedirect(appOrigin, "/", "cancel");
  const approvedPath = approvedReturnPath(routes, flow.return_path);
  const returnPath = approvedPath ?? "/";
  const clearFlow = cookie(flowCookie(state), "", 0);
  const finish = (outcome) => returnRedirect(appOrigin, returnPath, outcome, state, [clearFlow]);
  const failed = (stage) => {
    console.warn("Triode sign-in failed", stage);
    return finish("failed");
  };
  const codes = searchParams.getAll("code");
  if (flow.expires_at <= now || searchParams.get("error") === "access_denied") return finish("cancel");
  if (searchParams.has("error") || codes.length !== 1 || !codes[0]) return failed("callback-response");

  let identity;
  try {
    identity = await exchangeIdentity(config, { state, verifier: flow.verifier, nonce: flow.nonce }, codes[0], deps);
  } catch {
    return failed("provider-exchange");
  }
  if (!allowedIdentity(allowed, identity)) return finish("cancel");

  try {
    const token = randomToken();
    const tokenHash = await digest(token);
    const previous = readCookie(request, sessionCookie);
    const statements = [
      db.prepare("INSERT OR IGNORE INTO accounts (id, issuer, subject, display_name) VALUES (?, ?, ?, ?)")
        .bind(crypto.randomUUID(), identity.issuer, identity.subject, identity.displayName),
      db.prepare(`INSERT INTO account_sessions (token_hash, account_id, expires_at)
        SELECT ?, id, ? FROM accounts WHERE issuer = ? AND subject = ?`)
        .bind(tokenHash, now + sessionTtl, identity.issuer, identity.subject),
    ];
    if (flow.intent_kind && approvedPath) {
      statements.push(db.prepare(`INSERT INTO account_returns
        (state, session_hash, intent_kind, example_id, desired, expires_at, fork_revision_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind(state, tokenHash, flow.intent_kind, flow.example_id, flow.desired, now + flowTtl, flow.fork_revision_id));
    }
    if (previous) {
      statements.push(db.prepare("DELETE FROM account_sessions WHERE token_hash = ?").bind(await digest(previous)));
    }
    await db.batch(statements);
    return returnRedirect(appOrigin, returnPath, "success", state, [clearFlow, cookie(sessionCookie, token, sessionTtl)]);
  } catch {
    return failed("session-creation");
  }
}

async function activeSession(request, db, now, allowed) {
  const token = readCookie(request, sessionCookie);
  if (!token) return null;
  const tokenHash = await digest(token);
  const row = await db.prepare(`SELECT a.id, a.issuer, a.subject, a.display_name
    FROM account_sessions s JOIN accounts a ON a.id = s.account_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).bind(tokenHash, now).first();
  if (!row || !allowedIdentity(allowed, row)) return null;
  return { ...row, tokenHash, csrf: await digest("csrf:" + token) };
}

function me(providers, session) {
  return json({
    enabled: providers.length > 0,
    profile: session ? { displayName: session.display_name } : null,
    ...(session?.maintainer && { maintainer: true }),
    csrf: session?.csrf ?? null,
    providers,
  });
}

function membershipQuery(db, id, accountId) {
  return db.prepare(`SELECT count(*) AS count, coalesce(max(account_id = ?), 0) AS selected
    FROM hearts WHERE example_id = ?`).bind(accountId, id);
}

const membership = (row) => ({ count: Number(row.count), selected: Boolean(row.selected) });

async function readHearts(db, catalog, session) {
  const hearts = Object.fromEntries(Object.keys(catalog).map((id) => [id, blankHeart]));
  if (db) {
    const { results } = await db.prepare(`SELECT example_id, count(*) AS count,
      coalesce(max(account_id = ?), 0) AS selected FROM hearts GROUP BY example_id`)
      .bind(session?.id ?? null).all();
    for (const row of results) {
      if (Object.hasOwn(hearts, row.example_id)) hearts[row.example_id] = membership(row);
    }
  }
  return json({ hearts });
}

async function writeHeart(db, id, session, desired) {
  const mutation = db.prepare(desired
    ? "INSERT OR IGNORE INTO hearts (account_id, example_id) VALUES (?, ?)"
    : "DELETE FROM hearts WHERE account_id = ? AND example_id = ?").bind(session.id, id);
  const [, summary] = await db.batch([mutation, membershipQuery(db, id, session.id)]);
  return json(membership(summary.results[0]));
}

async function resume(request, { db, catalog, session, now }) {
  const body = await jsonInput(request);
  if (typeof body?.state !== "string" || !tokenPattern.test(body.state)) return deny(400);
  const args = [body.state, session.tokenHash, now];
  const flow = await db.prepare(`SELECT intent_kind, example_id, desired, fork_revision_id FROM account_returns
    WHERE state = ? AND session_hash = ? AND expires_at > ?`).bind(...args).first();
  if (!flow) return json({ intent: null });
  const consume = db.prepare(`UPDATE account_returns SET applied_at = ?
    WHERE state = ? AND session_hash = ? AND expires_at > ? AND applied_at IS NULL`).bind(now, ...args);
  if (flow.intent_kind === "fork") {
    // The creation request claims a revision-bound fork return atomically and can replay its receipt.
    if (flow.fork_revision_id) {
      return json({ intent: { kind: "fork", id: flow.example_id, revisionId: flow.fork_revision_id } });
    }
    const result = await consume.run();
    return json({ intent: result.meta.changes ? { kind: "fork" } : null });
  }
  const id = flow.example_id;
  if (validPublicationId(id)) return writePublicationHeart({ db, session, now, json, deny }, id, flow.desired, args);
  if (!Object.hasOwn(catalog, id)) return json({ intent: null });
  const pending = `SELECT 1 FROM account_returns
    WHERE state = ? AND session_hash = ? AND expires_at > ? AND applied_at IS NULL`;
  const update = db.prepare(flow.desired
    ? `INSERT OR IGNORE INTO hearts (account_id, example_id) SELECT ?, ? WHERE EXISTS (${pending})`
    : `DELETE FROM hearts WHERE account_id = ? AND example_id = ? AND EXISTS (${pending})`)
    .bind(session.id, id, ...args);
  const [, , summary] = await db.batch([update, consume, membershipQuery(db, id, session.id)]);
  return json({ intent: { kind: "heart", id, ...membership(summary.results[0]) } });
}

export function createAccountsApi({
  internalAccounts = false, providers = {}, allowedIdentities = [], maintainerIdentities = [], deps = {},
} = {}) {
  const identities = Array.isArray(allowedIdentities)
    ? allowedIdentities.filter((identity) => typeof identity?.issuer === "string" && typeof identity?.subject === "string")
    : [];
  const providerIds = internalAccounts === true ? configuredProviders(providers, identities) : [];
  const allowed = identities.filter(({ issuer }) => providerIds.some((provider) => issuer === issuers[provider]));
  const maintainers = Array.isArray(maintainerIdentities)
    ? maintainerIdentities.filter((identity) => typeof identity?.issuer === "string" && typeof identity?.subject === "string")
    : [];
  return async (request, { catalog, routes, sourceRevisions, appOrigin }, env) => {
    const url = new URL(request.url);
    const path = url.pathname;
    if (url.origin !== appOrigin) return deny(404);
    const db = env?.DB?.prepare && env?.DB?.batch ? env.DB : null;
    const available = db ? providerIds : [];
    const method = request.method;
    const callback = /^\/api\/auth\/callback\/(github|google)$/.exec(path);
    const start = /^\/api\/auth\/start\/(github|google)$/.exec(path);
    const heart = /^\/api\/hearts\/([a-z0-9-]+)$/.exec(path);
    const privateSketch = matchPrivateSketch(path);
    const publication = matchPublication(path);
    const appWrite = () => request.headers.get("Origin") === appOrigin;
    const now = (deps.now ?? Date.now)();

    try {
      if (callback) {
        if (method !== "GET") return deny(405);
        if (!available.includes(callback[1])) return deny(403);
        const config = providerConfig(callback[1], providers, appOrigin);
        return await finishSignIn(request, { db, config, routes, now, allowed, deps });
      }
      if (start) {
        if (method !== "POST") return deny(405);
        if (!available.includes(start[1]) || !appWrite()) return deny(403);
        const config = providerConfig(start[1], providers, appOrigin);
        return await startSignIn(request, { db, config, routes, catalog, sourceRevisions, now });
      }
      if (!["/api/me", "/api/hearts", "/api/auth/resume", "/api/auth/sign-out"].includes(path) && !heart && !privateSketch && !publication) return null;
      if (heart && !Object.hasOwn(catalog, heart[1])) return deny(404);
      const session = available.length ? await activeSession(request, db, now, allowed) : null;
      if (session) session.maintainer = allowedIdentity(maintainers, session);
      const sketchContext = { db, session, sourceRevisions, now, digest, deny, json, jsonInput };
      if (publication && (method === "GET" || method === "HEAD")) {
        return await handlePublication(request, sketchContext, publication);
      }
      if (method === "GET") {
        if (privateSketch) return await handlePrivateSketch(request, sketchContext, privateSketch);
        if (path === "/api/me") return me(available, session);
        if (path === "/api/hearts") return await readHearts(available.length ? db : null, catalog, session);
        if (heart) {
          return json(available.length ? membership(await membershipQuery(db, heart[1], session?.id ?? null).first()) : blankHeart);
        }
        return deny(405);
      }
      if (publication?.action === "reports" && method === "POST") {
        if (!db || !appWrite() || (session && !equalToken(session.csrf, request.headers.get("X-CSRF-Token")))) return deny(403);
        return await handlePublication(request, sketchContext, publication);
      }
      if (!available.length || !appWrite()) return deny(403);
      if (!session) return deny(401);
      if (!equalToken(session.csrf, request.headers.get("X-CSRF-Token"))) return deny(403);
      if (publication) return await handlePublication(request, sketchContext, publication);
      if (privateSketch) return await handlePrivateSketch(request, sketchContext, privateSketch);
      if (path === "/api/me" && method === "PATCH") {
        const body = await jsonInput(request);
        const name = typeof body?.displayName === "string" ? body.displayName.trim() : "";
        if (!name || [...name].length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) return deny(400);
        await db.prepare("UPDATE accounts SET display_name = ? WHERE id = ?").bind(name, session.id).run();
        return me(available, { ...session, display_name: name });
      }
      if (path === "/api/auth/sign-out" && method === "POST") {
        await db.prepare("DELETE FROM account_sessions WHERE token_hash = ?").bind(session.tokenHash).run();
        return new Response(null, {
          status: 204,
          headers: { "Set-Cookie": cookie(sessionCookie, "", 0), "Cache-Control": "no-store" },
        });
      }
      if (path === "/api/auth/resume" && method === "POST") return await resume(request, { db, catalog, session, now });
      if (heart && (method === "PUT" || method === "DELETE")) {
        return await writeHeart(db, heart[1], session, method === "PUT");
      }
      return deny(405);
    } catch {
      return deny(503);
    }
  };
}
