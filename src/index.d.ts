import type { SignalGraph, SignalTransformDefinition } from './graph/index.js';

export interface TriodeOptions {
  pb?: unknown;
  width?: number;
  height?: number;
  numSources?: number;
  numOutputs?: number;
  makeGlobal?: boolean;
  autoLoop?: boolean;
  detectAudio?: boolean;
  errorPolicy?: TriodeRuntimeErrorPolicy;
  argPolicy?: TriodeArgPolicy;
  arrayHelpers?: TriodeArrayHelpersMode;
  enableStreamCapture?: boolean;
  forceWebGL?: boolean;
  canvas?: HTMLCanvasElement;
  onError?: TriodeRuntimeErrorHandler;
  liveMode?: TriodeLiveMode;
  clock?: TriodeClock;
  adapters?: Partial<TriodeRuntimeAdapters>;
  legacy?: boolean;
  extendTransforms?: TriodeTransformDefinition | TriodeTransformDefinition[];
}

export interface TriodeClock {
  now(): number;
  step(dt?: number, speed?: number): number;
  reset(nextTime?: number): number;
}

export interface TriodeRuntimeAdapters {
  createLoop(tick: (dt: number) => void, renderer: unknown): { start: () => void; stop?: () => void };
  createAudio(options: Record<string, unknown>): unknown;
  createVideoRecorder(stream: unknown): unknown;
  captureCanvasStream(canvas: HTMLCanvasElement, fps?: number): unknown;
  createOutput(index: number, runtime: TriodeRenderer): unknown;
  createSource(options: Record<string, unknown>): unknown;
  createGeneratorFactory(options: Record<string, unknown>): unknown;
  createSandbox(
    synth: TriodeSynthApi,
    makeGlobal: boolean,
    userProps: string[],
  ): unknown;
  createRenderer(canvas: HTMLCanvasElement, options: Record<string, unknown>): Promise<unknown> | unknown;
  createPresentation(): { draw: (...args: unknown[]) => void; dispose: () => void };
}

export interface TriodeStats {
  fps: number;
}

export interface TriodeRuntimeErrorContext {
  context: "update" | "afterUpdate" | "tick" | string;
  time: number;
}

export type TriodeRuntimeErrorHandler = (
  error: unknown,
  context: TriodeRuntimeErrorContext,
) => void;
export type TriodeLiveMode = "restart" | "continuous";
export type TriodeEvalMode = TriodeLiveMode | "auto";
export type TriodeArrayHelpersMode = "prototype" | "module";

export interface TriodeRuntimeErrorPolicy {
  maxPerSecond?: number;
  dedupeWindowMs?: number;
  verbose?: boolean;
  pauseOnError?: boolean;
}

export interface TriodeArgPolicy {
  invalid?: "warn" | "clamp" | "throw";
  nanFallback?: number;
}

export interface TriodeEvalOptions {
  mode?: TriodeEvalMode;
  reset?: boolean;
  hush?: boolean;
}

export interface TriodeResetOptions {
  time?: boolean;
  hooks?: boolean;
  outputs?: boolean;
  sources?: boolean;
}

export type TriodeModuleMethod = (...args: unknown[]) => unknown;
export interface TriodeModuleApi {
  [key: string]: TriodeModuleMethod;
}

export interface TriodeTransformRenderOptions {
  renderTarget?: unknown;
  autoClear?: number | Record<string, unknown>;
  [key: string]: unknown;
}

export interface TriodeRenderCallOptions extends TriodeTransformRenderOptions {
  to?: unknown;
  output?: unknown;
  target?: unknown;
}

export interface TriodeTransformDefinition extends SignalTransformDefinition {
  node: (...args: any[]) => any;
  returnType?: 'float' | 'vec2' | 'vec3' | 'vec4';
}

export interface TriodeTransformChain {
  toGraph(): SignalGraph;
  out(
    output?: unknown | TriodeRenderCallOptions,
    options?: TriodeTransformRenderOptions,
  ): TriodeTransformChain;
  render(
    output?: unknown | TriodeRenderCallOptions,
    options?: TriodeTransformRenderOptions,
  ): TriodeTransformChain;
  autoClear(amount?: number, color?: number, options?: Record<string, unknown>): TriodeTransformChain;
  clear(amount?: number, color?: number, options?: Record<string, unknown>): TriodeTransformChain;
  st(source: TriodeTransformChain): TriodeTransformChain;
  tex(output?: unknown | TriodeRenderCallOptions, options?: Record<string, unknown>): unknown;
  texture(output?: unknown | TriodeRenderCallOptions, options?: Record<string, unknown>): unknown;
  [method: string]: unknown;
}

export type TriodeTransformFactory = (...args: unknown[]) => TriodeTransformChain;

export interface TriodeTextureApi extends TriodeModuleApi {
  fbo(options?: Record<string, unknown>): unknown;
  data(data: ArrayLike<number> | number[], options?: Record<string, unknown>): unknown;
  load(url: string, onLoad?: (texture: unknown) => void, onError?: (error: unknown) => void): unknown;
}

