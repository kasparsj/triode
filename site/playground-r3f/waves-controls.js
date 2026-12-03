import {
  createSourceFile, forEachChild, isCallExpression, isIdentifier, isObjectLiteralExpression,
  isPropertyAssignment, isStringLiteralLike, ScriptKind, ScriptTarget,
} from 'typescript';
import { componentIdentity } from './cue-parameters.js';

export const stockWaveName = 'Waves';

export const wavesControls = {
  id: 'waves',
  params: [
    { name: 'speed', label: 'Wave speed', group: 'Motion', min: 0, max: 2, step: 0.05, value: 1, live: true },
    { name: 'side', label: 'Grid side', group: 'Geometry', min: 10, max: 100, step: 1, value: 50, live: false },
  ],
};

export function createWaveState(phase, side) {
  return {
    phase,
    side,
    // Keep the live pose aligned with an eligible reserved scratch frame.
    reserveFrame: true,
    retireWithPreset: true,
    initialize(previous) {
      phase.value = previous?.side === side ? previous.phase.value : 0;
    },
  };
}

const stockOutput = { label: 'o0' };
const legacySchema = { id: wavesControls.id, params: [] };
const stockControlKey = name => componentIdentity(stockOutput, wavesControls, stockWaveName) + ':' + name;

export const legacyWaveControls = wavesControls.params.map(control => ({
  ...control, componentAlias: stockControlKey(control.name),
}));

// Old saved scores build their own sprite and supply its state through renderScene options.
export function legacyWaveSceneState(options, output) {
  if (output.label !== stockOutput.label || !options.pointsWave) return;
  const { phase, side } = options.pointsWave;
  const validate = (previous) => {
    if (!phase?.isUniformNode || !Number.isFinite(phase.value) || phase === previous?.phase
      || !Number.isInteger(side) || side <= 0) {
      throw new TypeError('Expected a new Points Waves phase uniform and a positive integer grid side');
    }
  };
  return { schema: legacySchema, name: stockWaveName, state: createWaveState(phase, side), validate };
}

// A saved inline score can show its original controls before it has live readers.
export function usesLegacyWaveControls(source) {
  if (!source.includes('pointsWave')) return false;
  const parsed = createSourceFile('cue.jsx', source, ScriptTarget.ESNext, false, ScriptKind.JSX);
  function findOption(node) {
    if (isCallExpression(node) && isIdentifier(node.expression) && node.expression.text === 'renderScene') {
      const [, output, options] = node.arguments;
      const stock = !output || (isIdentifier(output) && ['o0', 'undefined'].includes(output.text));
      if (stock && options && isObjectLiteralExpression(options) && options.properties.some(property =>
        isPropertyAssignment(property) && (isIdentifier(property.name) || isStringLiteralLike(property.name)) &&
        property.name.text === 'pointsWave' && isObjectLiteralExpression(property.initializer))) return true;
    }
    return forEachChild(node, findOption);
  }
  return findOption(parsed) === true;
}

export function normalizeWaveControls(saved, legacyScore = false) {
  if (!saved) return saved;
  const overrides = { ...saved };
  for (const { name, min, max, step } of wavesControls.params) {
    const key = stockControlKey(name);
    if (Object.hasOwn(saved, key)) {
      // Old authored scores still read params.side and liveParam("speed").
      overrides[name] = saved[key];
    } else if (!legacyScore && Object.hasOwn(saved, name)) {
      const parsed = Number.parseFloat(saved[name]);
      const bounded = Math.min(max, Math.max(min, Number.isFinite(parsed) ? parsed : 0));
      const stepCount = bounded / step;
      if (name === 'side') overrides[key] = Math.floor(bounded);
      else if (Math.abs(stepCount - Math.round(stepCount)) < 1e-8) overrides[key] = bounded;
      else overrides[key] = Math.round(stepCount) * step;
    }
  }
  return overrides;
}
