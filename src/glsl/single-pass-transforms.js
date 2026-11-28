// SPDX-License-Identifier: AGPL-3.0-only
// Derived in part from Hydra / hydra-synth transform definitions.
export default () => ({
  osc: {
    name: 'osc',
    type: 'src',
    inputs: [
      {
        type: 'float',
        name: 'frequency',
        default: 60,
      },
  {
        type: 'float',
        name: 'sync',
        default: 0.1,
      },
  {
        type: 'float',
        name: 'offset',
        default: 0,
      }
    ],
    glsl:
  `   vec2 st = _st;
   float r = sin((st.x-offset/frequency+time*sync)*frequency)*0.5  + 0.5;
   float g = sin((st.x+time*sync)*frequency)*0.5 + 0.5;
   float b = sin((st.x+offset/frequency+time*sync)*frequency)*0.5  + 0.5;
   return vec4(r, g, b, 1.0);`
  },
  rotate: {
    name: 'rotate',
    type: 'coord',
    inputs: [
      {
        type: 'float',
        name: 'angle',
        default: 10,
      },
  {
        type: 'float',
        name: 'speed',
        default: 0,
      }
    ],
    glsl:
  `  vec2 xy = _st - vec2(0.5);
   // Convert degrees to radians
   float ang = angle * (3.141592653589793 / 180.0);
   ang = ang + speed *time;
   xy = mat2(cos(ang),-sin(ang), sin(ang),cos(ang))*xy;
   xy += 0.5;
   return xy;`
  },
  rotateDeg: {
    name: 'rotateDeg',
    type: 'coord',
    inputs: [
      {
        type: 'float',
        name: 'angle',
        default: 10,
      },
  {
        type: 'float',
        name: 'speed',
        default: 0,
      }
    ],
    glsl:
  `  vec2 xy = _st - vec2(0.5);
   // Convert degrees to radians
   float ang = angle * (3.141592653589793 / 180.0);
   ang = ang + speed *time;
   xy = mat2(cos(ang),-sin(ang), sin(ang),cos(ang))*xy;
   xy += 0.5;
   return xy;`
  },
  rotateRad: {
    name: 'rotateRad',
    type: 'coord',
    inputs: [
      {
        type: 'float',
        name: 'angle',
        default: 0.174533, // 10 degrees
      },
  {
        type: 'float',
        name: 'speed',
        default: 0,
      }
    ],
    glsl:
  `  vec2 xy = _st - vec2(0.5);
   float ang = angle;
   ang = ang + speed *time;
   xy = mat2(cos(ang),-sin(ang), sin(ang),cos(ang))*xy;
   xy += 0.5;
   return xy;`
  },
  blend: {
    name: 'blend',
    type: 'combine',
    inputs: [
      {
        type: 'float',
        name: 'amount',
        default: 0.5,
      }
    ],
    glsl:
  `   return _c0*(1.0-amount)+_c1*amount;`
  },
  modulate: {
    name: 'modulate',
    type: 'combineCoord',
    inputs: [
      {
        type: 'float',
        name: 'amount',
        default: 0.1,
      }
    ],
    glsl:
  `   //  return fract(st+(_c0.xy-0.5)*amount);
   return _st + _c0.xy*amount;`
  }
})
