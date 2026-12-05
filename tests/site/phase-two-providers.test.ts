import { beforeAll, expect, test, vi } from "vitest";
import {
  buildAuthorizationUrl,
  exchangeIdentity,
} from "../../site/accounts/providers.js";

const appOrigin = "https://app.example.test";
const flow = {
  state: "az32mbvf542Iyolnp3ak32",
  nonce: "a-different_nonce_Value",
  verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
};
const github = {
  provider: "github",
  appOrigin,
  callbackUrl: `${appOrigin}/api/auth/callback/github`,
  clientId: "github-fixture-id",
  clientSecret: "github-fixture-secret",
};
const google = {
  ...github,
  provider: "google",
  callbackUrl: `${appOrigin}/api/auth/callback/google`,
  clientId: "google-fixture-id",
  clientSecret: "google-fixture-secret",
};
const now = () => Date.UTC(2026, 11, 5);
const seconds = now() / 1000;
const claims = {
  iss: "accounts.google.com",
  sub: "stable-google-subject",
  aud: google.clientId,
  nonce: flow.nonce,
  iat: seconds - 10,
  exp: seconds + 100,
  name: "Synthetic Google",
  email: "fixture@example.test",
};
const googleToken = "https://oauth2.googleapis.com/token";
const googleKeys = "https://www.googleapis.com/oauth2/v3/certs";
const githubToken = "https://github.com/login/oauth/access_token";
const githubProfile = "https://api.github.com/user";
const algorithms = {
  name: "RSASSA-PKCS1-v1_5",
  hash: "SHA-256",
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
};
let keys: CryptoKeyPair[];

beforeAll(async () => {
  keys = await Promise.all(
    ["first", "rotated"].map(() =>
      crypto.subtle.generateKey(algorithms, true, ["sign", "verify"]),
    ),
  );
});

function encodedJson(data: object) {
  return Buffer.from(JSON.stringify(data)).toString("base64url");
}

async function signedToken(
  tokenClaims = claims,
  { index = 0, alg = "RS256" } = {},
) {
  const header = encodedJson({ alg, kid: `key-${index}` });
  const payload = `${header}.${encodedJson(tokenClaims)}`;
  const signature = await crypto.subtle.sign(
    algorithms,
    keys[index].privateKey,
    new TextEncoder().encode(payload),
  );
  return `${payload}.${Buffer.from(signature).toString("base64url")}`;
}

async function signingKey(index: number) {
  return {
    ...(await crypto.subtle.exportKey("jwk", keys[index].publicKey)),
    kid: `key-${index}`,
    use: "sig",
  };
}

test("builds provider-specific URLs with fixed callbacks and S256 PKCE", async () => {
  const gitUrl = await buildAuthorizationUrl(github, flow);
  const googleUrl = await buildAuthorizationUrl(google, flow);
  expect(gitUrl.href.split("?")[0]).toBe(
    "https://github.com/login/oauth/authorize",
  );
  expect(googleUrl.href.split("?")[0]).toBe(
    "https://accounts.google.com/o/oauth2/v2/auth",
  );
  for (const [url, client] of [
    [gitUrl, github],
    [googleUrl, google],
  ] as const) {
    expect(url.searchParams.get("redirect_uri")).toBe(client.callbackUrl);
    expect(url.searchParams.get("state")).toBe(flow.state);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
    expect(url.href).not.toContain(client.clientSecret);
    expect(url.href).not.toContain(flow.verifier);
  }
  expect(gitUrl.searchParams.get("scope")).toBe("");
  expect(gitUrl.searchParams.get("nonce")).toBeNull();
  expect(googleUrl.searchParams.get("scope")).toBe("openid profile");
  expect(googleUrl.searchParams.get("nonce")).toBe(flow.nonce);
});

test("rejects foreign, inexact and insecure callbacks and invalid flow data", async () => {
  for (const callbackUrl of [
    "https://renderer.example.test/api/auth/callback/github",
    `${github.callbackUrl}?joined=1`,
    google.callbackUrl,
  ]) {
    await expect(
      buildAuthorizationUrl({ ...github, callbackUrl }, flow),
    ).rejects.toThrow("Identity provider callback is invalid");
  }
  await expect(
    buildAuthorizationUrl(
      { ...github, appOrigin: "http://app.example.test" },
      flow,
    ),
  ).rejects.toThrow("Identity provider callback is invalid");
  await expect(
    buildAuthorizationUrl(github, { ...flow, verifier: "short" }),
  ).rejects.toThrow("Identity provider correlation is invalid");
  await expect(
    buildAuthorizationUrl(google, { ...flow, nonce: "" }),
  ).rejects.toThrow("Identity provider correlation is invalid");
});

