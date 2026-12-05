import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createAccountsApi } from "../../site/accounts/api.js";
import { openPhaseTwoDatabase } from "../site/local-phase-two-db.mjs";
import { makeAccountsFixture } from "./fixtures/phase-two-accounts.mjs";

const appOrigin = "http://localhost:8788";
const route = "/playground/index.html";
const rendererOrigin = "http://127.0.0.1:8789";
const sketches = "/api/sketches";
const originalId = "a".repeat(64);
const revisedId = "b".repeat(64);
const neutralId = "c".repeat(64);
const archiveId = "d".repeat(64);
const newRuntimeId = "e".repeat(64);
const unknownRuntimeId = "f".repeat(64);
const component = "component:o2:TerrainSurface:Hill:relief";
const defaults = [{
  name: component, label: "Relief", min: 0, max: 2, step: 0.01, value: 0.6,
  control: "relief", identity: "component:o2:TerrainSurface:Hill", instance: "Hill",
  output: "o2", group: "Surface", unit: "world units", live: true,
}];
const preset = "terrain-component-pilot-jsx";
const upstream = {
  source: "solid().out()",
  parameterDefaults: defaults,
  parameterValues: { [component]: 0.6 },
  runtimeVersion: "triode@1.2.3",
  dependencies: ["/playground/assets/index-abcdef.js"],
  sourceDependencies: [],
  preset,
  mode: null,
  rendererPath: route,
};
const original = {
  snapshot: upstream,
  attribution: {
    revisionId: originalId, exampleId: preset, title: "Terrain Component Pilot",
    sourceUrl: "https://example.com/source", license: { name: "GPL-3.0", url: "https://example.com/license" },
  },
};
const neutral = {
  snapshot: { ...upstream, source: "", preset: null, parameterDefaults: [], parameterValues: {} },
  attribution: null,
};
const context = {
  appOrigin,
  routes: { [route]: { kind: "current", path: route } },
  catalog: { [preset]: { id: preset } },
  sourceRevisions: { [originalId]: original, [neutralId]: neutral },
};
const edited = {
  source: '// Guest edit – exact Unicode\nconst ref = "https://example.com/revised.png";\nsolid().out()',
  parameterDefaults: defaults,
  parameterValues: { [component]: 1.24 },
  preset,
  mode: null,
};

