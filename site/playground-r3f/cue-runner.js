import { compileCue, cueDestinations } from './cue-source.js';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const evaluate = new AsyncFunction('scope', 'source', 'with (scope) { return eval(source); }');

function evaluateScopedCue(scope, compiled) {
  return evaluate(scope, '(async () => {\n' + compiled + '\n})()');
}

export function evaluateNamedCue(scope, compiled) {
  const body = 'return (async () => {\n' + compiled + '\n})()';
  return new AsyncFunction(...Object.keys(scope), body)(...Object.values(scope));
}

export async function runCue(host, { source, range, gesture, prepare, evaluateCue = evaluateScopedCue }) {
  const destinations = cueDestinations(source, range, gesture);
  const lease = host.admit(destinations);
  try {
    const { parameterPlan, bindings, options } = prepare?.(destinations, lease) ?? {};
    const compiled = compileCue(source, range, gesture, parameterPlan);
    return await host.run(lease, scope => evaluateCue(Object.assign(scope, bindings), compiled), options);
  } catch (error) {
    lease.cancel();
    throw error;
  }
}
