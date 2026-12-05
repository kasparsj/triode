import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { guardOriginalEditor } from "../../scripts/build/guard-original.mjs";

const archive = path.resolve("site/archives/legacy-d8a4d2c-site.tar.gz");
const editorPath = "playground/playground.js";
const examplesPath = "playground/examples.js";
const pendingCleanup: string[] = [];
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

async function extractArchive() {
  const directory = await mkdtemp(path.join(tmpdir(), "triode-original-"));
  pendingCleanup.push(directory);
  execFileSync("tar", ["-xzf", archive, "-C", directory], {
    stdio: "ignore",
  });
  return directory;
}

afterEach(async () => {
  await Promise.all(
    pendingCleanup
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

test("derives reproducible bytes from the pinned archive", async () => {
  expect(digest(await readFile(archive))).toBe(
    "01be8d0bf3b2caa09a9e7f0a4db8588f646a7dead4427cee60537d020f59d164",
  );
  const firstDir = await extractArchive();
  const secondDir = await extractArchive();
  const inputEditor = digest(await readFile(path.join(firstDir, editorPath)));

  const first = await guardOriginalEditor(firstDir);
  expect(await guardOriginalEditor(secondDir)).toEqual(first);
  expect(first[editorPath].input).toBe(inputEditor);
  expect(first[editorPath].output).not.toBe(inputEditor);
  expect(first[examplesPath].output).toBe(first[examplesPath].input);
  for (const [file, { output }] of Object.entries(first)) {
    expect(digest(await readFile(path.join(firstDir, file)))).toBe(output);
    expect(digest(await readFile(path.join(secondDir, file)))).toBe(output);
  }
});

test("rejects a changed bootstrap before replacing any input", async () => {
  const directory = await extractArchive();
  const editor = path.join(directory, editorPath);
  const html = path.join(directory, "playground/index.html");
  const inputHtml = digest(await readFile(html));
  await appendFile(editor, "\n// fixture drift\n");

  await expect(guardOriginalEditor(directory)).rejects.toThrow(
    "Pinned original Playground checksum mismatch for playground/playground.js",
  );
  expect(digest(await readFile(html))).toBe(inputHtml);
});
