// SPDX-License-Identifier: AGPL-3.0-only
import { WebGLCoordinateSystem, WebGPUCoordinateSystem } from 'three';
import { Fn, getCurrentStack, setCurrentStack } from 'three/tsl';
import { GLSLNodeBuilder, WGSLNodeBuilder } from 'three/webgpu';
import { asColor, compileSignal } from './signal-node.js';
import { tslTransforms } from './transforms.js';

const defaultRegistry = new Map(tslTransforms.map(transform => [transform.name, transform]));
const structValueType = /^(?:bool|int|uint|float|color|[biu]?vec[234]|mat[234])$/;

function getFunctionStructs(builder) {
  // The full GLSL struct section also declares fragment outputs, which belong to the host.
  const declarations = new Map();
  for (const { name, members } of builder.structs.fragment) {
    const mappedMembers = members.map(member => {
      if (member.atomic) throw new TypeError(`Signal struct ${name} cannot contain atomic members`);
      if (!structValueType.test(member.type) && !declarations.has(member.type)) {
        throw new TypeError(`Signal struct ${name} requires a declared TSL member type: ${member.type}`);
      }
      return { ...member, type: builder.getType(member.type) };
    });
    const declaration = `struct ${name} {\n${builder.getStructMembers({ members: mappedMembers })}\n};\n`;
    if (declarations.has(name) && declarations.get(name) !== declaration) {
      throw new TypeError(`Signal function has conflicting declarations for struct ${name}`);
    }
    declarations.set(name, declaration);
  }
  return [...declarations.values()].join('');
}

// The host supplies its shader ABI through the function layout and node bindings.
export function emitSignalFunction(graph, { language, layout, registry = defaultRegistry, bindings }) {
  if (language !== 'glsl' && language !== 'wgsl') {
    throw new TypeError('Signal function language must be glsl or wgsl');
  }
  const Builder = language === 'glsl' ? GLSLNodeBuilder : WGSLNodeBuilder;
  const coordinateSystem = language === 'glsl' ? WebGLCoordinateSystem : WebGPUCoordinateSystem;
  const builder = new Builder(null, { coordinateSystem, backend: {}, debug: { diagnostics: { keywords: false } } });
  const rejectRendererInput = () => {
    throw new TypeError('Signal function must receive renderer inputs through host bindings');
  };
  // AttributeNode otherwise substitutes a constant when geometry is absent.
  builder.hasGeometryAttribute = rejectRendererInput;
  builder.getFragCoord = rejectRendererInput;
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
    const usesBuiltins = Object.values(builder.builtins).some(stage => (stage.size ?? stage.length) > 0);
    // PointUVNode emits gl_PointCoord directly, bypassing the builder's built-in tracking.
    const usesPointUV = [...builder.nodes].some(node => node.isPointUVNode);
    const usesOutputStruct = builder.structs.fragment.some(struct => struct.output);
    if (builder.uniforms.fragment.length || builder.getAttributesArray().length || builder.varyings.length ||
        usesBuiltins || usesPointUV || usesOutputStruct)
      rejectRendererInput();
    return getFunctionStructs(builder) + builder.getCodes('fragment') + code;
  } finally {
    // Three keeps the active TSL stack in module state while building a function.
    setCurrentStack(incomingStack);
  }
}
