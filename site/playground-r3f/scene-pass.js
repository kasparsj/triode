import { Color, LinearMipmapLinearFilter, NoBlending, Vector4 } from 'three';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';

export function withRendererState(renderer, draw) {
  const target = renderer.getRenderTarget();
  const face = renderer.getActiveCubeFace();
  const level = renderer.getActiveMipmapLevel();
  const viewport = renderer.getViewport(new Vector4());
  const scissor = renderer.getScissor(new Vector4());
  const scissorTest = renderer.getScissorTest();
  const color = renderer.getClearColor(new Color());
  const alpha = renderer.getClearAlpha();
  const autoClear = renderer.autoClear;
  try {
    return draw();
  } finally {
    renderer.autoClear = autoClear;
    renderer.setClearColor(color, alpha);
    renderer.setViewport(viewport);
    renderer.setScissor(scissor);
    renderer.setScissorTest(scissorTest);
    renderer.setRenderTarget(target, face, level);
  }
}

export class ScenePass extends Pass {
  constructor(scene, camera, clearAlpha) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.clearAlpha = clearAlpha;
    this.prepare = new Set();
  }

  render(renderer, target) {
    withRendererState(renderer, () => {
      for (const prepare of this.prepare) prepare(renderer);
      renderer.setRenderTarget(target);
      renderer.setScissorTest(false);
      renderer.autoClear = false;
      renderer.setClearColor(0, this.clearAlpha);
      renderer.clear(true, true, true);
      renderer.render(this.scene, this.camera);
    });
  }
}

export function createMipmappedSampler(output) {
  const target = output.composer.readBuffer.clone();
  target.depthBuffer = false;
  target.stencilBuffer = false;
  target.texture.generateMipmaps = true;
  target.texture.minFilter = LinearMipmapLinearFilter;
  const copy = new ShaderPass(CopyShader);
  copy.material.blending = NoBlending;
  copy.material.depthTest = false;
  copy.material.depthWrite = false;
  return {
    texture: target.texture,
    update(renderer) {
      const buffer = output.composer.readBuffer;
      target.setSize(buffer.width, buffer.height);
      renderer.setScissorTest(false);
      copy.render(renderer, target, buffer);
    },
    dispose() {
      copy.dispose();
      target.dispose();
    },
  };
}

export function validateDraw(renderer, draw) {
  const { onShaderError, checkShaderErrors } = renderer.debug;
  let shaderError;
  renderer.debug.checkShaderErrors = true;
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    const log = [
      gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment),
    ].filter(Boolean).join('\n');
    shaderError = new Error(log || 'Shader program failed to link');
    shaderError.stage = 'Shader';
  };
  try {
    draw();
    if (shaderError) throw shaderError;
  } finally {
    renderer.debug.onShaderError = onShaderError;
    renderer.debug.checkShaderErrors = checkShaderErrors;
  }
}
