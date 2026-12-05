const idPattern = "p-[a-f0-9]{16}";
const sketchIdPattern = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const publicationRoute = new RegExp("^/api/publications(?:/(" + idPattern + ")(?:/(preview|heart|reports))?)?$");
const ownerRoute = new RegExp("^/api/sketches/(" + sketchIdPattern + ")/publication$");
const removalRoute = new RegExp("^/api/moderation/publications/(" + idPattern + ")$");
const publicPath = new RegExp("^/s/(" + idPattern + ")$");
const uuidPattern = new RegExp("^" + sketchIdPattern + "$");
const previewLimit = 350 * 1024;
const defaultLicense = {
  name: "AGPL-3.0-only", url: "https://www.gnu.org/licenses/agpl-3.0.html",
};
const publicationQuery = `FROM publications p
  JOIN private_sketch_revisions r ON r.sketch_id = p.sketch_id AND r.id = p.revision_id
  JOIN private_sketches s ON s.id = p.sketch_id
  JOIN catalog_revisions c ON c.id = s.base_revision_id`;
const heartColumns = `(SELECT count(*) FROM publication_hearts h WHERE h.publication_id = p.id) AS count,
  EXISTS (SELECT 1 FROM publication_hearts h WHERE h.publication_id = p.id AND h.account_id = ?) AS selected`;

export function validPublicationId(id) {
  return typeof id === "string" && publicPath.test("/s/" + id);
}

export function publicationPathId(path) {
  return typeof path === "string" ? publicPath.exec(path)?.[1] : undefined;
}

export function matchPublication(path) {
  let match = publicationRoute.exec(path);
  if (match) return { id: match[1], action: match[2] ?? "read" };
  match = ownerRoute.exec(path);
  if (match) return { sketchId: match[1], action: "owner" };
  match = removalRoute.exec(path);
  if (match) return { id: match[1], action: "remove" };
  if (path === "/api/moderation/reports") return { action: "review" };
  return null;
}

function readAttribution(row) {
  return row.attribution ? JSON.parse(row.attribution) : null;
}

const licenseFor = (row) => readAttribution(row)?.license ?? defaultLicense;
const heartSummary = (row) => ({ count: Number(row.count), selected: Boolean(row.selected) });
const summary = (row) => ({
  id: row.id, title: row.title, author: row.author, previewUrl: "/api/publications/" + row.id + "/preview",
  heart: heartSummary(row),
});

export async function publicationForkBase({ db }, id, baseRevisionId) {
  const row = await db.prepare(`SELECT p.revision_id, p.license, p.author, r.title, r.snapshot, c.attribution
    ${publicationQuery} WHERE p.status = 'active' AND p.id = ? AND p.base_revision_id = ?`)
    .bind(id, baseRevisionId).first();
  if (!row) return null;
  const source = readAttribution(row);
  return {
    snapshot: JSON.parse(row.snapshot),
    attribution: {
      publicationId: id, revisionId: row.revision_id, title: row.title, author: row.author,
      sourceUrl: "/s/" + id, license: JSON.parse(row.license),
      ...(source && { sourceAttribution: source }),
    },
  };
}

export function activePublication(db, id) {
  return db.prepare("SELECT 1 FROM publications WHERE id = ? AND status = 'active'").bind(id).first();
}

async function readPublications({ db, session, json, deny }, id) {
  if (!db) return id ? deny(404) : json({ publications: [] });
  const accountId = session?.id ?? null;
  if (!id) {
    const { results } = await db.prepare(`SELECT p.id, p.author, r.title, ${heartColumns}
      ${publicationQuery} WHERE p.status = 'active' ORDER BY p.created_at DESC, p.id`).bind(accountId).all();
    return json({ publications: results.map(summary) });
  }
  const row = await db.prepare(`SELECT p.id, p.author, p.revision_id, p.base_revision_id, p.license, r.title,
    r.snapshot, c.attribution, ${heartColumns}
    ${publicationQuery} WHERE p.status = 'active' AND p.id = ?`).bind(accountId, id).first();
  return row ? json({ publication: {
    ...summary(row), revisionId: row.revision_id, baseRevisionId: row.base_revision_id,
    snapshot: JSON.parse(row.snapshot), attribution: readAttribution(row), license: JSON.parse(row.license),
  } }) : deny(404);
}

