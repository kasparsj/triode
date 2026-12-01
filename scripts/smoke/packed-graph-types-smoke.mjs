import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const guide = readFileSync(join(root, "docs/workflows/signal-graph.md"), "utf8");
const [snippet, emitter] = Array.from(guide.matchAll(/```ts\n([\s\S]*?)```/g), (match) => match[1]);
assert.ok(snippet?.includes("from 'triode/graph'"), "Expected the TypeScript graph guide example");
assert.ok(emitter?.includes("from 'triode/tsl'"), "Expected the TypeScript emitter guide example");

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
  writeFileSync(join(consumer, "emitter.ts"), `${emitter}
import type {
  SignalFunctionLayout, SignalFunctionBindings, SignalFunctionNode, SignalFunctionTransform,
} from 'triode/tsl';

const layout = {
  name: 'shade', type: 'vec4', inputs: [
    { name: 'st', type: 'vec2' },
    { name: 'time', type: 'float' },
    { name: 'resolution', type: 'vec2' },
    { name: 'trail', type: 'float' },
  ],
} as const satisfies SignalFunctionLayout;

declare const graph: SignalGraph<'o0'>;
const wgsl: string = emitSignalFunction(graph, { language: 'wgsl', layout, bindings: p => {
  // @ts-expect-error Only names in the layout are available.
  p.missing;
  return {
    coordinates: p.st, frame: { time: p.time, resolution: p.resolution },
    previousOutput: 'o0',
    sampleReference: reference => {
      const history: 'o0' | undefined = reference;
      // @ts-expect-error A sampler must handle top-level prev without an output reference.
      const requiredHistory: 'o0' = reference;
      return () => p.st;
    },
    resolveConstant: (_value, type) => type === 'float' ? p.trail : undefined,
  };
} });

const needsMissing = ({ missing, time, resolution }: Readonly<
  Record<'missing' | 'time' | 'resolution', SignalFunctionNode>
>) => ({ coordinates: missing, frame: { time, resolution } });
// @ts-expect-error An explicit callback cannot require a binding outside the layout.
emitSignalFunction(graph, { language: 'glsl', layout, bindings: needsMissing });

declare const constantBindings: SignalFunctionBindings<'o0'>;
const emptyLayout = { name: 'shadeConstant', type: 'vec4', inputs: [] } as const;
emitSignalFunction(graph, { language: 'glsl', layout: emptyLayout, bindings: () => constantBindings });
// @ts-expect-error A function with an empty layout has no named parameters.
emitSignalFunction(graph, { language: 'glsl', layout: emptyLayout, bindings: needsMissing });
emitSignalFunction(graph, { language: 'glsl', layout: { ...emptyLayout, inputs: [] }, bindings: p => {
  // @ts-expect-error An inline empty layout also has no named parameters.
  p.missing;
  return constantBindings;
} });

emitSignalFunction(graph, { language: 'glsl', layout, bindings: p => ({
  coordinates: p.st, frame: { time: p.time, resolution: p.resolution },
  // @ts-expect-error The reference must match the graph's reference type.
  previousOutput: 'o1',
}) });

interface HostNode extends SignalFunctionNode {
  clamp(minimum: number, maximum: number): HostNode;
}
const registry = new Map<string, SignalFunctionTransform>([
  ['level', { returnType: 'int', node: (st: HostNode) => st }],
  ['count', { returnType: 'uint', node: (st: HostNode) => st }],
]);
emitSignalFunction(graph, { language: 'glsl', layout, registry,
  bindings: (p: Readonly<Record<typeof layout.inputs[number]['name'], HostNode>>) => ({
    coordinates: p.st, frame: { time: p.time, resolution: p.resolution },
    resolveConstant: (_value, type) => type === 'float' ? p.trail.clamp(0, 1) : undefined,
  }),
});

// @ts-expect-error Layouts use TSL type names rather than language-specific names.
const invalidLayout: SignalFunctionLayout = { name: 'shade', type: 'f32', inputs: [] };
// @ts-expect-error Headless emission requires explicit frame bindings.
const invalidBindings: SignalFunctionBindings = { coordinates: { isNode: true } };
`);
  execFileSync(process.execPath, [
    join(root, "node_modules/typescript/bin/tsc"),
    "--noEmit", "--strict", "--target", "ES2022", "--module", "NodeNext", "consumer.ts", "emitter.ts",
  ], { cwd: consumer, stdio: "inherit" });
} finally {
  rmSync(consumer, { recursive: true, force: true });
}

console.log("Packed TypeScript consumer compiled the public graph and emitter examples and sketch helpers");