test("exchanges a GitHub code and uses the verified numeric user identifier", async () => {
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url === githubToken) {
      expect(init.method).toBe("POST");
      expect(init.body?.toString()).toContain(`code_verifier=${flow.verifier}`);
      expect(init.body?.toString()).toContain(
        `client_secret=${github.clientSecret}`,
      );
      return Response.json({
        access_token: "gho_fixture",
        token_type: "bearer",
        scope: "",
      });
    }
    expect(url).toBe(githubProfile);
    expect(init.headers).toMatchObject({ Authorization: "Bearer gho_fixture" });
    return Response.json({
      id: 7001,
      name: "Synthetic GitHub",
      login: "renamable",
      email: "fixture@example.test",
    });
  });
  expect(
    await exchangeIdentity(github, flow, "code", { fetch: fetcher }),
  ).toEqual({
    issuer: "https://github.com",
    subject: "7001",
    displayName: "Synthetic GitHub",
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  for (const [, init] of fetcher.mock.calls)
    expect(init.redirect).toBe("error");
});

test("rejects GitHub scope escalation and malformed user identifiers", async () => {
  const fetcher = vi.fn(async (url: string) => {
    expect(url).toBe(githubToken);
    return Response.json({
      access_token: "gho_fixture",
      token_type: "bearer",
      scope: "repo",
    });
  });
  await expect(
    exchangeIdentity(github, flow, "code", { fetch: fetcher }),
  ).rejects.toThrow("GitHub sign-in token is invalid");
  expect(fetcher).toHaveBeenCalledTimes(1);

  const invalidProfile = async (url: string) =>
    Response.json(
      url === githubToken
        ? { access_token: "gho_fixture", token_type: "bearer", scope: "" }
        : { id: "7001", login: "fixture" },
    );
  await expect(
    exchangeIdentity(github, flow, "code", { fetch: invalidProfile }),
  ).rejects.toThrow("GitHub identity is invalid");
});

test("verifies Google signatures, reuses fresh keys and refreshes on key rotation", async () => {
  let token = await signedToken();
  let currentKey = await signingKey(0);
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url === googleToken) {
      expect(init.body?.toString()).toContain("grant_type=authorization_code");
      expect(init.body?.toString()).toContain(`code_verifier=${flow.verifier}`);
      return Response.json({ id_token: token });
    }
    expect(url).toBe(googleKeys);
    return Response.json(
      { keys: [currentKey] },
      { headers: { "Cache-Control": "public, max-age=300" } },
    );
  });
  const verify = () =>
    exchangeIdentity(google, flow, "code", { fetch: fetcher, now });
  const identity = {
    issuer: "https://accounts.google.com",
    subject: claims.sub,
    displayName: claims.name,
  };
  expect(await verify()).toEqual(identity);
  expect(await verify()).toEqual(identity);
  expect(fetcher.mock.calls.filter(([url]) => url === googleKeys)).toHaveLength(
    1,
  );

  token = await signedToken(claims, { index: 1 });
  currentKey = await signingKey(1);
  expect(await verify()).toEqual(identity);
  expect(fetcher.mock.calls.filter(([url]) => url === googleKeys)).toHaveLength(
    2,
  );
});

test("rejects a tampered Google signature, invalid algorithm and wrong claims", async () => {
  const key = await signingKey(0);
  const original = await signedToken();
  const [header, , sig] = original.split(".");
  const invalidTokens = [
    `${header}.${encodedJson({ ...claims, sub: "different-subject" })}.${sig}`,
    await signedToken(claims, { alg: "HS256" }),
    await signedToken({ ...claims, iss: "https://different.example.test" }),
    await signedToken({ ...claims, aud: "different-client" }),
    await signedToken({ ...claims, nonce: "different-nonce" }),
    await signedToken({ ...claims, exp: seconds }),
    await signedToken({ ...claims, sub: "" }),
    await signedToken({ ...claims, azp: "different-client" }),
  ];
  let token: string;
  const fetcher = async (url: string) =>
    Response.json(url === googleToken ? { id_token: token } : { keys: [key] });
  for (token of invalidTokens) {
    await expect(
      exchangeIdentity(google, flow, "code", { fetch: fetcher, now }),
    ).rejects.toThrow("Google identity could not be verified");
  }
});
