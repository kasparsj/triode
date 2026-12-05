import { expect, it, vi } from 'vitest';
import { createCueAdmission } from '../../site/playground-r3f/cue-admission.js';
import { cueErrorLocation, evaluateNamedCue, runCue } from '../../site/playground-r3f/cue-runner.js';
import { cueParameterFootprints, cueRange } from '../../site/playground-r3f/cue-source.js';

function harness(makeScope: () => object = () => ({ o0: 'o0', o1: 'o1' })) {
  const admission = createCueAdmission();
  const admit = vi.fn(admission.admit);
  const run = vi.fn(async (_lease, evaluate, _options?) => await evaluate(makeScope()));
  return { admit, run, shutdown: admission.shutdown };
}

function buffer(source: string) {
  return { source, range: [0, source.length], gesture: 'buffer' };
}

it('preserves selected source, computed editor reads and caller-owned options', async () => {
  const source = `throw new Error('outside selection');

const key = choose();
solid(params[key]).out(o1);

throw new Error('also outside selection');`;
  const writes = new Map();
  const choose = vi.fn(() => 'width');
  const host = harness(() => ({ o1: 'o1', choose, solid: value => ({ out: output => writes.set(output, value) }) }));
  const reads = new Map();
  const range = cueRange(source, source.indexOf('const'), source.indexOf('\n\nthrow'), 'line');
  const params = Object.freeze({ width: 7 });
  const callerOptions = { params, computedParamReads: reads };
  await runCue(host, {
    source, range, gesture: 'line',
    prepare(destinations, lease) {
      expect([...destinations]).toEqual(['o1']);
      expect(lease).toBe(host.admit.mock.results[0].value);
      const parameterPlan = cueParameterFootprints(source, range, destinations);
      return {
        parameterPlan,
        bindings: { params, [parameterPlan.recorder]: (site, key) => { reads.set(site, key); return key; } },
        options: callerOptions,
      };
    },
  });
  expect(writes).toEqual(new Map([['o1', 7]]));
  expect(reads).toEqual(new Map([[0, 'width']]));
  expect(choose).toHaveBeenCalledOnce();
  expect(host.run.mock.calls[0][2]).toBe(callerOptions);
  expect(host.admit.mock.results[0].value.signal.aborted).toBe(false);
});

it('evaluates a frozen gallery parameter object without replacing it', async () => {
  const params = Object.freeze({ frequency: 14 });
  const capture = vi.fn();
  const host = harness(() => ({ o0: 'o0', capture }));
  const source = `// @cue writes=o0
await Promise.resolve();
capture(params, Object.isFrozen(params), params.frequency);`;
  await runCue(host, {
    ...buffer(source),
    prepare: () => ({ bindings: { params } }),
  });
  expect(capture.mock.calls[0][0]).toBe(params);
  expect(capture).toHaveBeenCalledWith(params, true, 14);
});

it('passes named preview scope arguments into the compiled async function', async () => {
  const host = harness(() => ({ o0: 'o0', scene: 23 }));
  await expect(runCue(host, {
    ...buffer('// @cue writes=o0\nawait Promise.resolve(); return [arguments[0], scene, typeof scope];'),
    evaluateCue: evaluateNamedCue,
  })).resolves.toEqual(['o0', 23, 'undefined']);
});

it('allows a local declaration to shadow a named preview binding', async () => {
  const createRef = () => ({ current: null });
  const host = harness(() => ({ ref: createRef, React: { createRef } }));
  await expect(runCue(host, {
    ...buffer('// @cue writes=o0\nconst ref = React.createRef(); return ref.current;'),
    evaluateCue: evaluateNamedCue,
  })).resolves.toBeNull();
});

it('preserves original offsets and gesture diagnostics and cancels failed compilation', async () => {
  const host = harness();
  const source = '\n\n// @cue writes=o0\nconst broken = (';
  const range = [source.indexOf('//'), source.length];
  await expect(runCue(host, { source, range, gesture: 'line' })).rejects.toMatchObject({
    stage: 'Parse', message: expect.stringMatching(/^4:\d+ .*Try Block Run \(Alt\+Enter\)\.$/),
  });
  expect(host.run).not.toHaveBeenCalled();
  expect(host.admit.mock.results[0].value.signal.aborted).toBe(true);
});

