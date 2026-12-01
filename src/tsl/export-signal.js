// SPDX-License-Identifier: AGPL-3.0-only
import { WebGLCoordinateSystem, WebGPUCoordinateSystem } from 'three';
import { Fn, getCurrentStack, setCurrentStack } from 'three/tsl';
import { GLSLNodeBuilder, WGSLNodeBuilder } from 'three/webgpu';
import { asColor, compileSignal } from './signal-node.js';
import { tslTransforms } from './transforms.js';

const defaultRegistry = new Map(tslTransforms.map(transform => [transform.name, transform]));

// The host supplies its shader ABI through the function layout and node bindings.
export function emitSignalFunction(graph, { language, layout, registry = defaultRegistry, bindings }) {
  if (language !== 'glsl' && language !== 'wgsl') {
    throw new TypeError('Signal function language must be glsl or wgsl');
  }
  const Builder = language === 'glsl' ? GLSLNodeBuilder : WGSLNodeBuilder;
  const coordinateSystem = language === 'glsl' ? WebGLCoordinateSystem : WebGPUCoordinateSystem;
  const builder = new Builder(null, { coordinateSystem, backend: {}, debug: { diagnostics: { keywords: false } } });
  builder.setShaderStage('fragment');

  const shader = Fn(parameters => {
    const host = bindings(parameters);
    if (!host.frame) throw new TypeError('Signal function requires host frame bindings');
    const compiled = compileSignal(graph, registry, host);
    return layout.type === 'vec4' ? asColor(compiled) : compiled.node;
  }).setLayout(layout);

  const incomingStack = getCurrentStack();
  try {
    const code = builder.buildFunctionCode(shader.shaderNode);
    if (builder.uniforms.fragment.length || builder.getAttributesArray().length || builder.varyings.length) {
      throw new TypeError('Signal function must receive renderer inputs through host bindings');
    }
    return builder.getCodes('fragment') + code;
  } finally {
    // Three keeps the active TSL stack in module state while building a function.
    setCurrentStack(incomingStack);
  }
}
