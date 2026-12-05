import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPhaseTwoDatabase } from "../site/local-phase-two-db.mjs";
import { makeAccountsFixture } from "./fixtures/phase-two-accounts.mjs";

const appOrigin = "http://localhost:8788";
const rendererPath = "/playground/index.html";
const galleryPath = "/";
const sketches = "/api/sketches";
const publications = "/api/publications";
const reportQueue = "/api/moderation/reports";
const editorId = "a".repeat(64);
const catalogId = "b".repeat(64);
const license = { name: "AGPL-3.0-only", url: "https://example.com/license" };
const attribution = {
  revisionId: catalogId, exampleId: "test-sketch", title: "Catalog sketch", sourceUrl: "https://example.com/source", license,
  upstreamCredit: "Original example source", upstreamUrl: "https://example.com/upstream",
  upstreamLicense: { name: "MIT", url: "https://example.com/upstream-license" },
};
const parameterDefaults = [{ name: "depth", label: "Depth", min: 0, max: 1, step: 0.1, value: 0.4 }];
const snapshot = {
  source: "solid(1).out()", parameterDefaults, parameterValues: { depth: 0.6 }, preset: "test-sketch", mode: null,
};
const catalogSnapshot = {
  ...snapshot, rendererPath, runtimeVersion: "triode@1.2.3", dependencies: ["/playground/assets/index.js"],
  sourceDependencies: [],
};
const routes = {
  [rendererPath]: { kind: "current", path: rendererPath },
  [galleryPath]: { kind: "gallery", path: galleryPath },
  "/index.html": { kind: "gallery", path: "/index.html" },
};
const context = {
  appOrigin,
  routes,
  catalog: { "test-sketch": { id: "test-sketch" } },
  sourceRevisions: {
    [catalogId]: { snapshot: catalogSnapshot, attribution },
    [editorId]: { snapshot: { ...catalogSnapshot, preset: "" }, attribution: null },
  },
};

// A real 2x2 JPEG frame, used to check byte-for-byte asset delivery.
const jpeg = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCQAUgdf//Z";
const preview = "data:image/jpeg;base64," + jpeg;
const withRequestId = (body) => ({ ...body, requestId: randomUUID() });
const publicUrl = (id) => "/s/" + id;
const moderatorPublication = (id) => "/api/moderation/publications/" + id;

