import { publicationForkBase, validPublicationId } from "./publications.js";
import { sourceDependencies } from "../playground-r3f/source-dependencies.js";

const idPattern = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const validId = new RegExp("^" + idPattern + "$");
const routePattern = new RegExp(
  "^/api/sketches(?:/(" + idPattern + ")(?:/(checkpoints|revisions)(?:/(" + idPattern + ")(/restore)?)?)?)?$",
);
const revisionPattern = /^[a-f0-9]{64}$/;
const flowPattern = /^[A-Za-z0-9_-]{43}$/;
const maxInputBytes = 1024 * 1024;
const sketchColumns = `s.id, s.starting_revision_id, r.id AS revision_id, r.title, r.created_at,
  c.renderer_path, c.attribution`;
const sketchQuery = `FROM private_sketches s
  JOIN catalog_revisions c ON c.id = s.base_revision_id
  JOIN private_sketch_revisions r ON r.sketch_id = s.id`;

export function matchPrivateSketch(urlPath) {
  const match = routePattern.exec(urlPath);
  if (!match) return null;
  const [, id, collection, revision, restore] = match;
  if (collection === "revisions" && (!revision || restore)) return null;
  return { id, collection, revision, restore: Boolean(restore) };
}

function boundedString(value, maximum) {
  return typeof value === "string" && value.length <= maximum;
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parameterName(name) {
  return boundedString(name, 2048) && name.length > 0 &&
    !Object.hasOwn(Object.prototype, name) && name !== "prototype";
}

const descriptorText = ["label", "control", "identity", "instance", "output", "group", "unit", "componentAlias"];
const descriptorKeys = new Set(["name", "min", "max", "step", "value", "live", "authoredDefault", "options", ...descriptorText]);

function descriptorValid(descriptor) {
  if (!object(descriptor) || !parameterName(descriptor.name) || !boundedString(descriptor.label, 2048)) return false;
  return ["min", "max", "step", "value"].every((key) => Number.isFinite(descriptor[key])) &&
    descriptor.min <= descriptor.max && descriptor.step > 0 &&
    descriptorText.every((key) => descriptor[key] === undefined || boundedString(descriptor[key], 2048)) &&
    (descriptor.live === undefined || typeof descriptor.live === "boolean") &&
    (descriptor.authoredDefault === undefined || typeof descriptor.authoredDefault === "boolean") &&
    (descriptor.options === undefined || (Array.isArray(descriptor.options) && descriptor.options.length <= 512 &&
      descriptor.options.every((option) => object(option) && boundedString(option.label, 2048) &&
        Number.isFinite(option.value) && Object.keys(option).every((key) => ["label", "value"].includes(key))))) &&
    Object.keys(descriptor).every((key) => descriptorKeys.has(key));
}

function editableSnapshot(value) {
  if (!object(value)) return null;
  const { source, parameterDefaults, parameterValues, preset, mode } = value;
  if (!boundedString(source, 128 * 1024) ||
    !Array.isArray(parameterDefaults) || parameterDefaults.length > 1024 || !parameterDefaults.every(descriptorValid) ||
    new Set(parameterDefaults.map(({ name }) => name)).size !== parameterDefaults.length ||
    !object(parameterValues) || Object.keys(parameterValues).length > 1024 ||
    !Object.entries(parameterValues).every(([name, number]) => parameterName(name) && Number.isFinite(number)) ||
    !(preset === null || preset === "" || (boundedString(preset, 128) && /^[a-z0-9][a-z0-9._/-]*$/i.test(preset))) ||
    ![null, "continuous", "restart"].includes(mode)) return null;
  return { source, parameterDefaults, parameterValues, preset, mode };
}

function matchesEditor(edited, saved) {
  return (edited.preset || "") === (saved.preset || "") &&
    (edited.mode === null) === (saved.mode === null);
}

function revisionSnapshot(base, edited) {
  if (!edited) return JSON.stringify(base);
  return JSON.stringify({ ...base, ...edited, sourceDependencies: sourceDependencies(edited.source) });
}

function titleInput(value) {
  if (typeof value !== "string") return null;
  const title = value.trim();
  return title && [...title].length <= 120 && !/[\u0000-\u001f\u007f-\u009f]/.test(title) ? title : null;
}

function outputSketch(row) {
  const sketch = {
    id: row.id,
    title: row.title,
    revisionId: row.revision_id,
    startingRevisionId: row.starting_revision_id,
    rendererPath: row.renderer_path,
    attribution: row.attribution === null ? null : JSON.parse(row.attribution),
    updatedAt: row.created_at,
  };
  if (row.snapshot !== undefined) sketch.snapshot = JSON.parse(row.snapshot);
  return sketch;
}

function outputCheckpoint(row) {
  return { id: row.revision_id, createdAt: row.created_at };
}

function lookupBase(context, revisionId) {
  const { sourceRevisions } = context;
  return typeof revisionId === "string" && revisionPattern.test(revisionId) &&
    sourceRevisions && Object.hasOwn(sourceRevisions, revisionId) ? sourceRevisions[revisionId] : null;
}

function insertBase(db, revisionId, base) {
  return db.prepare(`INSERT INTO catalog_revisions (id, renderer_path, snapshot, attribution)
    VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(
    revisionId, base.snapshot.rendererPath, JSON.stringify(base.snapshot),
    base.attribution ? JSON.stringify(base.attribution) : null,
  );
}

export async function prepareForkSource(context, intent) {
  if (validPublicationId(intent.id)) {
    const base = await publicationForkBase(context, intent.id, intent.revisionId);
    return base ? insertBase(context.db, intent.revisionId, base) : null;
  }
  const base = lookupBase(context, intent.revisionId);
  if (!base?.attribution || base.attribution.exampleId !== intent.id) return null;
  return insertBase(context.db, intent.revisionId, base);
}

async function savedBase(context, revisionId) {
  const row = await context.db.prepare("SELECT snapshot, attribution FROM catalog_revisions WHERE id = ?")
    .bind(revisionId).first();
  if (row) return {
    snapshot: JSON.parse(row.snapshot),
    attribution: row.attribution ? JSON.parse(row.attribution) : null,
  };
  return lookupBase(context, revisionId);
}

async function editorRuntimeSeed(context, revisionId, rendererPath) {
  const seed = await savedBase(context, revisionId);
  return seed && !seed.attribution && seed.snapshot.rendererPath === rendererPath ? seed : null;
}

function readSketch({ db, session }, id) {
  return db.prepare(`SELECT ${sketchColumns}, r.snapshot ${sketchQuery}
    WHERE s.account_id = ? AND s.id = ? AND r.id = s.draft_revision_id`).bind(session.id, id).first();
}

async function readPrivate({ db, session, json, deny }, { id, collection, revision }) {
  if (!id) {
    const { results } = await db.prepare(`SELECT ${sketchColumns} ${sketchQuery}
      WHERE s.account_id = ? AND r.id = s.draft_revision_id
      ORDER BY s.updated_at DESC, s.id`).bind(session.id).all();
    return json({ sketches: results.map(outputSketch) });
  }
  if (!collection) {
    const row = await readSketch({ db, session }, id);
    return row ? json({ sketch: outputSketch(row) }) : deny(404);
  }
  if (!revision) {
    const [sketch, checkpoints] = await db.batch([
      db.prepare("SELECT id FROM private_sketches WHERE account_id = ? AND id = ?").bind(session.id, id),
      db.prepare(`SELECT r.id AS revision_id, r.created_at FROM private_sketch_revisions r
        JOIN private_sketches s ON s.id = r.sketch_id
        WHERE s.account_id = ? AND s.id = ? AND r.kind = 'checkpoint'
        ORDER BY r.created_at DESC, r.id`).bind(session.id, id),
    ]);
    return sketch.results.length ? json({ checkpoints: checkpoints.results.map(outputCheckpoint) }) : deny(404);
  }
  const row = await db.prepare(`SELECT r.id AS revision_id, r.kind, r.created_at, r.snapshot
    FROM private_sketch_revisions r JOIN private_sketches s ON s.id = r.sketch_id
    WHERE s.account_id = ? AND s.id = ? AND r.id = ?${collection === "checkpoints" ? " AND r.kind = 'checkpoint'" : ""}`)
    .bind(session.id, id, revision).first();
  if (!row) return deny(404);
  const saved = { ...outputCheckpoint(row), snapshot: JSON.parse(row.snapshot) };
  return collection === "checkpoints" ? json({ checkpoint: saved }) : json({ revision: { ...saved, kind: row.kind } });
}

function creationReceipt({ db, session }, requestId, flow) {
  return db.prepare(`SELECT ${sketchColumns}, r.request_hash, r.snapshot ${sketchQuery}
    WHERE s.account_id = ? AND (s.create_request_id = ? OR s.return_state = ?)
      AND r.id = s.starting_revision_id`).bind(session.id, requestId, flow).first();
}

async function createSketch(context, body) {
  const { db, session, now, digest, json, deny } = context;
  const { baseRevisionId, fork, requestId, publicationId } = body;
  const state = body.flow ?? null;
  const title = titleInput(body.title);
  if (!title || !(fork === undefined || fork === true) ||
    typeof baseRevisionId !== "string" || !revisionPattern.test(baseRevisionId) ||
    (state !== null && (!fork || typeof state !== "string" || !flowPattern.test(state))) ||
    (publicationId !== undefined && (!fork || !validPublicationId(publicationId)))) return deny(400);
  const requested = body.snapshot === undefined && fork ? null : editableSnapshot(body.snapshot);
  if (!requested && (!fork || body.snapshot !== undefined)) return deny(400);
  const requestHash = await digest(JSON.stringify({ baseRevisionId, fork: Boolean(fork), state, title, requested, publicationId }));
  const finish = (row) => row?.request_hash === requestHash ? json({ sketch: outputSketch(row) }) : deny(409);

  const prior = await creationReceipt(context, requestId, state);
  if (prior) return finish(prior);
  const base = publicationId === undefined
    ? await savedBase(context, baseRevisionId)
    : await publicationForkBase(context, publicationId, baseRevisionId);
  if (!base || base.attribution?.publicationId !== publicationId) return deny(404);
  if (Boolean(fork) !== Boolean(base.attribution)) return deny(400);
  // Archive-only demos have source but no editable preset to flush.
  if (requested ? !matchesEditor(requested, base.snapshot) : Boolean(base.snapshot.preset) && publicationId === undefined) {
    return deny(400);
  }

  const saved = revisionSnapshot(base.snapshot, requested);
  const sketchId = crypto.randomUUID();
  const revisionId = crypto.randomUUID();
  const conditions = ["1"];
  const args = [];
  if (state !== null) {
    conditions.push(`EXISTS (SELECT 1 FROM account_returns
      WHERE state = ? AND session_hash = ? AND expires_at > ? AND intent_kind = 'fork' AND fork_revision_id = ?)`);
    args.push(state, session.tokenHash, now, baseRevisionId);
  }
  if (publicationId !== undefined) {
    conditions.push("EXISTS (SELECT 1 FROM publications WHERE id = ? AND base_revision_id = ? AND status = 'active')");
    args.push(publicationId, baseRevisionId);
  }

  await db.batch([
    insertBase(db, baseRevisionId, base),
    db.prepare(`INSERT INTO private_sketches
      (id, account_id, base_revision_id, starting_revision_id, draft_revision_id, create_request_id,
        return_state, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${conditions.join(" AND ")} ON CONFLICT DO NOTHING`)
      .bind(sketchId, session.id, baseRevisionId, revisionId, revisionId, requestId, state, now, now, ...args),
    db.prepare(`INSERT INTO private_sketch_revisions
      (id, sketch_id, request_id, request_hash, title, snapshot, created_at, kind)
      SELECT ?, id, ?, ?, ?, ?, ?, 'draft' FROM private_sketches WHERE id = ? AND account_id = ?`)
      .bind(revisionId, requestId, requestHash, title, saved, now, sketchId, session.id),
  ]);
  const result = await creationReceipt(context, requestId, state);
  return result ? finish(result) : deny(state === null ? 409 : 403);
}

async function saveRevision(context, route, body, checkpoint) {
  const { db, session, now, digest, json, deny } = context;
  const { id, revision: restoreFrom } = route;
  const { requestId, expectedRevisionId, editorRevisionId } = body;
  if (!restoreFrom && (typeof editorRevisionId !== "string" || !revisionPattern.test(editorRevisionId))) return deny(400);
  if ((!checkpoint || expectedRevisionId !== undefined) &&
    (typeof expectedRevisionId !== "string" || !validId.test(expectedRevisionId))) return deny(400);
  const title = body.title === undefined ? null : titleInput(body.title);
  if (body.title !== undefined && (!title || checkpoint || restoreFrom)) return deny(400);
  const requested = restoreFrom ? null : editableSnapshot(body.snapshot);
  if ((!restoreFrom && !requested) || (restoreFrom && body.snapshot !== undefined)) return deny(400);

  const current = await readSketch(context, id);
  if (!current) return deny(404);
  const requestHash = await digest(JSON.stringify({ expectedRevisionId, editorRevisionId, restoreFrom, checkpoint, title, requested }));
  const receipt = () => db.prepare(`SELECT ${sketchColumns}, r.request_hash, r.snapshot ${sketchQuery}
    WHERE s.account_id = ? AND s.id = ? AND r.request_id = ?`).bind(session.id, id, requestId).first();
  const finish = (row) => {
    if (row?.request_hash !== requestHash) return deny(409);
    return checkpoint ? json({ checkpoint: outputCheckpoint(row) }) : json({ sketch: outputSketch(row) });
  };
  const existing = await receipt();
  if (existing) return finish(existing);
  if (expectedRevisionId !== undefined && current.revision_id !== expectedRevisionId) return deny(409);

  const live = JSON.parse(current.snapshot);
  if (requested && !matchesEditor(requested, live)) return deny(400);
  let snapshot;
  let editorSeed;
  if (restoreFrom) {
    const row = await db.prepare(`SELECT r.snapshot FROM private_sketch_revisions r
      JOIN private_sketches s ON s.id = r.sketch_id
      WHERE s.account_id = ? AND s.id = ? AND r.id = ? AND r.kind = 'checkpoint'`)
      .bind(session.id, id, restoreFrom).first();
    if (!row) return deny(404);
    snapshot = row.snapshot;
  } else {
    editorSeed = await editorRuntimeSeed(context, editorRevisionId, current.renderer_path);
    if (!editorSeed) return deny(412);
    const { runtimeVersion, dependencies } = editorSeed.snapshot;
    snapshot = revisionSnapshot({ ...live, runtimeVersion, dependencies }, requested);
  }

  const revisionId = crypto.randomUUID();
  const kind = checkpoint ? "checkpoint" : "draft";
  const statements = [
    ...(editorSeed ? [insertBase(db, editorRevisionId, editorSeed)] : []),
    db.prepare(`INSERT INTO private_sketch_revisions
      (id, sketch_id, request_id, request_hash, title, snapshot, created_at, kind)
      SELECT ?, id, ?, ?, ?, ?, ?, ? FROM private_sketches
      WHERE account_id = ? AND id = ? AND (draft_revision_id = ? OR ? IS NULL)
      ON CONFLICT(sketch_id, request_id) DO NOTHING`)
      .bind(revisionId, requestId, requestHash, title ?? current.title, snapshot, now, kind,
        session.id, id, expectedRevisionId ?? null, expectedRevisionId ?? null),
  ];
  if (!checkpoint) {
    statements.push(db.prepare(`UPDATE private_sketches SET draft_revision_id = ?, updated_at = ?
      WHERE account_id = ? AND id = ? AND EXISTS (
        SELECT 1 FROM private_sketch_revisions WHERE sketch_id = ? AND id = ?
      )`).bind(revisionId, now, session.id, id, id, revisionId));
  }
  await db.batch(statements);
  return finish(await receipt());
}

export async function handlePrivateSketch(request, context, route) {
  const { deny, jsonInput, session } = context;
  if (!session) return deny(401);
  if (request.method === "GET" && !route.restore) return readPrivate(context, route);

  const create = request.method === "POST" && !route.id;
  const save = request.method === "PUT" && route.id && !route.collection;
  const checkpoint = request.method === "POST" && route.collection === "checkpoints" && !route.revision;
  const restore = request.method === "POST" && route.restore;
  if (!create && !save && !checkpoint && !restore) return deny(405);

  const body = await jsonInput(request, maxInputBytes);
  if (typeof body?.requestId !== "string" || !validId.test(body.requestId)) return deny(400);
  return create ? createSketch(context, body) : saveRevision(context, route, body, checkpoint);
}