it('does not admit an invalid footprint and cancels unsuccessful preparation or async evaluation', async () => {
  const host = harness();
  await expect(runCue(host, buffer('let value = 2'))).rejects.toMatchObject({ stage: 'Admission' });
  expect(host.admit).not.toHaveBeenCalled();

  const prepareError = Error('cannot prepare');
  await expect(runCue(host, { ...buffer('solid(1).out(o0);'), prepare: () => { throw prepareError; } }))
    .rejects.toBe(prepareError);
  expect(host.admit.mock.results[0].value.signal.aborted).toBe(true);
  expect(host.run).not.toHaveBeenCalled();

  const evaluateError = Error('cannot evaluate');
  const failing = harness(() => ({ fail: () => Promise.reject(evaluateError) }));
  await expect(runCue(failing, buffer('// @cue writes=o0\nawait fail();'))).rejects.toBe(evaluateError);
  expect(failing.admit.mock.results[0].value.signal.aborted).toBe(true);
});

it('cancelling an older failed run does not release a newer same-output lease', async () => {
  let release: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const host = harness(() => ({ pending }));
  const older = runCue(host, buffer('// @cue writes=o0\nawait pending; throw new Error("old");'));
  const rejected = expect(older).rejects.toThrow('old');
  const newest = runCue(host, buffer('// @cue writes=o0\nreturn 42;'));
  await expect(newest).resolves.toBe(42);
  release();
  await rejected;
  const lease = host.admit.mock.results[1].value;
  expect(lease.signal.aborted).toBe(false);
  host.shutdown();
  expect(lease.signal.aborted).toBe(true);
  expect(lease.signal.reason.message).toBe('Scene host is shut down');
});

it('locates whole-buffer output writes without re-evaluating cues', async () => {
  const source = `// Paint · Hydra → o1
solid(1).out(o1);

// Height · Hydra → o2
const height = solid(params[key]);
height.out(o2);

render(o2);`;
  const producers = new Map();
  const evaluated = vi.fn();
  const host = {
    ...harness(),
    async run(_lease, evaluate, { findProducer }) {
      await evaluate({
        o1: 'o1', o2: 'o2', key: 'strength', params: { strength: 2 },
        solid: value => {
          evaluated(value);
          return { out: output => producers.set(output, findProducer(output)) };
        },
        render() {},
      });
    },
  };
  await runCue(host, {
    ...buffer(source),
    trackProducers: true,
    prepare(destinations) {
      const parameterPlan = cueParameterFootprints(source, [0, source.length], destinations);
      return { parameterPlan, bindings: { [parameterPlan.recorder]: (_site, key) => key } };
    },
  });
  expect(evaluated.mock.calls).toEqual([[1], [2]]);
  const height = producers.get('o2');
  expect(height).toMatchObject({ name: 'Height', source });
  expect(source.slice(...height.range).trim()).toBe(`// Height · Hydra → o2
const height = solid(params[key]);
height.out(o2);`);
  expect(producers.get('o1')).toMatchObject({ name: 'Paint' });
});

it.each([
  ['solid(1).out(o2);\n\nsolid(2).out(o2);', { o2: 'o2' }],
  ['if (enabled) solid(1).out(o2);', { o2: 'o2', enabled: true }],
  ['solid(1).out(o2);\n\nconst key = "out";\nsolid(2)[key](o2);', { o2: 'o2' }],
])('does not infer an ambiguous producer for %s', async (source, scope) => {
  let producer: unknown;
  const host = {
    ...harness(),
    async run(_lease, evaluate, { findProducer }) {
      await evaluate({ ...scope, solid: () => ({ out: output => { producer = findProducer(output); } }) });
    },
  };
  await runCue(host, { ...buffer(source), trackProducers: true });
  expect(producer).toBeNull();
});

it('locates an error in an authored block after multiline JSX transpilation', async () => {
  const source = `// Terrain
renderScene(<>
  <mesh />
  <mesh />
</>, o0);

// Height · Hydra → o2
solid(1).out(o2);
throw new Error('test failure');`;
  const host = harness(() => ({
    React: { createElement() {} }, renderScene() {}, solid: () => ({ out() {} }), o0: 'o0', o2: 'o2',
  }));
  const error = await runCue(host, { ...buffer(source), trackProducers: true }).catch(cause => cause);
  expect(error.message).toBe('test failure');
  expect(cueErrorLocation(error, source, [0, source.length])).toMatchObject({ line: 9, name: 'Height' });
  expect(cueErrorLocation(new Error('outside compilation'), source, [source.indexOf('// Height'), source.length]))
    .toEqual({ name: 'Height' });
});
