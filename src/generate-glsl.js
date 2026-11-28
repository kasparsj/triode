// SPDX-License-Identifier: AGPL-3.0-only
// Derived in part from hydra-synth/src/generate-glsl.js (https://github.com/hydra-synth/hydra-synth).
import {typeLookup, getLookup, getTypeLookup, castType, replaceGenType} from "./types.js";

// converts a tree of javascript functions to a shader
export default function(source, context) {
  return generateParams(createParams(), source, source.transforms, context)
}

function createParams(options = {}) {
  return Object.assign({
    // todo: make it object, so that duplicates are filtered out
    uniforms: [], // list of uniforms used in shader
    glslFunctions: [], // list of functions used in shader
    fragColor: '',
    position: '',
  }, options)
}

function generateParams(shaderParams, source, transforms, context) {
  if (!shaderParams.fragColor) {
    shaderParams.fragColor = generateGlsl(source, transforms, shaderParams, context)('st', 'vec4', 1.0)
  }
  if (context.generatePosition && !shaderParams.position && !shaderParams.combine) {
    shaderParams.position = generateGlsl(source, transforms.filter((tr) => {
      return tr.transform.type !== 'combine';
    }), shaderParams, context)('st', 'vec4', 1.0) // todo: should be vec3
  }
  // remove uniforms with duplicate names
  if (shaderParams.uniforms) {
    let uniforms = {}
    shaderParams.uniforms.forEach((uniform) => uniforms[uniform.name] = uniform)
    shaderParams.uniforms = Object.values(uniforms)
  }
  return shaderParams
}

