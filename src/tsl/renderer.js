// SPDX-License-Identifier: AGPL-3.0-only
import {
  DataTexture, getConsoleFunction, HalfFloatType, LinearSRGBColorSpace, NoBlending, NoToneMapping, RenderTarget, setConsoleFunction,
} from 'three';
import { NodeMaterial, QuadMesh, WebGPURenderer } from 'three/webgpu';
import { texture, uv, vec2, vec4 } from 'three/tsl';
import { asColor, compileSignal, samplerColor } from './signal-node.js';

export async function createRenderer(canvas, { forceWebGL = false, pixelRatio = 1, onDeviceLost } = {}) {
  const renderer = new WebGPURenderer({ canvas, forceWebGL, antialias: false, alpha: true });
  if (onDeviceLost) renderer.onDeviceLost = onDeviceLost;
  try {
    await renderer.init();
  } catch (cause) {
    throw new Error('Unable to start WebGPU or WebGL 2.', { cause });
  }
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = NoToneMapping;
  // Triode signal channels are already in the intended display encoding.
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.autoClear = false;
  return renderer;
}

export function rendererInfo(renderer) {
  if (renderer.backend.isWebGPUBackend) {
    const info = renderer.backend.device.adapterInfo;
    return {
      backend: 'webgpu',
      adapter: info && {
        vendor: info.vendor,
        architecture: info.architecture,
        device: info.device,
        description: info.description,
        isFallbackAdapter: info.isFallbackAdapter,
      },
    };
  }
  const gl = renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    backend: 'webgl2',
    adapter: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
  };
}

export function createTarget(width, height, options = {}) {
  return new RenderTarget(width, height, { type: HalfFloatType, depthBuffer: true, ...options });
}

export const emptyTexture = new DataTexture(new Uint8Array(4), 1, 1);
emptyTexture.needsUpdate = true;

export const signalUv = () => vec2(uv().x, uv().y.oneMinus());

export function createQuad(node) {
  const material = new NodeMaterial();
  material.depthTest = false;
  material.depthWrite = false;
  material.blending = NoBlending;
  material.toneMapped = false;
  material.fragmentNode = vec4(node);
  const mesh = new QuadMesh(material);
  return {
    draw(renderer, target) {
      renderer.setRenderTarget(target);
      mesh.render(renderer);
    },
    dispose: () => material.dispose(),
  };
}

export function createBlit(initialTexture = emptyTexture) {
  const coordinates = initialTexture === emptyTexture || initialTexture.isRenderTargetTexture ? uv() : signalUv();
  const source = texture(initialTexture, coordinates).setUpdateMatrix(false);
  const quad = createQuad(samplerColor(source, initialTexture.format));
  return {
    draw(renderer, input, target) {
      source.value = input;
      quad.draw(renderer, target);
    },
    dispose: quad.dispose,
  };
}

export function createSignalPass(graph, registry, resolveTexture, previousOutput, transformPrevious) {
  const compiled = compileSignal(graph, registry, {
    resolveTexture, coordinates: signalUv(), previousOutput, transformPrevious,
  });
  const quad = createQuad(asColor(compiled));
  return {
    draw(renderer, target, frame, view) {
      compiled.update({ ...frame, width: target.width, height: target.height }, view);
      quad.draw(renderer, target);
    },
    dispose: quad.dispose,
  };
}

function shaderError(cause) {
  return Object.assign(new Error(cause?.message ?? String(cause), { cause }), { stage: 'Shader' });
}

export function drawWithShaderErrors(renderer, draw) {
  const previous = renderer.debug.onShaderError;
  const previousConsole = getConsoleFunction();
  let problem;
  setConsoleFunction((level, message, ...details) => {
    if (level === 'error' && message.startsWith('THREE.TSL:')) problem ??= new Error(message);
    else if (previousConsole) previousConsole(level, message, ...details);
    else console[level](message, ...details);
  });
  if (!renderer.backend.device) {
    renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      problem ??= new Error([
        gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment),
      ].filter(Boolean).join('\n') || 'Shader program failed to link');
    };
  }
  try {
    const result = draw();
    if (problem) throw shaderError(problem);
    return result;
  } finally {
    setConsoleFunction(previousConsole);
    renderer.debug.onShaderError = previous;
  }
}

export async function validateDraw(renderer, draw) {
  const device = renderer.backend.device;
  device?.pushErrorScope('validation');
  let drawFailure;
  let pending;
  try {
    drawWithShaderErrors(renderer, draw);
  } catch (cause) {
    drawFailure = { cause };
  } finally {
    // Pop before yielding so subsequent live frames run outside the candidate scope.
    pending = device?.popErrorScope();
  }
  const gpuError = await pending;
  if (drawFailure) throw drawFailure.cause;
  if (gpuError) throw shaderError(gpuError);
}

export function createPresentation() {
  const single = createBlit();
  const coordinates = uv();
  const grid = coordinates.mul(2);
  const tile = grid.fract();
  const samples = Array.from({ length: 4 }, () => texture(emptyTexture, tile).setUpdateMatrix(false));
  // Preserve the original ordering, starting in the lower-left quadrant.
  const all = createQuad(grid.x.lessThan(1).select(
    grid.y.lessThan(1).select(samples[1], samples[0]),
    grid.y.lessThan(1).select(samples[3], samples[2]),
  ));
  return {
    draw(renderer, output, outputs, showAll) {
      if (!showAll) {
        single.draw(renderer, output.getTexture(), null);
        return;
      }
      samples.forEach((node, index) => { node.value = outputs[index]?.getTexture() ?? emptyTexture; });
      all.draw(renderer, null);
    },
    dispose() { single.dispose(); all.dispose(); },
  };
}