async function verifyMigration() {
  const parent = new URL("../../.omx/", import.meta.url);
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(new URL("phase-four-api-", parent).pathname);
  const file = join(dir, "accounts.sqlite");
  try {
    const old = new DatabaseSync(file);
    try {
      for (const migration of ["0001_accounts.sql", "0002_private_sketches.sql"]) {
        old.exec(await readFile(new URL("../../site/accounts/migrations/" + migration, import.meta.url), "utf8"));
      }
      old.exec(`PRAGMA user_version = 2;
        INSERT INTO accounts VALUES ('owner', 'https://github.com', '101', 'Original profile');
        INSERT INTO hearts VALUES ('owner', 'test-sketch');
        INSERT INTO catalog_revisions VALUES ('base', '/playground/index.html', '{}', NULL);
        BEGIN;
        INSERT INTO private_sketches VALUES ('sketch', 'owner', 'base', 'draft', 'draft', 'create', NULL, 1, 1);
        INSERT INTO private_sketch_revisions VALUES ('draft', 'sketch', 'create', 'hash', 'draft', 'Old draft', '{}', 1);
        INSERT INTO private_sketch_revisions VALUES ('cp', 'sketch', 'checkpoint', 'hash', 'checkpoint', 'Old draft', '{}', 2);
        COMMIT;`);
    } finally {
      old.close();
    }
    for (let index = 0; index < 2; index++) {
      const { DB, close } = await openPhaseTwoDatabase(file);
      try {
        assert.equal((await DB.prepare("PRAGMA user_version").first()).user_version, 3);
        assert.equal((await DB.prepare("SELECT display_name FROM accounts").first()).display_name, "Original profile");
        assert.equal((await DB.prepare("SELECT example_id FROM hearts").first()).example_id, "test-sketch");
        assert.equal((await DB.prepare("SELECT draft_revision_id FROM private_sketches").first()).draft_revision_id, "draft");
        assert.equal((await DB.prepare("SELECT id FROM private_sketch_revisions WHERE kind = 'checkpoint'").first()).id, "cp");
        assert.equal(await DB.prepare("SELECT id FROM publications").first(), null);
      } finally {
        close();
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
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
    assert.equal(response.status, status, `${options?.method ?? "GET"} ${path}: ${data.error ?? ""}`);
    return data;
  }
  const write = (status, path, data, method = "POST", options) => expect(status, path, { method, data, ...options });
  const start = (returnPath, intent) => write(200, "/api/auth/start/github", { intent, returnPath });
  async function finish(flow, returnPath, { subject, outcome = "success", ...options } = {}) {
    const response = await send(fixture.callback(flow.authorizationUrl, { subject, ...options }));
    assert.equal(response.status, 303);
    const location = new URL(response.headers.get("Location"));
    assert.equal(location.pathname, returnPath);
    assert.equal(location.searchParams.get("auth"), outcome);
    const info = await expect(200, "/api/me");
    csrf = info.csrf;
    return info;
  }
  const signIn = async (subject) => finish(await start(rendererPath), rendererPath, { subject });
  const resume = (flow) => write(200, "/api/auth/resume", { state: flow.state });
  return { send, expect, write, start, finish, signIn, resume };
}

await verifyMigration();
const fixture = await makeAccountsFixture({ withMaintainer: true });
try {
  const owner = syntheticClient(fixture);
  const guest = syntheticClient(fixture);
  const visitor = syntheticClient(fixture);
  const moderator = syntheticClient(fixture);
  const heartGuest = syntheticClient(fixture);

  assert.equal((await owner.signIn(101)).maintainer, undefined);
  assert.equal((await moderator.signIn(303)).maintainer, true);
  assert.deepEqual(await guest.expect(200, publications), { publications: [] });

  const { sketch } = await owner.write(200, sketches, withRequestId({
    baseRevisionId: catalogId, title: "Pinned title", fork: true, snapshot,
  }));
  const privatePath = sketches + "/" + sketch.id;
  const ownerPublication = privatePath + "/publication";
  const checkpoints = privatePath + "/checkpoints";
  const { checkpoint } = await owner.write(200, checkpoints, withRequestId({
    expectedRevisionId: sketch.revisionId, editorRevisionId: editorId, snapshot,
  }));
  await guest.expect(401, ownerPublication);
  await guest.write(401, ownerPublication, { revisionId: sketch.revisionId, preview });
  await moderator.expect(404, ownerPublication);
  await moderator.write(404, ownerPublication, { revisionId: sketch.revisionId, preview });
  await moderator.expect(404, privatePath);
  assert.deepEqual(await owner.expect(200, ownerPublication), { publication: null, license });
  await owner.write(403, ownerPublication, { revisionId: sketch.revisionId, preview }, "POST", { useCsrf: false });
  await owner.write(400, ownerPublication, { revisionId: sketch.revisionId, preview });
  const publishInput = withRequestId({ revisionId: sketch.revisionId, preview });
  await owner.write(400, ownerPublication, { ...publishInput, preview: "data:image/svg+xml,test" });
  await owner.write(400, ownerPublication, { ...publishInput, preview: "data:image/jpeg;base64,YQ==" });
  await owner.write(409, ownerPublication, { ...publishInput, revisionId: checkpoint.id });
  const { publication: published } = await owner.write(201, ownerPublication, publishInput);
  assert.deepEqual((await owner.write(200, ownerPublication, publishInput)).publication, published);
  assert.equal(published.revisionId, sketch.revisionId);
  assert.deepEqual(published.heart, { count: 0, selected: false });
  const publicPath = publicUrl(published.id);
  const detailPath = publications + "/" + published.id;
  const previewFile = async () => {
    const response = await guest.send(published.previewUrl);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), "image/jpeg");
    assert.equal(Buffer.from(await response.arrayBuffer()).toString("base64"), jpeg);
  };
  await previewFile();
  const { publication: pinned } = await guest.expect(200, detailPath);
  assert.deepEqual(pinned.snapshot, catalogSnapshot);
  assert.deepEqual(pinned.attribution, attribution);
  assert.deepEqual(pinned.license, license);
  assert.equal(pinned.title, "Pinned title");
  assert.equal(pinned.author, "Fixture 101");
  const gallery = await guest.expect(200, publications);
  const { revisionId: _revision, ...card } = published;
  assert.deepEqual(gallery.publications, [card]);

  const { sketch: updated } = await owner.write(200, privatePath, withRequestId({
    expectedRevisionId: sketch.revisionId, editorRevisionId: editorId,
    title: "Draft-only title", snapshot: { ...snapshot, source: "solid(0).out()", parameterValues: { depth: 0.1 } },
  }), "PUT");
  assert.notEqual(updated.revisionId, pinned.revisionId);
  assert.deepEqual((await guest.expect(200, detailPath)).publication, pinned);
  await previewFile();
  await owner.write(409, ownerPublication, withRequestId({ revisionId: updated.revisionId, preview }));
  assert.equal((await owner.expect(200, ownerPublication)).publication.title, pinned.title);

  const heartPath = detailPath + "/heart";
  await guest.write(401, heartPath, undefined, "PUT");
  const heartIntent = { kind: "heart", id: pinned.id, selected: true };
  await heartGuest.write(400, "/api/auth/start/github", { returnPath: rendererPath, intent: heartIntent });
  const cancelled = await heartGuest.start(publicPath, heartIntent);
  await heartGuest.finish(cancelled, publicPath, { cancel: true, outcome: "cancel" });
  assert.deepEqual(await guest.expect(200, heartPath), { count: 0, selected: false });
  const heartFlow = await heartGuest.start(galleryPath, heartIntent);
  assert.equal((await heartGuest.finish(heartFlow, galleryPath, { subject: 202 })).maintainer, undefined);
  const applied = { intent: { kind: "heart", id: pinned.id, count: 1, selected: true } };
  assert.deepEqual(await heartGuest.resume(heartFlow), applied);
  assert.deepEqual(await heartGuest.resume(heartFlow), applied);
  assert.deepEqual(await heartGuest.write(200, heartPath, undefined, "PUT"), { count: 1, selected: true });
  assert.deepEqual((await heartGuest.expect(200, publications)).publications[0].heart, { count: 1, selected: true });
  assert.deepEqual((await guest.expect(200, detailPath)).publication.heart, { count: 1, selected: false });
  assert.deepEqual(await heartGuest.write(200, heartPath, undefined, "DELETE"), { count: 0, selected: false });
  assert.deepEqual(await heartGuest.write(200, heartPath, undefined, "DELETE"), { count: 0, selected: false });
  assert.deepEqual((await heartGuest.resume(heartFlow)).intent, {
    kind: "heart", id: pinned.id, count: 0, selected: false,
  });

  const fork = { kind: "fork", id: pinned.id, revisionId: pinned.baseRevisionId };
  await visitor.write(400, "/api/auth/start/github", { returnPath: galleryPath, intent: fork });
  const forkFlow = await visitor.start(publicPath, fork);
  await visitor.finish(forkFlow, publicPath, { subject: 202 });
  assert.deepEqual(await visitor.resume(forkFlow), { intent: fork });
  const forkInput = withRequestId({
    baseRevisionId: pinned.baseRevisionId, publicationId: pinned.id, fork: true, flow: forkFlow.state,
    title: "Visitor's private fork", snapshot: { ...snapshot, source: "solid(0.5).out()", parameterValues: { depth: 0.8 } },
  });
  await visitor.write(403, ownerPublication, { publicationId: pinned.id }, "DELETE", { useCsrf: false });
  await visitor.write(404, ownerPublication, { publicationId: pinned.id }, "DELETE");
  const { sketch: forked } = await visitor.write(200, sketches, forkInput);
  assert.deepEqual((await visitor.write(200, sketches, forkInput)).sketch, forked);
  assert.equal(forked.attribution.publicationId, pinned.id);
  assert.equal(forked.attribution.revisionId, pinned.revisionId);
  assert.equal(forked.attribution.sourceUrl, publicPath);
  assert.equal(forked.attribution.author, pinned.author);
  assert.deepEqual(forked.attribution.license, pinned.license);
  assert.deepEqual(forked.attribution.sourceAttribution, attribution);
  assert.equal(forked.snapshot.source, forkInput.snapshot.source);
  assert.deepEqual(forked.snapshot.parameterValues, forkInput.snapshot.parameterValues);
  assert.equal((await guest.expect(200, detailPath)).publication.snapshot.source, snapshot.source);
  await owner.expect(404, sketches + "/" + forked.id);
  await guest.expect(401, sketches + "/" + forked.id);
  await visitor.expect(404, privatePath);

  const reports = detailPath + "/reports";
  await guest.write(403, reports, { reason: "Review this sketch" }, "POST", { origin: "http://127.0.0.1:8789" });
  await guest.write(400, reports, { reason: "  " });
  await visitor.write(403, reports, { reason: "Review this sketch" }, "POST", { useCsrf: false });
  assert.deepEqual(await guest.write(201, reports, { reason: "Review this sketch" }), { acknowledged: true });
  await guest.expect(401, reportQueue);
  await visitor.expect(403, reportQueue);
  await visitor.write(403, moderatorPublication(pinned.id), undefined, "DELETE");
  const reviewed = (await moderator.expect(200, reportQueue)).reports[0];
  assert.equal(reviewed.publicationId, pinned.id);
  assert.equal(reviewed.status, "active");
  assert.equal(reviewed.reason, "Review this sketch");

  const withdrawn = async (item) => {
    await guest.expect(404, publications + "/" + item.id);
    await guest.expect(404, item.previewUrl);
    assert.ok(!(await guest.expect(200, publications)).publications.some(({ id }) => id === item.id));
    const retained = (await owner.expect(200, privatePath)).sketch;
    assert.deepEqual(retained, updated);
    assert.equal((await owner.expect(200, checkpoints + "/" + checkpoint.id)).checkpoint.snapshot.source, snapshot.source);
  };
  await owner.write(400, ownerPublication, undefined, "DELETE");
  const withdrawInput = { publicationId: pinned.id };
  assert.deepEqual(await owner.write(200, ownerPublication, withdrawInput, "DELETE"), { publication: null, license });
  await withdrawn(pinned);
  await guest.write(404, reports, { reason: "Still withdrawn" });
  await visitor.write(404, sketches, withRequestId({ ...forkInput, flow: undefined }));
  await visitor.write(404, sketches, withRequestId({ ...forkInput, publicationId: undefined, flow: undefined }));
  assert.deepEqual((await visitor.expect(200, sketches + "/" + forked.id)).sketch, forked);
  assert.equal((await moderator.expect(200, reportQueue)).reports[0].status, "unpublished");

  const { publication: next } = await owner.write(201, ownerPublication, withRequestId({ revisionId: updated.revisionId, preview }));
  assert.notEqual(next.id, pinned.id);
  await owner.write(409, ownerPublication, withdrawInput, "DELETE");
  await withdrawn(pinned);
  assert.equal((await guest.expect(200, publications + "/" + next.id)).publication.snapshot.source, updated.snapshot.source);
  assert.equal((await guest.send(next.previewUrl)).status, 200);
  assert.ok((await guest.expect(200, publications)).publications.some(({ id }) => id === next.id));
  const newReports = publications + "/" + next.id + "/reports";
  await guest.write(201, newReports, { reason: "Review the new publication" });
  await moderator.write(403, moderatorPublication(next.id), undefined, "DELETE", { useCsrf: false });
  assert.deepEqual(await moderator.write(200, moderatorPublication(next.id), undefined, "DELETE"), { removed: true });
  await withdrawn(next);
  assert.equal((await moderator.expect(200, reportQueue)).reports.find((row) => row.publicationId === next.id).status, "removed");
  await owner.write(409, ownerPublication, withRequestId({ revisionId: updated.revisionId, preview }));
  assert.deepEqual((await fixture.appEnv.DB.prepare("SELECT status, preview FROM publications ORDER BY status").all()).results, [
    Object.assign(Object.create(null), { status: "removed", preview: null }),
    Object.assign(Object.create(null), { status: "unpublished", preview: null }),
  ]);

  const forkPublication = sketches + "/" + forked.id + "/publication";
  const firstPublish = withRequestId({ revisionId: forked.revisionId, preview });
  const replies = await Promise.all([visitor, visitor].map((client) =>
    client.send(forkPublication, { method: "POST", data: firstPublish })));
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 201]);
  const [firstResult, secondResult] = await Promise.all(replies.map((reply) => reply.json()));
  assert.deepEqual(firstResult, secondResult);
  const firstId = firstResult.publication.id;
  await visitor.write(200, forkPublication, { publicationId: firstId }, "DELETE");
  await visitor.write(409, forkPublication, firstPublish);
  assert.deepEqual(await guest.expect(200, publications), { publications: [] });

  const republish = withRequestId(firstPublish);
  const { publication: replacement } = await visitor.write(201, forkPublication, republish);
  assert.notEqual(replacement.id, firstId);
  await visitor.write(409, forkPublication, firstPublish);
  assert.deepEqual(await visitor.write(200, forkPublication, republish), await visitor.expect(200, forkPublication));
  assert.equal((await guest.expect(200, publications)).publications[0].id, replacement.id);

  console.log("Verified additive migration, owner-only pinned publication and JPEG delivery, guest heart sign-in and replay,");
  console.log("private fork and attribution, visitor report, maintainer review/removal, and both withdrawals retaining private data.");
  console.log("Verified stale owner withdrawal leaves the replacement detail, gallery card and preview available.");
  console.log("Verified concurrent publish retries share one release and a withdrawn request cannot republish the same saved revision.");
} finally {
  fixture.close();
}
