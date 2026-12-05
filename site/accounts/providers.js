const providers = Object.freeze({
  github: {
    authorization: "https://github.com/login/oauth/authorize",
    token: "https://github.com/login/oauth/access_token",
    profile: "https://api.github.com/user",
    issuer: "https://github.com",
    scope: "",
  },
  google: {
    authorization: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    keys: "https://www.googleapis.com/oauth2/v3/certs",
    issuer: "https://accounts.google.com",
    scope: "openid profile",
  },
});

const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true });
const keyCache = new WeakMap();
const correlationPattern = /^[a-z0-9_-]{22,128}$/i;
const verifierPattern = /^[a-z0-9._~-]{43,128}$/i;

function providerConfig(config) {
  if (
    !Object.hasOwn(providers, config.provider) ||
    typeof config.clientId !== "string" ||
    !config.clientId ||
    typeof config.clientSecret !== "string" ||
    !config.clientSecret
  ) {
    throw new Error("Identity provider configuration is incomplete");
  }
  const app = new URL(config.appOrigin);
  const localHost =
    app.hostname === "localhost" ||
    app.hostname.endsWith(".localhost") ||
    app.hostname === "127.0.0.1" ||
    app.hostname === "[::1]";
  const allowedCallback = `${app.origin}/api/auth/callback/${config.provider}`;
  if (
    app.origin !== config.appOrigin ||
    !(app.protocol === "https:" || (app.protocol === "http:" && localHost)) ||
    config.callbackUrl !== allowedCallback
  ) {
    throw new Error("Identity provider callback is invalid");
  }
  return providers[config.provider];
}

function validateFlow(provider, flow) {
  if (
    typeof flow.state !== "string" ||
    !correlationPattern.test(flow.state) ||
    typeof flow.verifier !== "string" ||
    !verifierPattern.test(flow.verifier) ||
    (provider === "google" &&
      (typeof flow.nonce !== "string" || !correlationPattern.test(flow.nonce)))
  ) {
    throw new Error("Identity provider correlation is invalid");
  }
}

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function fromBase64Url(value) {
  if (!/^[\w-]+$/.test(value)) throw new Error("Google ID token is malformed");
  return Uint8Array.from(
    atob(value.replaceAll("-", "+").replaceAll("_", "/")),
    (char) => char.charCodeAt(0),
  );
}

export async function buildAuthorizationUrl(config, flow) {
  const provider = providerConfig(config);
  validateFlow(config.provider, flow);
  const challenge = await crypto.subtle.digest(
    "SHA-256",
    encode.encode(flow.verifier),
  );
  const url = new URL(provider.authorization);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    response_type: "code",
    scope: provider.scope,
    state: flow.state,
    code_challenge: base64Url(new Uint8Array(challenge)),
    code_challenge_method: "S256",
  });
  if (config.provider === "google") url.searchParams.set("nonce", flow.nonce);
  else url.searchParams.set("allow_signup", "false");
  return url;
}