function previewBytes(value) {
  if (typeof value !== "string" || value.length > previewLimit || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return null;
    // Inspect JPEG segment headers up to the frame. Avoid serving arbitrarily large decoded images.
    const frames = new Set([0xc0, 0xc1, 0xc2]);
    for (let offset = 2; offset + 8 < bytes.length;) {
      if (bytes[offset++] !== 0xff) return null;
      const marker = bytes[offset++];
      const length = (bytes[offset] << 8) | bytes[offset + 1];
      if (length < 2 || offset + length > bytes.length || marker === 0xda) return null;
      if (frames.has(marker)) {
        const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
        const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
        return length >= 8 && width > 0 && height > 0 && width <= 1280 && height <= 1280 ? bytes : null;
      }
      offset += length;
    }
  } catch {
    // Invalid base64 is not an image.
  }
  return null;
}

async function readPreview({ db, deny }, id) {
  if (!db) return deny(404);
  const row = await db.prepare("SELECT preview FROM publications WHERE id = ? AND status = 'active'").bind(id).first();
  const bytes = row && previewBytes(row.preview);
  return bytes ? new Response(bytes, { headers: {
    "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  } }) : deny(404);
}

async function ownerPublication(request, { db, session, now, digest, json, deny, jsonInput }, sketchId) {
  if (!session) return deny(401);
  const read = () => db.prepare(`SELECT s.id AS sketch_id, s.draft_revision_id, r.title, c.attribution,
    p.id, p.revision_id, p.request_id, p.author, p.license, p.preview,
    (SELECT title FROM private_sketch_revisions WHERE id = p.revision_id) AS published_title,
    ${heartColumns}
    FROM private_sketches s
    JOIN private_sketch_revisions r ON r.sketch_id = s.id AND r.id = s.draft_revision_id
    JOIN catalog_revisions c ON c.id = s.base_revision_id
    LEFT JOIN publications p ON p.sketch_id = s.id AND p.status = 'active'
    WHERE s.account_id = ? AND s.id = ?`).bind(session.id, session.id, sketchId).first();
  const output = (row, status = 200) => json({
    publication: row.id ? { ...summary({ ...row, title: row.published_title }), revisionId: row.revision_id } : null,
    license: row.id ? JSON.parse(row.license) : licenseFor(row),
  }, status);
  const existing = await read();
  if (!existing) return deny(404);
  if (request.method === "GET" || request.method === "HEAD") return output(existing);
  if (request.method === "DELETE") {
    const body = await jsonInput(request);
    if (!validPublicationId(body?.publicationId)) return deny(400);
    const result = await db.prepare(`UPDATE publications SET status = 'unpublished', preview = NULL
      WHERE id = ? AND sketch_id = ? AND status = 'active'
        AND EXISTS (SELECT 1 FROM private_sketches WHERE id = publications.sketch_id AND account_id = ?)`)
      .bind(body.publicationId, sketchId, session.id).run();
    return result.meta.changes ? json({ publication: null, license: licenseFor(existing) }) : deny(409);
  }
  if (request.method !== "POST") return deny(405);
  const body = await jsonInput(request, previewLimit + 4096);
  const { requestId, revisionId } = body ?? {};
  const preview = typeof body?.preview === "string" && body.preview.startsWith("data:image/jpeg;base64,")
    ? body.preview.slice("data:image/jpeg;base64,".length) : null;
  if (typeof requestId !== "string" || !uuidPattern.test(requestId) ||
      typeof revisionId !== "string" || !uuidPattern.test(revisionId) || !previewBytes(preview)) return deny(400);
  const matchesPublishRequest = (row) => row?.request_id === requestId &&
    row.revision_id === revisionId && row.preview === preview;
  if (matchesPublishRequest(existing)) return output(existing);
  if (existing.id || existing.draft_revision_id !== revisionId) return deny(409);

  const id = "p-" + crypto.randomUUID().replaceAll("-", "").slice(0, 16);
  const baseId = await digest("triode:publication:" + id);
  const result = await db.prepare(`INSERT INTO publications
    (id, sketch_id, revision_id, request_id, base_revision_id, author, license, preview, status, created_at)
    SELECT ?, id, draft_revision_id, ?, ?, ?, ?, ?, 'active', ? FROM private_sketches s
    WHERE s.account_id = ? AND s.id = ? AND s.draft_revision_id = ?
      AND NOT EXISTS (SELECT 1 FROM publications p WHERE p.sketch_id = s.id AND p.status = 'removed')
    ON CONFLICT DO NOTHING`)
    .bind(id, requestId, baseId, session.display_name, JSON.stringify(licenseFor(existing)), preview, now,
      session.id, sketchId, revisionId).run();
  const current = await read();
  return matchesPublishRequest(current)
    ? output(current, result.meta.changes ? 201 : 200) : deny(409);
}

function publicationMembership(db, id, accountId) {
  return db.prepare(`SELECT ${heartColumns} FROM publications p WHERE p.id = ? AND p.status = 'active'`)
    .bind(accountId, id);
}

export async function writePublicationHeart(context, id, desired, flowArgs) {
  const { db, session, now, json, deny } = context;
  const active = "SELECT 1 FROM publications WHERE id = ? AND status = 'active'";
  const pending = flowArgs ? ` AND EXISTS (SELECT 1 FROM account_returns
    WHERE state = ? AND session_hash = ? AND expires_at > ? AND applied_at IS NULL)` : "";
  const available = `EXISTS (${active})${pending}`;
  const mutation = db.prepare(desired
    ? `INSERT OR IGNORE INTO publication_hearts (account_id, publication_id) SELECT ?, ? WHERE ${available}`
    : `DELETE FROM publication_hearts WHERE account_id = ? AND publication_id = ? AND ${available}`)
    .bind(session.id, id, id, ...(flowArgs ?? []));
  const consume = flowArgs ? [db.prepare(`UPDATE account_returns SET applied_at = ?
    WHERE state = ? AND session_hash = ? AND expires_at > ? AND applied_at IS NULL`).bind(now, ...flowArgs)] : [];
  const results = await db.batch([mutation, ...consume, publicationMembership(db, id, session.id)]);
  const row = results.at(-1).results[0];
  if (flowArgs) return json({ intent: row ? { kind: "heart", id, ...heartSummary(row) } : null });
  return row ? json(heartSummary(row)) : deny(404);
}

async function reportPublication(request, { db, now, jsonInput, json, deny }, id) {
  const body = await jsonInput(request);
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!reason || reason.length > 500) return deny(400);
  const result = await db.prepare(`INSERT INTO publication_reports (id, publication_id, reason, created_at)
    SELECT ?, id, ?, ? FROM publications WHERE id = ? AND status = 'active'`)
    .bind(crypto.randomUUID(), reason, now, id).run();
  return result.meta.changes ? json({ acknowledged: true }, 201) : deny(404);
}

async function reviewReports({ db, json }) {
  const { results } = await db.prepare(`SELECT q.id, p.id AS publication_id, p.author, p.status,
    r.title, q.reason, q.created_at
    FROM publication_reports q JOIN publications p ON p.id = q.publication_id
    JOIN private_sketch_revisions r ON r.sketch_id = p.sketch_id AND r.id = p.revision_id
    ORDER BY q.created_at DESC, q.id`).all();
  return json({ reports: results.map((row) => ({
    id: row.id, publicationId: row.publication_id, author: row.author, status: row.status,
    title: row.title, reason: row.reason, createdAt: row.created_at,
  })) });
}

async function removePublication({ db, json, deny }, id) {
  const result = await db.prepare(`UPDATE publications SET status = 'removed', preview = NULL
    WHERE id = ? AND status = 'active'`).bind(id).run();
  return result.meta.changes ? json({ removed: true }) : deny(404);
}

export async function handlePublication(request, context, { action, id, sketchId }) {
  const { deny } = context;
  const read = request.method === "GET" || request.method === "HEAD";
  if (action === "owner") return ownerPublication(request, context, sketchId);
  if (action === "read" && read) return readPublications(context, id);
  if (action === "preview" && read) return readPreview(context, id);
  if (action === "reports" && request.method === "POST") return reportPublication(request, context, id);
  if (action === "heart" && read && context.db) {
    const row = await publicationMembership(context.db, id, context.session?.id ?? null).first();
    return row ? context.json(heartSummary(row)) : deny(404);
  }
  if (action === "heart" && (request.method === "PUT" || request.method === "DELETE")) {
    return writePublicationHeart(context, id, request.method === "PUT");
  }
  if (action === "review" || action === "remove") {
    if (!context.session) return deny(401);
    if (!context.session.maintainer) return deny(403);
    if (action === "review" && read) return reviewReports(context);
    if (action === "remove" && request.method === "DELETE") return removePublication(context, id);
  }
  return deny(405);
}
