import { describe, expect, it } from "vitest";
import {
  acceptBridgeMessage,
  createPreviewCapture,
  postBridgeMessage,
  sameRevisionSnapshot,
  unpackDraftUrl,
  validDraft,
  validNavigation,
  validPreviewImage,
  validRevisionSnapshot,
  writeDraft,
} from "../../site/static/phase-two-bridge.js";

const draft = {
  code: "  // Preserved indentation\nsolid(0.5).out(o1);\n",
  params: '{"unknown":false,"frequency":0,"component:output:scope:control:key":2}',
  preset: "textured-box",
  mode: "restart",
  hash: "#%E2%9C%93",
  dirty: true,
  review: true,
};
const origin = "http://127.0.0.1:8082";
const generation = "08724853-b7b3-4ba0-9e57-65beffa5df1e";

describe("Phase 2 renderer bridge", () => {
  it("preserves source, raw parameters, mode, fragment, and mount on round trip", () => {
    const url = new URL("http://localhost:8081/triode/docs/v1.0.0/legacy-playground/playground/index.html?backend=webgl2&example=textured-box");
    expect(validDraft(draft)).toBe(true);
    const recovered = new URL(writeDraft(url, draft));
    expect(recovered.pathname).toBe("/triode/docs/v1.0.0/legacy-playground/playground/index.html");
    expect(recovered.searchParams.get("backend")).toBe("webgl2");
    expect(recovered.searchParams.get("code")).toBe(draft.code);
    expect(recovered.searchParams.get("params")).toBe(draft.params);
    expect(recovered.searchParams.get("example")).toBe(draft.preset);
    expect(recovered.searchParams.get("mode")).toBe(draft.mode);
    expect(recovered.hash).toBe(draft.hash);
    const updated = writeDraft(recovered, { ...draft, code: "", params: "{broken", preset: "arbitrary-catalog-id" });
    expect(updated.searchParams.get("code")).toBe("");
    expect(updated.searchParams.get("params")).toBe("{broken");
    expect(updated.searchParams.get("example")).toBe("textured-box");
  });

  it("uses a bounded fragment for large drafts and preserves literal envelope-like anchors", () => {
    const base = new URL("http://localhost:8081/triode/docs/v1.0.0/playground/index.html?example=grid-jsx");
    const hash = "#triode-draft-v1=%7B%22literal%22%3Atrue%7D";
    const small = writeDraft(base, { ...draft, hash });
    expect(small.hash).toBe(hash);
    expect(unpackDraftUrl(small)?.hash).toBe(hash);
    const code = "// %?#&+' 🌱 λ\n".repeat(2200);
    const large = writeDraft(base, { ...draft, code, hash });
    expect(large.search.length).toBeLessThan(150);
    expect(large.searchParams.has("code")).toBe(false);
    const decoded = unpackDraftUrl(large);
    expect(decoded?.searchParams.get("code")).toBe(code);
    expect(decoded?.searchParams.get("params")).toBe(draft.params);
    expect(decoded?.searchParams.get("example")).toBe("grid-jsx");
    expect(decoded?.hash).toBe(hash);
    large.searchParams.set("code", "conflict");
    expect(unpackDraftUrl(large)).toBeNull();
  });

  it("accepts only the exact frame window, origin, and generation", () => {
    let event;
    const frame = {
      postMessage(data, target) {
        expect(target).toBe(origin);
        event = { source: frame, origin, data };
      },
    };
    postBridgeMessage(frame, origin, generation, { type: "draft", revision: 1, draft });
    expect(acceptBridgeMessage(event, frame, origin, generation).draft).toEqual(draft);
    expect(acceptBridgeMessage({ ...event, source: {} }, frame, origin, generation)).toBeNull();
    expect(acceptBridgeMessage({ ...event, origin: "http://localhost:8082" }, frame, origin, generation)).toBeNull();
    expect(acceptBridgeMessage(event, frame, origin, "earlier-entry")).toBeNull();
  });

  it("rejects malformed or oversized draft and navigation requests", () => {
    expect(validDraft({ ...draft, code: "x".repeat(131073) })).toBe(false);
    expect(validDraft({ ...draft, draftReturn: "/api/account" })).toBe(false);
    expect(validDraft({ ...draft, review: 1 })).toBe(false);
    expect(validNavigation({ kind: "current", preset: "grid-jsx", transfer: false })).toBe(true);
    expect(validNavigation({ kind: "original", preset: "https://test.invalid", transfer: true })).toBe(false);
    expect(validNavigation({ kind: "retry", account: "untrusted" })).toBe(false);
    expect(validNavigation({ kind: "sign-in", preset: null, transfer: false })).toBe(false);
  });
});

describe("private revision transport", () => {
  const component = "component:o0:terrain-surface:Ridge:relief";
  const revision = {
    source: draft.code,
    preset: "",
    mode: null,
    parameterDefaults: [{ name: component, label: "Relief", value: 0.6, min: 0, max: 2, step: 0.01 }],
    parameterValues: { [component]: 1.1 },
  };

  it("accepts editable content and rejects owner metadata or malformed values", () => {
    expect(validRevisionSnapshot(revision)).toBe(true);
    expect(validRevisionSnapshot({ ...revision, sketchId: "private-owner-data" })).toBe(false);
    expect(validRevisionSnapshot({ ...revision, parameterValues: { [component]: Infinity } })).toBe(false);
    expect(validRevisionSnapshot({ ...revision, source: "x".repeat(131073) })).toBe(false);
    const circular = { ...revision.parameterDefaults[0], invalid: {} };
    circular.invalid = circular;
    expect(validRevisionSnapshot({ ...revision, parameterDefaults: [circular] })).toBe(false);
  });

  it("compares saved source, defaults, and values independent of key order", () => {
    const { name, ...descriptor } = revision.parameterDefaults[0];
    const reordered = {
      ...revision,
      parameterDefaults: [{ ...descriptor, name }],
      parameterValues: { [component]: 1.1 },
    };
    expect(sameRevisionSnapshot(revision, reordered)).toBe(true);
    expect(sameRevisionSnapshot(revision, { ...reordered, source: "Different source" })).toBe(false);
    expect(sameRevisionSnapshot(revision, { ...reordered, parameterValues: { [component]: 1.2 } })).toBe(false);
    reordered.parameterDefaults[0].value = 1.2;
    expect(sameRevisionSnapshot(revision, reordered)).toBe(false);
  });

  it("rejects malformed or oversized JPEG frame messages", () => {
    expect(validPreviewImage("data:image/jpeg;base64,/9j/2Q==")).toBe(true);
    expect(validPreviewImage("data:image/png;base64,/9j/2Q==")).toBe(false);
    expect(validPreviewImage("data:image/jpeg;base64,/9j/2")).toBe(false);
    expect(validPreviewImage("data:image/jpeg;base64,AAAAAAA=")).toBe(false);
    expect(validPreviewImage("data:image/jpeg;base64,/9j/" + "A".repeat(128 * 1024))).toBe(false);
  });

  it("drops a pending frame if the renderer changes before the drawing loop", async () => {
    const capture = createPreviewCapture({ width: 20, height: 20 });
    let matches = true;
    const pending = capture.request(() => matches);
    expect(await capture.request(() => true)).toBeNull();
    matches = false;
    capture.frame();
    expect(await pending).toBeNull();
  });
});