// recursive function for generating shader string from object containing functions and user arguments. Order of functions in string depends on type of function
// to do: improve variable names
function generateGlsl (source, transforms, shaderParams, context) {
  const srcFn = source && source.transforms && source.transforms[0] && source.transforms[0].synth && source.transforms[0].synth.generators
    ? source.transforms[0].synth.generators.src
    : null
  // transform function that outputs a shader string corresponding to gl_FragColor
  const empty = () => '';
  var fragColor = empty
  transforms.map((transform, i) => {
    if (transform.transform.type === 'genType') {
      transform.transform = replaceGenType(transform.transform, i ? 'color' : 'coord');
    }
    if (transform.transform.type === 'glsl') {
      fragColor = () => transform.userArgs[0];
      return;
    }
    var inputs = transform._cachedInputs;
    if (!inputs) {
      inputs = context.formatArguments(transform, shaderParams.uniforms.length);
    }
    transform._cachedInputs = inputs;
    inputs.forEach((input) => {
      if(input.isUniform) shaderParams.uniforms.push(input)
    })

    // add new glsl function to running list of functions
    if(!contains(transform, shaderParams.glslFunctions)) shaderParams.glslFunctions.push(transform)

    // current function for generating frag color shader code
    var f0 = fragColor
    if (transform.transform.type === 'src' || transform.transform.type === 'vert') {
      fragColor = (uv, returnType, alpha) => `${shaderString(uv, transform, inputs, shaderParams, returnType, context, alpha)}`
    } else if (transform.transform.type === 'coord') {
      fragColor = f0 === empty
        ? (uv, returnType, alpha) => `${shaderString(uv, transform, inputs, shaderParams, returnType, context, alpha)}`
        : (uv, returnType, alpha) => `${f0(`${shaderString(uv, transform, inputs, shaderParams, 'vec2', context)}`, returnType, alpha)}`
    } else if (transform.transform.type === 'color') {
      fragColor = (uv, returnType, alpha) =>  `${shaderString(`${f0(uv, 'vec4')}`, transform, inputs, shaderParams, returnType, context, alpha)}`
    } else if (transform.transform.type === 'combine') {
      // combining two generated shader strings (i.e. for blend, mult, add funtions)
      const sourceVert = context.isVertexSource(source);
      const input0Vert = context.isVertexSource(inputs[0].value);
      if (sourceVert || input0Vert) {
        const params = Object.assign({}, shaderParams, {
          fragColor: fragColor('st', 'vec4', 1.0) || 'vec4(0)',
        });
        Object.assign(shaderParams, createParams({
          glslFunctions: [transform],
          combine: true,
        }));
        const trans = source.transforms.slice(0, source.transforms.indexOf(transform));
        source.passes.unshift(source.createPass(generateParams(params, source, trans, context), {renderTarget: source.output.temp0}));
        if (typeof srcFn !== 'function') {
          throw new Error('combine transform requires a src() generator')
        }
        const temp0 = srcFn(source.output.temp0.texture);
        f0 = (uv, returnType, alpha) => `${generateGlsl(temp0, temp0.transforms, shaderParams, context)(uv, returnType, alpha)}`
      }
      let f1
      if (context.isShaderSource(inputs[0].value)) {
        if (input0Vert || sourceVert) {
          if (typeof srcFn !== 'function') {
            throw new Error('combine transform requires a src() generator')
          }
          inputs[0].value.output = source.output;
          source.passes.unshift(...inputs[0].value.compile({renderTarget: source.output.temp1}));
          const temp1 = srcFn(source.output.temp1.texture);
          f1 = (uv, returnType, alpha) => `${generateGlsl(temp1, temp1.transforms, shaderParams, context)(uv, returnType, alpha)}`
        }
        else {
          f1 = (uv, returnType, alpha) => `${generateGlsl(inputs[0].value, inputs[0].value.transforms, shaderParams, context)(uv, returnType, alpha)}`
        }
      }
      else {
        f1 = (inputs[0].isUniform ? () => inputs[0].name : () => inputs[0].value)
      }
      fragColor = (uv, returnType, alpha) => `${shaderString(`${f0(uv, 'vec4')}, ${f1(uv, 'vec4')}`, transform, inputs.slice(1), shaderParams, returnType, context, alpha)}`
    } else if (transform.transform.type === 'combineCoord') {
      // combining two generated shader strings (i.e. for modulate functions)
      const f1 = inputs[0].value && inputs[0].value.transforms
          ? (uv, returnType, alpha) => `${generateGlsl(inputs[0].value, inputs[0].value.transforms, shaderParams, context)(uv, returnType, alpha)}`
          : (inputs[0].isUniform ? () => inputs[0].name : () => inputs[0].value)
      fragColor = (uv, returnType, alpha) => `${f0(`${shaderString(`${uv}, ${f1(uv, 'vec4')}`, transform, inputs.slice(1), shaderParams, 'vec2', context)}`, returnType, alpha)}`
    }
    else {
      console.warn('no support for type: ' + transform.transform.type)
    }
  })
  if (source.getter) {
    var f2 = fragColor
    fragColor = (uv, returnType, alpha) => castType(f2(uv, returnType, alpha) + `.${source.getter}`, getTypeLookup[source.getter], returnType, 1.0)
  }
  return fragColor
}

// assembles a shader string containing the arguments and the function name, i.e. 'osc(uv, frequency)'
function shaderString (uv, transform, inputs, shaderParams, returnType, context, alpha = 0.0) {
  const str = inputs.map((input) => {
    if (input.isUniform) {
      return input.name
    } else if (input.value && input.value.transforms) {
      // this by definition needs to be a generator, hence we start with 'st' as the initial value for generating the glsl fragment
      if (!input.value.getter && typeLookup[input.value.transforms[0].transform.type] !== input.type) {
        // todo: add getter only if input.type is larger
        input.value.getter = getLookup[input.type];
      }
      return `${generateGlsl(input.value, input.value.transforms, shaderParams, context)('st', input.type)}`
    }
    return input.value
  }).reduce((p, c) => `${p}, ${c}`, '')

  var func = `${transform.transform.glslName}(${uv}${str})`
  const expression = castType(func, typeLookup[transform.transform.type].returnType, returnType, alpha);
  context.checkExpression?.(expression);
  return expression;
}

// check whether array
function contains(object, arr) {
  for(var i = 0; i < arr.length; i++){
    if(object.name == arr[i].name) return true
  }
  return false
}

