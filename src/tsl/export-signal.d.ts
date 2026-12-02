import type { InputType, SignalGraph, TransformType } from '../graph/index.js';

export type SignalFunctionLanguage = 'glsl' | 'wgsl';
export type SignalFunctionValueType = 'float' | 'vec2' | 'vec4';

export interface SignalFunctionLayout<Name extends string = string> {
  name: string;
  type: 'vec4';
  inputs: readonly { name: Name; type: Exclude<SignalFunctionValueType, 'vec4'> }[];
}

/** A Three.js TSL expression node. Hosts can supply their concrete TSL node type. */
export interface SignalFunctionNode {
  readonly isNode: boolean;
}

export interface SignalFunctionBindings<Reference = unknown, Node extends SignalFunctionNode = SignalFunctionNode> {
  coordinates: Node;
  frame: { time: Node; resolution: Node };
  /** Resolve a texture reference, or undefined for a top-level prev without previousOutput, to an RGBA sampler. */
  sampleReference?: (reference: Reference | undefined) => (coordinates: Node) => Node;
  /** Texture reference for prev. Required when prev occurs in a nested graph. */
  previousOutput?: Reference;
  /** Return undefined to use the graph's ordinary literal value. */
  resolveConstant?: (value: unknown, type: InputType) => Node | undefined;
}

// Transforms receive different arguments for source, coordinate, and color operations.
type SignalFunctionTransformNode = (...args: any[]) => SignalFunctionNode;

export interface SignalFunctionTransform {
  node: SignalFunctionTransformNode | Partial<Record<TransformType, SignalFunctionTransformNode>>;
  returnType?: 'vec4';
}

export interface SignalFunctionOptions<
  Reference = unknown,
  Name extends string = string,
  Node extends SignalFunctionNode = SignalFunctionNode,
> {
  language: SignalFunctionLanguage;
  layout: SignalFunctionLayout<Name>;
  /** Optional built-in transform overrides. Only src may differ from the stock entry. */
  registry?: ReadonlyMap<string, SignalFunctionTransform>;
  bindings: (parameters: Readonly<Record<NoInfer<Name>, Node>>) => SignalFunctionBindings<Reference, Node>;
}

/** Emit helper code and a named shader function from a graph, without creating a renderer. */
export function emitSignalFunction<
  const Reference,
  const Name extends string = never,
  Node extends SignalFunctionNode = SignalFunctionNode,
>(graph: SignalGraph<Reference>, options: SignalFunctionOptions<NoInfer<Reference>, Name, Node>): string;