async function providerResponse(fetcher, url, init) {
  // Provider credentials never follow a redirect or enter browser-visible state.
  try {
    const response = await fetcher(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return response;
  } catch {
    // Keep provider response details and credentials out of app errors.
  }
  throw new Error("Identity provider request failed");
}

async function json(response) {
  try {
    const data = await response.json();
    if (data && typeof data === "object" && !Array.isArray(data) && !data.error)
      return data;
  } catch {
    // The provider may return a non-JSON error body.
  }
  throw new Error("Identity provider response is invalid");
}

function displayName(value, fallback) {
  if (typeof value !== "string") return fallback;
  const safe = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  return [...safe].slice(0, 80).join("") || fallback;
}

async function githubIdentity(provider, token, fetcher) {
  if (
    typeof token.access_token !== "string" ||
    !/^[a-z0-9_]+$/i.test(token.access_token) ||
    typeof token.token_type !== "string" ||
    token.token_type.toLowerCase() !== "bearer" ||
    (token.scope !== undefined && token.scope !== "")
  ) {
    throw new Error("GitHub sign-in token is invalid");
  }
  const profile = await json(
    await providerResponse(fetcher, provider.profile, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token.access_token}`,
        "User-Agent": "Triode",
        "X-GitHub-Api-Version": "2026-03-10",
      },
    }),
  );
  if (!Number.isSafeInteger(profile.id) || profile.id < 1) {
    throw new Error("GitHub identity is invalid");
  }
  return {
    issuer: provider.issuer,
    subject: String(profile.id),
    displayName: displayName(
      profile.name,
      displayName(profile.login, "GitHub user"),
    ),
  };
}

async function fetchGoogleKeys(provider, fetcher, now) {
  const response = await providerResponse(fetcher, provider.keys, {
    headers: { Accept: "application/json" },
  });
  const { keys } = await json(response);
  if (!Array.isArray(keys)) throw new Error("Google signing keys are invalid");
  const cacheControl = response.headers.get("Cache-Control") || "";
  const maxAge = Number(
    cacheControl.match(/(?:^|,)\s*max-age=(\d+)/i)?.[1] ?? 0,
  );
  const age = Number(response.headers.get("Age") || 0);
  const cacheable = !/(?:^|,)\s*(?:no-store|no-cache)\b/i.test(cacheControl);
  const ttl = cacheable ? Math.max(0, Math.min(3600, maxAge - age)) : 0;
  keyCache.set(fetcher, { keys, expires: now + ttl * 1000 });
  return keys;
}

async function googleSigningKey(provider, kid, fetcher, now) {
  const cached = keyCache.get(fetcher);
  const fresh = cached && cached.expires > now;
  const select = (keys) =>
    keys.filter(
      (key) =>
        key?.kid === kid &&
        key.kty === "RSA" &&
        key.alg === "RS256" &&
        key.use === "sig",
    );
  let matches = select(
    fresh ? cached.keys : await fetchGoogleKeys(provider, fetcher, now),
  );
  if (fresh && matches.length === 0) {
    matches = select(await fetchGoogleKeys(provider, fetcher, now));
  }
  if (matches.length !== 1)
    throw new Error("Google signing key is unavailable");
  return crypto.subtle.importKey("jwk", matches[0], rsa, false, ["verify"]);
}

async function googleIdentity(provider, config, flow, token, fetcher, now) {
  const jwt = token.id_token;
  if (typeof jwt !== "string" || jwt.length > 16 * 1024) {
    throw new Error("Google ID token is invalid");
  }
  const segments = jwt.split(".");
  if (segments.length !== 3) throw new Error("Google ID token is malformed");
  const [encodedHeader, encodedClaims, encodedSignature] = segments;
  const header = JSON.parse(decode.decode(fromBase64Url(encodedHeader)));
  if (
    header?.alg !== "RS256" ||
    typeof header.kid !== "string" ||
    !header.kid ||
    header.crit !== undefined ||
    header.b64 !== undefined
  ) {
    throw new Error("Google ID token header is invalid");
  }
  const key = await googleSigningKey(provider, header.kid, fetcher, now());
  if (
    !(await crypto.subtle.verify(
      rsa,
      key,
      fromBase64Url(encodedSignature),
      encode.encode(`${encodedHeader}.${encodedClaims}`),
    ))
  ) {
    throw new Error("Google ID token signature is invalid");
  }

  const claims = JSON.parse(decode.decode(fromBase64Url(encodedClaims)));
  const audiences = Array.isArray(claims?.aud) ? claims.aud : [claims?.aud];
  const seconds = Math.floor(now() / 1000);
  if (
    !claims ||
    (claims.iss !== provider.issuer && claims.iss !== "accounts.google.com") ||
    audiences.length !== 1 ||
    audiences[0] !== config.clientId ||
    (claims.azp !== undefined && claims.azp !== config.clientId) ||
    !Number.isSafeInteger(claims.exp) ||
    claims.exp <= seconds ||
    !Number.isSafeInteger(claims.iat) ||
    claims.iat > seconds + 60 ||
    claims.iat >= claims.exp ||
    (claims.nbf !== undefined &&
      (!Number.isSafeInteger(claims.nbf) || claims.nbf > seconds)) ||
    claims.nonce !== flow.nonce ||
    typeof claims.sub !== "string" ||
    !/^[\x21-\x7e]{1,255}$/.test(claims.sub)
  ) {
    throw new Error("Google identity claims are invalid");
  }
  return {
    issuer: provider.issuer,
    subject: claims.sub,
    displayName: displayName(claims.name, "Google user"),
  };
}

// The app verifies and consumes the matching callback state before this exchange.
export async function exchangeIdentity(config, flow, code, deps = {}) {
  const provider = providerConfig(config);
  validateFlow(config.provider, flow);
  if (typeof code !== "string" || !/^[\x21-\x7e]{1,2048}$/.test(code)) {
    throw new Error("Identity provider code is invalid");
  }
  const fetcher = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? Date.now;
  const token = await json(
    await providerResponse(fetcher, provider.token, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        code_verifier: flow.verifier,
        redirect_uri: config.callbackUrl,
        ...(config.provider === "google" && {
          grant_type: "authorization_code",
        }),
      }),
    }),
  );
  if (config.provider === "github")
    return githubIdentity(provider, token, fetcher);
  try {
    return await googleIdentity(provider, config, flow, token, fetcher, now);
  } catch {
    throw new Error("Google identity could not be verified");
  }
}
