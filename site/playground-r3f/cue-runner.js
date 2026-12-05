import { compileCue, cueDestinations, cueFailureDetails, cueProducerLookup } from './cue-source.js';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const evaluate = new AsyncFunction('scope', 'source', 'with (scope) { return eval(source); }');

const errorOffsets = new WeakMap();
let cueNumber = 0;

function stackOffset(error, tracking, frame) {
  const site = error?.stack?.match?.(frame);
  if (site) return tracking.sourceOffset?.(Number(site[1]) - 2, Number(site[2]) - 1);
}

function evaluateScopedCue(scope, compiled, filename) {
  const sourceURL = filename ? '\n//# sourceURL=' + filename : '';
  return evaluate(scope, '(async () => {\n' + compiled + '\n})()' + sourceURL);
}

export function evaluateNamedCue(scope, compiled) {
  const body = 'return (async () => {\n' + compiled + '\n})()';
  return new AsyncFunction(...Object.keys(scope), body)(...Object.values(scope));
}

export function cueErrorLocation(error, source, range) {
  if (!range) return {};
  const explicit = ['Parse', 'Admission'].includes(error?.stage) && /^(\d+):(\d+)\s/.exec(error.message);
  const offset = errorOffsets.get(error);
  if (explicit) {
    const line = Number(explicit[1]);
    const column = Number(explicit[2]);
    const lines = source.split('\n');
    const start = lines.slice(0, line - 1).reduce((sum, text) => sum + text.length + 1, 0);
    return cueFailureDetails(source, range, start + column - 1);
  }
  return cueFailureDetails(source, range, offset);
}

export async function runCue(host, { source, range, gesture, prepare, evaluateCue = evaluateScopedCue, trackProducers = false }) {
  const destinations = cueDestinations(source, range, gesture);
  const lease = host.admit(destinations);
  const tracking = trackProducers ? {} : undefined;
  const filename = tracking && 'triode-cue-' + ++cueNumber + '.js';
  const frame = tracking && new RegExp(
    '(?:^[ \\t]+at .*|@)' + filename.replace('.', '\\.') + ':(\\d+):(\\d+)\\)?$', 'm',
  );
  try {
    const { parameterPlan, bindings, options } = prepare?.(destinations, lease) ?? {};
    const compiled = compileCue(source, range, gesture, parameterPlan, tracking);
    let runOptions = options;
    if (tracking) {
      const lookup = cueProducerLookup(source, range);
      runOptions = { ...options, findProducer(output) {
        const producer = lookup(output, stackOffset(new Error(), tracking, frame));
        return producer && { ...producer, source };
      } };
    }
    return await host.run(lease, scope => evaluateCue(Object.assign(scope, bindings), compiled, filename), runOptions);
  } catch (error) {
    lease.cancel();
    if (tracking && error instanceof Error) {
      const visited = new Set();
      for (let cause = error; cause instanceof Error && !visited.has(cause); cause = cause.cause) {
        visited.add(cause);
        const offset = stackOffset(cause, tracking, frame);
        if (offset === undefined) continue;
        errorOffsets.set(error, offset);
        break;
      }
    }
    throw error;
  }
}
