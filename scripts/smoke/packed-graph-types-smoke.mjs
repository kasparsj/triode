import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const guide = readFileSync(join(root, "docs/workflows/signal-graph.md"), "utf8");
const snippet = guide.match(/```ts\n([\s\S]*?)```/)?.[1];
assert.ok(snippet?.includes("from 'triode/graph'"), "Expected the TypeScript graph guide example");

const consumer = mkdtempSync(join(tmpdir(), "triode-graph-consumer-"));
try {
  const [{ filename }] = JSON.parse(execFileSync(npm, [
    "pack", "--json", "--ignore-scripts", "--pack-destination", consumer,
  ], { cwd: root, encoding: "utf8" }));
  writeFileSync(join(consumer, "package.json"), '{"private":true,"type":"module"}\n');
  const installed = join(consumer, "node_modules", "triode");
  mkdirSync(installed, { recursive: true });
  execFileSync("tar", ["-xzf", join(consumer, filename), "-C", installed, "--strip-components=1"]);

  const consumerCode = `${snippet}
import type { TriodeSynthApi } from 'triode';
declare const synth: TriodeSynthApi;
synth.solid3(synth.vec3(0.5, 0.3, 0.8));

const { generators: { only } } = createSignalFactory([{ name: 'only', type: 'src' }]);
// @ts-expect-error This factory did not register the built-in blend method.
only().blend(only());
`;
  writeFileSync(join(consumer, "consumer.ts"), consumerCode);
  execFileSync(process.execPath, [
    join(root, "node_modules/typescript/bin/tsc"),
    "--noEmit", "--strict", "--target", "ES2022", "--module", "NodeNext", "consumer.ts",
  ], { cwd: consumer, stdio: "inherit" });
} finally {
  rmSync(consumer, { recursive: true, force: true });
}

console.log("Packed TypeScript consumer compiled the public graph guide and sketch helpers");
