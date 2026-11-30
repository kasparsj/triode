export type InputType = 'float' | 'int' | 'vec2' | 'vec3' | 'vec4' | 'sampler2D' | 'sampler2DArray';
export type TransformType = 'src' | 'coord' | 'color' | 'combine' | 'combineCoord';
export interface SignalInputDefinition {
  name: string;
  type: InputType;
  default?: unknown;
}
export interface SignalTransformDefinition {
  name: string;
  type: TransformType | 'genType';
  inputs?: SignalInputDefinition[];
  coordInputs?: SignalInputDefinition[];
}
export type SignalInput<Reference = unknown> =
  | { kind: 'constant'; value: unknown }
  | { kind: 'signal'; graph: SignalGraph<Reference> }
  | { kind: 'texture'; reference: Reference }
  | { kind: 'dynamic'; evaluate: (frame: unknown) => unknown; fallback: unknown }
  | { kind: 'sequence'; values: unknown[]; settings: Record<string, unknown>; fallback: unknown };
export interface SignalGraph<Reference = unknown> {
  version: 1;
  operations: {
    name: string;
    type: TransformType;
    inputs: { name: string; type: InputType; value: SignalInput<Reference> }[];
  }[];
  swizzle: string | null;
}

export interface SignalOutput<Reference = unknown> {
  setGraph(graph: SignalGraph<Reference>, options?: Record<string, unknown>): void;
}

export class Signal<Reference = unknown> {
  toGraph(): SignalGraph<Reference>;
  out(output?: SignalOutput<Reference> | Record<string, unknown>, options?: Record<string, unknown>): this;
  [transform: string]: unknown;
}

export const signalGraphVersion: 1;
export const transformDefinitions: SignalTransformDefinition[];

export function createSignalFactory<Reference = unknown>(
  definitions: SignalTransformDefinition[],
  options?: {
    defaultOutput?: SignalOutput<Reference>;
    textureReference?: (value: unknown) => Reference;
  },
): {
  generators: Record<string, (...args: unknown[]) => Signal<Reference>>;
  registry: Map<string, SignalTransformDefinition>;
  setFunction(definition: SignalTransformDefinition): ((...args: unknown[]) => Signal<Reference>) | undefined;
};
