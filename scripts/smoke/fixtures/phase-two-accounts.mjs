import { openPhaseTwoDatabase } from "../../site/local-phase-two-db.mjs";
import { createAccountsApi } from "../../../site/accounts/api.js";

export async function makeAccountsFixture({ withMaintainer = false } = {}) {
  const { DB, close } = await openPhaseTwoDatabase();
  let now = Date.now();
  let providerCalls = 0;
  const appApi = createAccountsApi({
    internalAccounts: true,
    providers: { github: { clientId: "fixture_id", clientSecret: "fixture_secret" } },
    allowedIdentities: (withMaintainer ? ["101", "202", "303"] : ["101", "202"])
      .map((subject) => ({ issuer: "https://github.com", subject })),
    ...(withMaintainer && { maintainerIdentities: [{ issuer: "https://github.com", subject: "303" }] }),
    deps: {
      now: () => now,
      fetch: async (target, options) => {
        providerCalls++;
        if (target === "https://github.com/login/oauth/access_token") {
          const code = new URLSearchParams(options.body).get("code");
          if (code === "fixture_provider_failure") {
            return globalThis.Response.json({ error: "fixture-private-provider-error" }, { status: 502 });
          }
          const valid = /^fixture_(101|202|303)$/.test(code);
          return valid
            ? globalThis.Response.json({ access_token: code, token_type: "bearer", scope: "" })
            : globalThis.Response.json({}, { status: 401 });
        }
        if (target === "https://api.github.com/user") {
          const id = Number(options.headers.Authorization.slice("Bearer fixture_".length));
          return globalThis.Response.json({ id, login: `fixture_${id}`, name: `Fixture ${id}` });
        }
        throw new Error("Unexpected synthetic provider request");
      },
    },
  });
  return {
    appApi,
    appEnv: { DB },
    advance: (delta) => { now += delta; },
    providerCalls: () => providerCalls,
    close,
    callback(authorizationUrl, { subject = 101, cancel = false, providerFailure = false } = {}) {
      const parameters = new URL(authorizationUrl).searchParams;
      const url = new URL(parameters.get("redirect_uri"));
      url.searchParams.set("state", parameters.get("state"));
      if (cancel) url.searchParams.set("error", "access_denied");
      else url.searchParams.set("code", providerFailure ? "fixture_provider_failure" : `fixture_${subject}`);
      return url;
    },
  };
}
