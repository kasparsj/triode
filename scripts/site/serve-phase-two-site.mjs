import { chmod, mkdir, open, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { configuredProviders, createAccountsApi } from "../../site/accounts/api.js";
import { createAppWorker, createRendererWorker } from "../../site/phase-two/worker.js";

const defaultPackageDirectory = fileURLToPath(new URL("../../.omx/builds/phase-two-site/", import.meta.url));
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function localAssets(directory) {
  return {
    async fetch(request) {
      const file = new URL(request.url).pathname;
      try {
        const body = await readFile(path.join(directory, file));
        return new globalThis.Response(body, {
          headers: { "Content-Type": mimeTypes[path.extname(file)] || "application/octet-stream" },
        });
      } catch (error) {
        if (error.code === "ENOENT") return new globalThis.Response(null, { status: 404 });
        throw error;
      }
    },
  };
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

function loopbackAdapter(context) {
  return createServer(async (request, response) => {
    try {
      const pathOnly = request.url?.startsWith("/") && !request.url.startsWith("//");
      const url = pathOnly && new URL(request.url, context.origin);
      const knownOrigin = url && url.origin === context.origin && request.headers.host === url.host;
      const headers = knownOrigin ? request.headers : {};
      const forbidden = ["CONNECT", "TRACE", "TRACK"].includes(request.method);
      const method = knownOrigin ? (forbidden ? "OPTIONS" : request.method) : "GET";
      const stream = method === "GET" || method === "HEAD" ? {} : { body: Readable.toWeb(request), duplex: "half" };
      const target = knownOrigin ? (forbidden ? new URL("/", context.origin) : url) : "http://invalid.localhost/";
      const result = await context.worker.fetch(new globalThis.Request(target, { method, headers, ...stream }), context.env);
      for (const [name, value] of result.headers) {
        if (name !== "set-cookie") response.setHeader(name, value);
      }
      const cookies = result.headers.getSetCookie();
      if (cookies.length) response.setHeader("Set-Cookie", cookies);
      response.writeHead(result.status);
      if (result.body) await pipeline(Readable.fromWeb(result.body), response);
      else response.end();
    } catch {
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end("Site response unavailable");
    }
  });
}

export async function startPhaseTwoSite({
  appPort = 0, rendererPort = 0, directory = defaultPackageDirectory, appApi = createAccountsApi(), appEnv,
} = {}) {
  const manifest = JSON.parse(await readFile(path.join(directory, "manifest.json"), "utf8"));
  const appContext = { env: { ...appEnv, ASSETS: localAssets(path.join(directory, "app")) } };
  const rendererContext = { env: { ASSETS: localAssets(path.join(directory, "renderer")) } };
  const app = loopbackAdapter(appContext);
  const renderer = loopbackAdapter(rendererContext);
  try {
    await listen(app, appPort);
    await listen(renderer, rendererPort);
    const appOrigin = `http://localhost:${app.address().port}`;
    const rendererOrigin = `http://127.0.0.1:${renderer.address().port}`;
    const config = { manifest, appOrigin, rendererOrigin };
    appContext.origin = appOrigin;
    appContext.worker = createAppWorker({ ...config, appApi });
    rendererContext.origin = rendererOrigin;
    rendererContext.worker = createRendererWorker(config);
    return { appOrigin, rendererOrigin, stop: () => Promise.all([close(app), close(renderer)]) };
  } catch (error) {
    await Promise.all([close(app), close(renderer)]);
    throw error;
  }
}

async function localAccounts(appPort) {
  if (process.env.TRIODE_PHASE_TWO_INTERNAL_ACCOUNTS !== "1") return {};
  if (!Number.isInteger(appPort) || appPort < 1 || appPort > 65535) {
    throw new Error("Internal accounts require a fixed TRIODE_PHASE_TWO_APP_PORT for provider callbacks");
  }
  let allowedIdentities;
  try {
    allowedIdentities = JSON.parse(process.env.TRIODE_PHASE_TWO_ACCOUNT_ALLOWLIST);
  } catch {
    throw new Error("TRIODE_PHASE_TWO_ACCOUNT_ALLOWLIST must be a JSON array of provider issuer and subject pairs");
  }
  let maintainerIdentities;
  try {
    maintainerIdentities = JSON.parse(process.env.TRIODE_PHASE_FOUR_MAINTAINER_ALLOWLIST ?? "[]");
    if (!Array.isArray(maintainerIdentities)) throw new Error();
  } catch {
    throw new Error("TRIODE_PHASE_FOUR_MAINTAINER_ALLOWLIST must be a JSON array of provider issuer and subject pairs");
  }
  const providers = {};
  for (const provider of ["github", "google"]) {
    const prefix = "TRIODE_PHASE_TWO_" + provider.toUpperCase();
    const clientId = process.env[prefix + "_CLIENT_ID"];
    const clientSecret = process.env[prefix + "_CLIENT_SECRET"];
    if (clientId && clientSecret) providers[provider] = { clientId, clientSecret };
  }
  if (!configuredProviders(providers, allowedIdentities).length) {
    throw new Error("Supply provider credentials and an allowlisted provider subject for internal accounts");
  }

  const database = fileURLToPath(new URL("../../.omx/data/phase-two-accounts.sqlite", import.meta.url));
  await mkdir(path.dirname(database), { mode: 0o700, recursive: true });
  const file = await open(database, "a", 0o600);
  await file.close();
  await chmod(database, 0o600);
  const { openPhaseTwoDatabase } = await import("./local-phase-two-db.mjs");
  const { DB, close } = await openPhaseTwoDatabase(database);
  return {
    appApi: createAccountsApi({ internalAccounts: true, providers, allowedIdentities, maintainerIdentities }),
    appEnv: { DB },
    close,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const appPort = Number(process.env.TRIODE_PHASE_TWO_APP_PORT || 0);
  const { close: closeDatabase, ...accounts } = await localAccounts(appPort);
  try {
    const site = await startPhaseTwoSite({
      appPort,
      rendererPort: Number(process.env.TRIODE_PHASE_TWO_RENDERER_PORT || 0),
      ...accounts,
    });
    console.log(`App ${site.appOrigin}\nRenderer ${site.rendererOrigin}`);
    const stop = async () => {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
      await site.stop();
      closeDatabase?.();
    };
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
  } catch (error) {
    closeDatabase?.();
    throw error;
  }
}
