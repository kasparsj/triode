import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openPhaseTwoDatabase } from "../site/local-phase-two-db.mjs";
import { startPhaseTwoSite } from "../site/serve-phase-two-site.mjs";
import { makeAccountsFixture } from "./fixtures/phase-two-accounts.mjs";

const fixture = await makeAccountsFixture();
const site = await startPhaseTwoSite(fixture);
const example = "textured-box-jsx";
const archive = "archive-box";
const route = "/triode/docs/latest/playground/index.html";

async function checkPersistentMigration() {
  const directory = await mkdtemp(path.join(tmpdir(), "triode-local-accounts-"));
  const filename = path.join(directory, "accounts.sqlite");
  try {
    let database = await openPhaseTwoDatabase(filename);
    try {
      await database.DB.prepare("INSERT INTO accounts VALUES (?, ?, ?, ?)").bind(
        "local", "https://github.com", "101", "Durable fixture",
      ).run();
    } finally {
      database.close();
    }
    database = await openPhaseTwoDatabase(filename);
    try {
      const account = await database.DB.prepare("SELECT display_name FROM accounts WHERE id = ?").bind("local").first();
      assert.equal(account.display_name, "Durable fixture");
    } finally {
      database.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function browser() {
  const cookies = new Map();
  let csrf;
  async function send(path, { method = "GET", data, origin = site.appOrigin, auth = true } = {}) {
    const headers = { Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; ") };
    if (method !== "GET") headers.Origin = origin;
    if (auth && csrf) headers["X-CSRF-Token"] = csrf;
    if (data) headers["Content-Type"] = "application/json";
    const response = await globalThis.fetch(new URL(path, site.appOrigin), {
      method, headers, body: data ? JSON.stringify(data) : undefined, redirect: "manual",
    });
    for (const header of response.headers.getSetCookie()) {
      const field = header.slice(0, header.indexOf(";"));
      const name = field.slice(0, field.indexOf("="));
      const value = field.slice(field.indexOf("=") + 1);
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response;
  }
  async function start(intent, returnPath = route) {
    const result = await send("/api/auth/start/github", { method: "POST", data: { intent, returnPath } });
    assert.equal(result.status, 200);
    const cookie = result.headers.get("Set-Cookie");
    assert.match(cookie, /__Host-triode-flow-/);
    assert.match(cookie, /; Secure; HttpOnly; SameSite=Lax/);
    const flow = await result.json();
    assert.match(flow.state, /^[A-Za-z0-9_-]{43}$/);
    return flow;
  }
  async function finish(flow, options) {
    const result = await send(fixture.callback(flow.authorizationUrl, options));
    assert.equal(result.status, 303);
    return result;
  }
  async function me() {
    const result = await (await send("/api/me")).json();
    csrf = result.csrf;
    return result;
  }
  const member = (id = example) => send("/api/hearts/" + id).then((response) => response.json());
  const write = (desired, options = {}, id = example) =>
    send("/api/hearts/" + id, { ...options, method: desired ? "PUT" : "DELETE" });
  const resume = (flow) => send("/api/auth/resume", { method: "POST", data: { state: flow.state } });
  return { send, start, finish, me, member, write, resume };
}

async function checkCallbackFailures(guest) {
  const { DB } = fixture.appEnv;
  const snapshot = () => DB.prepare(`SELECT
    (SELECT count(*) FROM accounts) AS accounts,
    (SELECT count(*) FROM account_sessions) AS sessions,
    (SELECT count(*) FROM account_returns) AS returns,
    (SELECT count(*) FROM account_flows) AS flows,
    (SELECT count(*) FROM hearts) AS hearts`).first();
  const initial = await snapshot();
  const diagnostics = [];
  const warn = console.warn;
  console.warn = (...message) => diagnostics.push(message);
  try {
    const intent = { kind: "heart", id: example, selected: true };
    async function checkFailure(flow, options) {
      const callback = await guest.finish(flow, options);
      const target = new URL(callback.headers.get("Location"));
      assert.equal(target.origin, site.appOrigin);
      assert.equal(target.pathname, route);
      assert.deepEqual([...target.searchParams], [["auth", "failed"], ["flow", flow.state]]);
      const cookies = callback.headers.getSetCookie();
      assert.equal(cookies.length, 1);
      assert.match(cookies[0], /^__Host-triode-flow-[a-zA-Z0-9_-]+=; Path=\/; Max-Age=0;/);
      assert.deepEqual(await snapshot(), initial);
      assert.equal((await guest.me()).profile, null);
      const calls = fixture.providerCalls();
      const replay = await guest.finish(flow);
      assert.equal(new URL(replay.headers.get("Location")).searchParams.get("auth"), "cancel");
      assert.equal(fixture.providerCalls(), calls);
    }

    await checkFailure(await guest.start(intent), { providerFailure: true });

    const flow = await guest.start(intent);
    await DB.prepare(`CREATE TEMP TRIGGER fail_session_creation BEFORE INSERT ON account_sessions
      BEGIN SELECT RAISE(ABORT, 'fixture-private-database-error'); END`).run();
    try {
      await checkFailure(flow);
    } finally {
      await DB.prepare("DROP TRIGGER fail_session_creation").run();
    }
    assert.deepEqual(diagnostics, [
      ["Triode sign-in failed", "provider-exchange"],
      ["Triode sign-in failed", "session-creation"],
    ]);
  } finally {
    console.warn = warn;
  }
}

try {
  await checkPersistentMigration();
  const first = browser();
  const second = browser();
  const guest = browser();
  assert.deepEqual(await guest.me(), { enabled: true, profile: null, csrf: null, providers: ["github"] });
  assert.equal((await guest.write(true)).status, 401);
  assert.equal((await guest.write(true, {}, "unknown")).status, 404);
  assert.equal((await globalThis.fetch(site.rendererOrigin + "/api/me")).status, 404);

  assert.equal((await first.send("/api/auth/start/github", {
    method: "POST", data: { returnPath: site.rendererOrigin + route },
  })).status, 400);
  await checkCallbackFailures(guest);

  const flow = await first.start({ kind: "heart", id: example, selected: true });
  const callsBeforeUncorrelated = fixture.providerCalls();
  const noCookie = await second.finish(flow);
  assert.equal(new URL(noCookie.headers.get("Location")).searchParams.get("auth"), "cancel");
  assert.equal(fixture.providerCalls(), callsBeforeUncorrelated);
  assert.deepEqual(await guest.member(), { count: 0, selected: false });

  const signedIn = await first.finish(flow);
  const target = new URL(signedIn.headers.get("Location"));
  assert.equal(target.pathname, route);
  assert.equal(target.searchParams.get("auth"), "success");
  assert.equal(target.searchParams.get("flow"), flow.state);
  const cookies = signedIn.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  assert.ok(cookies[1].startsWith("__Host-triode-session="));
  assert.match(cookies[1], /; Secure; HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(cookies[1], /Domain=/i);
  assert.equal((await first.me()).profile.displayName, "Fixture 101");
  assert.equal((await first.member()).count, 0);

  const resumes = await Promise.all([first.resume(flow), first.resume(flow)]);
  for (const response of resumes) {
    assert.deepEqual(await response.json(), { intent: { kind: "heart", id: example, count: 1, selected: true } });
  }
  assert.equal(await first.write(false).then((response) => response.status), 200);
  assert.deepEqual(await first.resume(flow).then((response) => response.json()), {
    intent: { kind: "heart", id: example, count: 0, selected: false },
  });
  const calls = fixture.providerCalls();
  assert.equal(new URL((await first.finish(flow)).headers.get("Location")).searchParams.get("auth"), "cancel");
  assert.equal(fixture.providerCalls(), calls);
  assert.deepEqual(await guest.member(), { count: 0, selected: false });

  for (const [options, expected] of [[{ auth: false }, 403], [{ origin: site.rendererOrigin }, 403]]) {
    assert.equal((await first.write(true, options)).status, expected);
  }
  const additions = await Promise.all([first.write(true), first.write(true)]);
  for (const response of additions) assert.deepEqual(await response.json(), { count: 1, selected: true });

  const secondFlow = await second.start({ kind: "fork" });
  await second.finish(secondFlow, { subject: 202 });
  assert.equal((await second.me()).profile.displayName, "Fixture 202");
  assert.deepEqual(await second.resume(secondFlow).then((response) => response.json()), { intent: { kind: "fork" } });
  assert.deepEqual(await second.resume(secondFlow).then((response) => response.json()), { intent: null });
  assert.deepEqual(await second.member(), { count: 1, selected: false });
  assert.deepEqual(await second.write(true).then((response) => response.json()), { count: 2, selected: true });
  assert.deepEqual(await guest.member(), { count: 2, selected: false });
  const removals = await Promise.all([first.write(false), first.write(false)]);
  for (const response of removals) assert.deepEqual(await response.json(), { count: 1, selected: false });

  assert.deepEqual(await first.write(true, {}, archive).then((response) => response.json()), { count: 1, selected: true });
  const gallery = await first.send("/api/hearts").then((response) => response.json());
  assert.equal(Object.keys(gallery.hearts).length, 49);
  assert.deepEqual(gallery.hearts[archive], await first.member(archive));
  assert.deepEqual(gallery.hearts[example], await first.member());
  assert.equal((await first.send("/api/me", { method: "PATCH", data: { displayName: "x".repeat(81) } })).status, 400);
  const profile = await first.send("/api/me", {
    method: "PATCH", data: { displayName: "  Fixture profile <plain text>  " },
  }).then((response) => response.json());
  assert.equal(profile.profile.displayName, "Fixture profile <plain text>");
  assert.equal((await second.me()).profile.displayName, "Fixture 202");

  const cancel = await guest.start({ kind: "heart", id: archive, selected: true });
  const canceled = new URL((await guest.finish(cancel, { cancel: true })).headers.get("Location"));
  assert.equal(canceled.pathname, route);
  assert.equal(canceled.searchParams.get("auth"), "cancel");
  assert.equal((await guest.me()).profile, null);
  const denied = await guest.start({ kind: "heart", id: archive, selected: true });
  assert.equal(new URL((await guest.finish(denied, { subject: 303 })).headers.get("Location")).searchParams.get("auth"), "cancel");
  assert.equal((await guest.me()).profile, null);
  const expire = await guest.start({ kind: "heart", id: archive, selected: true });
  fixture.advance(10 * 60 * 1000 + 1);
  assert.equal(new URL((await guest.finish(expire)).headers.get("Location")).searchParams.get("auth"), "cancel");
  assert.equal((await guest.me()).profile, null);
  assert.deepEqual(await guest.member(archive), { count: 1, selected: false });

  assert.equal((await first.send("/api/auth/sign-out", { method: "POST" })).status, 204);
  assert.equal((await first.me()).profile, null);
  assert.equal((await first.write(true)).status, 401);
  await first.finish(await first.start());
  assert.equal((await first.me()).profile.displayName, "Fixture profile <plain text>");
  fixture.advance(8 * 60 * 60 * 1000 + 1);
  assert.equal((await first.me()).profile, null);
  assert.equal((await first.write(true)).status, 401);
  console.log("Verified local profile, two-account hearts, sign-in recovery, cancel, failure, expiry, retry and sign-out.");
} finally {
  await site.stop();
  fixture.close();
}