export interface TriodeGuiApi extends TriodeModuleApi {
  init(): Promise<void>;
  create(name?: string): Promise<unknown>;
  addFolder(
    name: string,
    settings: Record<string, unknown>,
    setupFn?: (folder: unknown, settings: Record<string, unknown>) => void,
    gui?: unknown,
  ): Promise<Record<string, unknown>>;
}

export interface TriodeSynthApi {
  time: number;
  bpm: number;
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  fps?: number;
  stats: TriodeStats;
  speed: number;
  mouse: unknown;
  update: (dt: number) => void;
  onFrame: (callback: (dt: number, time: number) => void) => void;
  afterUpdate: (dt: number) => void;
  click: (event: Event) => void;
  mousedown: (event: Event) => void;
  mouseup: (event: Event) => void;
  mousemove: (event: Event) => void;
  keydown: (event: KeyboardEvent) => void;
  keyup: (event: KeyboardEvent) => void;
  onError?: TriodeRuntimeErrorHandler;
  liveMode: TriodeLiveMode;
  legacy: boolean;
  render: (output?: unknown) => void;
  liveGlobals: (enable?: boolean) => boolean;
  setResolution: (width: number, height: number) => void;
  hush: (options?: { hooks?: boolean; outputs?: boolean; sources?: boolean }) => void;
  resetRuntime: (options?: TriodeResetOptions) => void;
  reset: (options?: TriodeResetOptions) => void;
  freeze: (time?: number) => void;
  resume: () => void;
  step: (dtMs?: number) => void;
  tick: (dt: number, uniforms?: unknown) => void;
  errorPolicy: TriodeRuntimeErrorPolicy;
  argPolicy: TriodeArgPolicy;
  setFunction: (definition: TriodeTransformDefinition) => void;
  osc: TriodeTransformFactory;
  noise: TriodeTransformFactory;
  solid: TriodeTransformFactory;
  src: TriodeTransformFactory;
  tx: TriodeTextureApi;
  rnd: TriodeModuleApi;
  nse: TriodeModuleApi;
  tex: TriodeTextureApi;
  random: TriodeModuleApi;
  noiseUtil: TriodeModuleApi;
  gui: TriodeGuiApi;
  arr: TriodeModuleApi;
  el: TriodeModuleApi;
  math: Record<string, (value: number, ...args: number[]) => number>;
  [key: string]: unknown;
}

declare class TriodeRenderer {
  private constructor();
  static create(options?: TriodeOptions): Promise<TriodeRenderer>;
  readonly rendering: {
    backend: 'webgpu' | 'webgl2';
    adapter: string | { vendor: string; architecture: string; device: string; description: string; isFallbackAdapter: boolean };
  };
  readonly synth: TriodeSynthApi;
  readonly liveMode: TriodeLiveMode;
  readonly legacy: boolean;
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
  readonly o: unknown[];
  readonly s: unknown[];

  eval(code: string, options?: TriodeEvalOptions): void;
  getScreenImage(callback: (blob: Blob) => void): void;
  hush(options?: { hooks?: boolean; outputs?: boolean; sources?: boolean }): void;
  resetRuntime(options?: TriodeResetOptions): void;
  reset(options?: TriodeResetOptions): void;
  freeze(time?: number): void;
  resume(): void;
  step(dtMs?: number): void;
  loadScript(url?: string, once?: boolean): Promise<void>;
  setResolution(width: number, height: number): void;
  tick(dt: number, uniforms?: unknown): void;
  onFrame(callback: (dt: number, time: number) => void): void;
  liveGlobals(enable?: boolean): boolean;
  dispose(): void;
}

export {
  TriodeRenderer,
};

export type HydraOptions = TriodeOptions;
export type HydraStats = TriodeStats;
export type HydraRuntimeErrorContext = TriodeRuntimeErrorContext;
export type HydraRuntimeErrorHandler = TriodeRuntimeErrorHandler;
export type HydraLiveMode = TriodeLiveMode;
export type HydraEvalMode = TriodeEvalMode;
export type HydraArrayHelpersMode = TriodeArrayHelpersMode;
export type HydraRuntimeErrorPolicy = TriodeRuntimeErrorPolicy;
export type HydraArgPolicy = TriodeArgPolicy;
export type HydraEvalOptions = TriodeEvalOptions;
export type HydraResetOptions = TriodeResetOptions;
export type HydraModuleMethod = TriodeModuleMethod;
export type HydraModuleApi = TriodeModuleApi;
export type HydraTransformRenderOptions = TriodeTransformRenderOptions;
export type HydraRenderCallOptions = TriodeRenderCallOptions;
export type HydraTransformDefinition = TriodeTransformDefinition;
export type HydraTransformChain = TriodeTransformChain;
export type HydraTransformFactory = TriodeTransformFactory;
export type HydraTextureApi = TriodeTextureApi;
export type HydraGuiApi = TriodeGuiApi;
export type HydraSynthApi = TriodeSynthApi;
export type HydraRenderer = TriodeRenderer;

export default TriodeRenderer;

declare global {
  interface Window {
    Triode?: typeof TriodeRenderer;
    triodeSynth?: TriodeRenderer;
    Hydra?: typeof TriodeRenderer;
    hydraSynth?: TriodeRenderer;
    loadScript?: (url?: string, once?: boolean) => Promise<void>;
    getCode?: () => void;
  }
}
