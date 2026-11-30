// SPDX-License-Identifier: AGPL-3.0-only
import {
  DataTexture, HalfFloatType, LinearSRGBColorSpace, NoBlending, NoToneMapping, RenderTarget,
} from 'three';
import { NodeMaterial, QuadMesh, WebGPURenderer } from 'three/webgpu';
import { texture, uv, vec2, vec4 } from 'three/tsl';
import { compileSignal } from './signal-node.js';

export async function createRenderer(canvas, { forceWebGL = false, pixelRatio = 1, onDeviceLost } = {}) {
  const renderer = new WebGPURenderer({ canvas, forceWebGL, antialias: false, alpha: true });
  if (onDeviceLost) renderer.onDeviceLost = onDeviceLost;
  await renderer.init();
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

export function createBlit() {
  const source = texture(emptyTexture, uv()).setUpdateMatrix(false);
  const quad = createQuad(source);
  return {
    draw(renderer, input, target) {
      source.value = input;
      quad.draw(renderer, target);
    },
    dispose: quad.dispose,
  };
}

export function createSignalPass(graph, registry, resolveTexture) {
  const compiled = compileSignal(graph, registry, { resolveTexture, coordinates: signalUv() });
  const quad = createQuad(compiled.node);
  return {
    draw(renderer, target, frame) {
      compiled.update(frame);
      quad.draw(renderer, target);
    },
    dispose: quad.dispose,
  };
}

export async function validateDraw(renderer, draw) {
  const device = renderer.backend.device;
  const previous = renderer.debug.onShaderError;
  let shaderError;
  let pending;
  if (device) {
    device.pushErrorScope('validation');
  } else {
    renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      shaderError = new Error([
        gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment),
      ].filter(Boolean).join('\n') || 'Shader program failed to link');
    };
  }
  try {
    draw();
  } catch (error) {
    shaderError ??= error;
  } finally {
    // Pop before yielding so subsequent live frames run outside the candidate scope.
    if (device) pending = device.popErrorScope();
    else renderer.debug.onShaderError = previous;
  }
  const gpuError = await pending;
  if (shaderError || gpuError) {
    const error = new Error(shaderError?.message ?? gpuError.message, { cause: shaderError ?? gpuError });
    error.stage = 'Shader';
    throw error;
  }
}