async function checkMigration() {
  const directory = await mkdtemp(join(tmpdir(), "triode-private-revisions-"));
  const file = join(directory, "phase-two.sqlite");
  try {
    const old = new DatabaseSync(file);
    try {
      old.exec(await readFile(new URL("../../site/accounts/migrations/0001_accounts.sql", import.meta.url), "utf8"));
      old.exec("INSERT INTO accounts VALUES ('existing', 'https://github.com', '101', 'Original profile')");
      old.exec("INSERT INTO hearts VALUES ('existing', 'test-exemplar')");
    } finally {
      old.close();
    }
    for (let index = 0; index < 2; index++) {
      const { DB, close } = await openPhaseTwoDatabase(file);
      try {
        assert.equal((await DB.prepare("SELECT display_name FROM accounts").first()).display_name, "Original profile");
        assert.equal((await DB.prepare("SELECT example_id FROM hearts").first()).example_id, "test-exemplar");
        assert.equal(await DB.prepare("SELECT id FROM private_sketches").first(), null);
      } finally {
        close();
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function syntheticClient(fixture) {
  const cookies = new Map();
  let csrf;
  async function send(path, { method = "GET", data, origin = appOrigin, useCsrf = true } = {}) {
    const headers = { Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; ") };
    if (method !== "GET") headers.Origin = origin;
    if (useCsrf && csrf) headers["X-CSRF-Token"] = csrf;
    if (data) headers["Content-Type"] = "application/json";
    const response = await fixture.appApi(new globalThis.Request(new URL(path, appOrigin), {
      method, headers, body: data ? JSON.stringify(data) : undefined,
    }), context, fixture.appEnv);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";");
      const [key, value] = pair.split("=");
      if (value) cookies.set(key, value);
      else cookies.delete(key);
    }
    return response;
  }
  async function expect(status, path, options) {
    const response = await send(path, options);
    const data = await response.json();
    assert.equal(response.status, status, data.error);
    return data;
  }
  const start = (intent) => expect(200, "/api/auth/start/github", { method: "POST", data: { intent, returnPath: route } });
  async function finish(flow, options, status = "success") {
    const response = await send(fixture.callback(flow.authorizationUrl, options));
    assert.equal(response.status, 303);
    assert.equal(new URL(response.headers.get("Location")).searchParams.get("auth"), status);
    ({ csrf } = await expect(200, "/api/me"));
  }
  const mutate = (status, path, data, method = "POST") => expect(status, path, { method, data });
  const resume = (flow) => mutate(200, "/api/auth/resume", { state: flow.state });
  return { send, expect, start, finish, mutate, resume };
}

await checkMigration();
const fixture = await makeAccountsFixture();
try {
  const first = syntheticClient(fixture);
  const second = syntheticClient(fixture);
  const guest = syntheticClient(fixture);
  const fork = { kind: "fork", id: preset, revisionId: originalId };

  const cancelled = await guest.start(fork);
  await guest.finish(cancelled, { cancel: true }, "cancel");
  assert.equal(await fixture.appEnv.DB.prepare("SELECT id FROM private_sketches").first(), null);

  const failed = await guest.start(fork);
  await guest.finish(failed, { providerFailure: true }, "failed");
  assert.equal(await fixture.appEnv.DB.prepare("SELECT id FROM private_sketches").first(), null);

  const flow = await first.start(fork);
  // A new package is active before the user completes sign-in.
  context.sourceRevisions = {
    [neutralId]: neutral,
    [archiveId]: {
      snapshot: { ...neutral.snapshot, source: "solid(0.1).out()", preset: "", mode: "continuous" },
      attribution: { ...original.attribution, revisionId: archiveId, exampleId: "archive-box" },
    },
    [revisedId]: {
      snapshot: { ...upstream, source: "osc().out()", parameterDefaults: [{ ...defaults[0], value: 1.8 }] },
      attribution: { ...original.attribution, revisionId: revisedId, title: "Updated Terrain Pilot" },
    },
  };
  await first.finish(flow);
  assert.deepEqual(await first.resume(flow), { intent: fork });
  assert.deepEqual(await first.resume(flow), { intent: fork });
  await second.finish(await second.start(), { subject: 202 });

  const data = {
    requestId: randomUUID(), baseRevisionId: originalId, fork: true, flow: flow.state,
    title: "Terrain fork", snapshot: edited,
  };
  await second.mutate(403, sketches, data);
  await first.mutate(403, sketches, { ...data, flow: cancelled.state });
  await first.mutate(403, sketches, { ...data, flow: failed.state });
  await first.mutate(403, sketches, { ...data, baseRevisionId: revisedId });
  await first.mutate(400, sketches, { ...data, snapshot: undefined });
  await first.mutate(400, sketches, { ...data, snapshot: { ...edited, mode: "restart" } });
  await first.expect(403, sketches, { method: "POST", data, origin: rendererOrigin });
  await first.expect(403, sketches, { method: "POST", data, useCsrf: false });

  const duplicate = await Promise.all([
    first.mutate(200, sketches, data), first.mutate(200, sketches, data),
  ]);
  assert.deepEqual(duplicate[0], duplicate[1]);
  const { sketch: forked } = duplicate[0];
  const detail = `${sketches}/${forked.id}`;
  assert.equal(forked.revisionId, forked.startingRevisionId);
  assert.deepEqual(forked.attribution, original.attribution);
  const pinned = await fixture.appEnv.DB.prepare("SELECT snapshot FROM catalog_revisions WHERE id = ?")
    .bind(originalId).first();
  assert.deepEqual(JSON.parse(pinned.snapshot), upstream);
  assert.deepEqual(forked.snapshot, {
    ...upstream,
    ...edited,
    sourceDependencies: ["https://example.com/revised.png"],
  });
  assert.deepEqual(await first.expect(200, detail), { sketch: forked });
  await first.mutate(409, sketches, { ...data, requestId: randomUUID(), title: "Second use of flow" });

  const checkpointData = {
    requestId: randomUUID(), expectedRevisionId: forked.revisionId, editorRevisionId: neutralId, snapshot: edited,
  };
  const checkpoints = detail + "/checkpoints";
  const { checkpoint } = await first.mutate(200, checkpoints, checkpointData);
  assert.deepEqual(await first.mutate(200, checkpoints, checkpointData), { checkpoint });
  const checkpointPath = checkpoints + "/" + checkpoint.id;
  assert.deepEqual(await first.expect(200, checkpointPath), { checkpoint: { ...checkpoint, snapshot: forked.snapshot } });

  const modified = {
    ...edited, source: "noise().out()", parameterValues: { [component]: 0.22 },
    parameterDefaults: [{ ...defaults[0], authoredDefault: true }],
  };
  const put = {
    requestId: randomUUID(), expectedRevisionId: forked.revisionId, editorRevisionId: neutralId, title: "Edited fork",
    snapshot: { ...modified, runtimeVersion: "untrusted", dependencies: [], rendererPath: "/elsewhere" },
  };
  const { sketch: changed } = await first.mutate(200, detail, put, "PUT");
  assert.deepEqual(await first.mutate(200, detail, put, "PUT"), { sketch: changed });
  await first.mutate(409, detail, { ...put, requestId: randomUUID() }, "PUT");
  assert.equal(changed.startingRevisionId, forked.revisionId);
  assert.deepEqual(changed.attribution, forked.attribution);
  assert.equal(changed.snapshot.source, modified.source);
  assert.deepEqual(changed.snapshot.parameterDefaults, modified.parameterDefaults);
  await first.mutate(400, detail, {
    ...put, requestId: randomUUID(), expectedRevisionId: changed.revisionId,
    snapshot: { ...modified, parameterDefaults: [{ ...defaults[0], authoredDefault: "true" }] },
  }, "PUT");
  assert.deepEqual(changed.snapshot.parameterValues, modified.parameterValues);
  assert.equal(changed.snapshot.runtimeVersion, upstream.runtimeVersion);
  assert.equal(changed.snapshot.rendererPath, route);
  assert.deepEqual(changed.snapshot.dependencies, upstream.dependencies);
  assert.deepEqual(changed.snapshot.sourceDependencies, []);
  assert.deepEqual((await first.expect(200, detail + "/revisions/" + forked.revisionId)).revision.snapshot, forked.snapshot);

  const restore = { requestId: randomUUID(), expectedRevisionId: changed.revisionId };
  const { sketch: restored } = await first.mutate(200, checkpointPath + "/restore", restore);
  assert.deepEqual(await first.mutate(200, checkpointPath + "/restore", restore), { sketch: restored });
  assert.deepEqual(restored.snapshot, forked.snapshot);
  assert.notEqual(restored.revisionId, changed.revisionId);
  assert.notEqual(restored.revisionId, forked.revisionId);
  assert.deepEqual(await first.expect(200, checkpoints), { checkpoints: [checkpoint] });
  assert.deepEqual(await first.expect(200, detail), { sketch: restored });
  assert.deepEqual(await first.mutate(200, sketches, data), { sketch: forked });

  for (const path of [detail, checkpoints, checkpointPath, detail + "/revisions/" + forked.revisionId]) {
    await second.expect(404, path);
    await guest.expect(401, path);
  }
  await second.mutate(404, checkpointPath + "/restore", restore);
  await guest.mutate(401, checkpoints, checkpointData);
  assert.deepEqual(await second.expect(200, sketches), { sketches: [] });

  const { sketch: saved } = await first.mutate(200, sketches, {
    requestId: randomUUID(), baseRevisionId: neutralId, title: "New sketch",
    snapshot: { ...edited, preset: null, source: "// " + "ü".repeat(37000) },
  });
  assert.equal(saved.snapshot.source.length, 37003);
  assert.equal(saved.attribution, null);
  const { sketches: list } = await first.expect(200, sketches);
  assert.equal(list.length, 2);
  assert.ok(list.every((item) => item.rendererPath === route && !Object.hasOwn(item, "snapshot")));

  const { sketch: archived } = await second.mutate(200, sketches, {
    requestId: randomUUID(), baseRevisionId: archiveId, title: "Archive fork", fork: true,
  });
  assert.equal(archived.snapshot.source, "solid(0.1).out()");
  assert.equal(archived.attribution.exampleId, "archive-box");

  const concurrent = await Promise.allSettled(["Branch A", "Branch B"].map((title) =>
    first.send(detail, { method: "PUT", data: {
      ...put, requestId: randomUUID(), expectedRevisionId: restored.revisionId, title,
    } }),
  ));
  assert.ok(concurrent.every(({ status }) => status === "fulfilled"));
  assert.deepEqual(concurrent.map(({ value }) => value.status).sort(), [200, 409]);

  const active = (await first.expect(200, detail)).sketch;
  const newRuntime = {
    runtimeVersion: "triode@1.2.4",
    dependencies: ["/playground/assets/index-changed.js"],
  };
  context.sourceRevisions[newRuntimeId] = { ...neutral, snapshot: { ...neutral.snapshot, ...newRuntime } };
  delete context.sourceRevisions[neutralId];
  const resave = {
    requestId: randomUUID(), expectedRevisionId: active.revisionId, editorRevisionId: newRuntimeId, snapshot: edited,
  };
  await first.mutate(412, detail, { ...resave, editorRevisionId: unknownRuntimeId }, "PUT");
  await first.mutate(412, detail, { ...resave, editorRevisionId: originalId }, "PUT");
  assert.deepEqual((await first.expect(200, detail)).sketch, active);

  const { checkpoint: oldTab } = await first.mutate(200, checkpoints, {
    ...resave, requestId: randomUUID(), editorRevisionId: neutralId,
  });
  const retained = (await first.expect(200, checkpoints + "/" + oldTab.id)).checkpoint;
  assert.deepEqual(retained.snapshot, forked.snapshot);

  const { sketch: updated } = await first.mutate(200, detail, resave, "PUT");
  assert.deepEqual(updated.snapshot, { ...forked.snapshot, ...newRuntime });
  assert.equal(updated.startingRevisionId, forked.revisionId);
  assert.deepEqual(await first.mutate(200, detail, put, "PUT"), { sketch: changed });

  const { checkpoint: currentCheckpoint } = await first.mutate(200, checkpoints, {
    ...resave, requestId: randomUUID(), expectedRevisionId: updated.revisionId,
  });
  const savedCheckpoint = (await first.expect(200, checkpoints + "/" + currentCheckpoint.id)).checkpoint;
  assert.deepEqual(savedCheckpoint.snapshot, updated.snapshot);
  const { sketch: recovered } = await first.mutate(200, checkpointPath + "/restore", {
    requestId: randomUUID(), expectedRevisionId: updated.revisionId,
  });
  assert.deepEqual(recovered.snapshot, forked.snapshot);
  assert.deepEqual((await first.expect(200, detail + "/revisions/" + forked.revisionId)).revision.snapshot, forked.snapshot);


  await assert.rejects(async () => fixture.appEnv.DB.prepare(
    "UPDATE private_sketch_revisions SET snapshot = '{}' WHERE id = ?",
  ).bind(forked.revisionId).run(), /immutable/);
  const closed = await createAccountsApi()(new globalThis.Request(new URL(detail, appOrigin)), context, fixture.appEnv);
  assert.equal(closed.status, 401);
  const renderer = await fixture.appApi(new globalThis.Request(new URL(detail, rendererOrigin)), context, fixture.appEnv);
  assert.equal(renderer.status, 404);
  console.log("Verified private migration, synthetic identity, catalog pinning, immutable revisions, retries, concurrent saves and owner-only restore.");
} finally {
  fixture.close();
}
