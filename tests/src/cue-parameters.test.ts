import { describe, expect, it } from 'vitest';
import { createCueParameters } from '../../site/playground-r3f/cue-parameters.js';

const job = (paramScope, ...outputs) => ({
  paramScope, graphs: new Map(outputs.map(output => [output, {}])), liveReaders: new Map(),
});

describe('published cue parameter readers', () => {
  it('updates independent published outputs and stops updating the one that retires', () => {
    const controls = createCueParameters();
    const scope = { values: { speed: 1 } };
    const original = job(scope, 'o0', 'o1');
    const first = controls.declare(original, 'o0', 'speed', scope.values);
    const second = controls.declare(original, 'o1', 'speed', scope.values);
    expect(controls.status(scope, 'speed')).toBeUndefined();
    controls.publish(original);
    expect(controls.status(scope, 'speed')).toBe('live');
    expect(controls.update(scope, 'speed', 2)).toBe(true);
    expect(first()).toBe(2);
    expect(second()).toBe(2);

    controls.publish(job(scope, 'o0'));
    expect(controls.update(scope, 'speed', 3)).toBe(true);
    expect(first()).toBe(2);
    expect(second()).toBe(3);
    expect(controls.inspect('o1')).toEqual({ speed: 3 });
    controls.retire('o1');
    expect(controls.status(scope, 'speed')).toBeUndefined();
    expect(controls.update(scope, 'speed', 4)).toBe(false);
    expect(second()).toBe(3);
  });

  it('leaves old readers active during a trial and publishes the latest draft values', () => {
    const controls = createCueParameters();
    const scope = { values: { speed: 1 } };
    const ready = job(scope, 'o0');
    const current = controls.declare(ready, 'o0', 'speed', scope.values);
    controls.publish(ready);
    const trial = job(scope, 'o0');
    const candidate = controls.declare(trial, 'o0', 'speed', scope.values);
    const failed = job(scope, 'o0');
    const abandoned = controls.declare(failed, 'o0', 'speed', scope.values);
    scope.values.speed = 2;
    controls.update(scope, 'speed', 2);
    expect(current()).toBe(2);
    expect(candidate()).toBe(1);
    expect(abandoned()).toBe(1);

    expect(controls.refresh(trial)).toBe(true);
    expect(controls.refresh(trial)).toBe(false);
    controls.publish(trial);
    expect(candidate()).toBe(2);
    expect(controls.update({ values: { speed: 3 } }, 'speed', 3)).toBe(false);
    expect(controls.update(scope, 'speed', 4)).toBe(true);
    expect(current()).toBe(2);
    expect(candidate()).toBe(4);
    expect(abandoned()).toBe(1);
  });

  it('rejects undeclared or non-scalar controls and retires all owners at shutdown', () => {
    const controls = createCueParameters();
    const scope = { values: { count: 5, custom: NaN } };
    const ready = job(scope, 'o0');
    expect(() => controls.declare(ready, 'o0', 'missing', scope.values)).toThrow('declared scalar');
    expect(() => controls.declare(ready, 'o0', 'custom', scope.values)).toThrow('declared scalar');
    const count = controls.declare(ready, 'o0', 'count', scope.values);
    controls.publish(ready);
    controls.shutdown();
    expect(controls.update(scope, 'count', 6)).toBe(false);
    expect(count()).toBe(5);
  });

  it('keeps stale static owners pending while a live reader rides the same control', () => {
    const controls = createCueParameters();
    const scope = { values: { speed: 1 } };
    const first = { label: 'o0' };
    const second = { label: 'o1' };
    const liveOutput = { label: 'o2' };
    const makeStatic = (destinations, value = scope.values.speed) => ({
      ...job(scope, ...destinations), params: { speed: value },
      paramFootprints: new Map(destinations.map(output => [output.label, { names: new Set(['speed']) }])),
    });
    const original = makeStatic([first, second]);
    original.graphs.set(liveOutput, {});
    const read = controls.declare(original, liveOutput, 'speed', original.params);
    controls.publish(original);
    expect(controls.status(scope, 'speed')).toBe('live');

    scope.values.speed = 2;
    expect(controls.update(scope, 'speed', 2)).toBe(true);
    expect(read()).toBe(2);
    expect(controls.status(scope, 'speed')).toBe('pending');
    controls.publish(makeStatic([first]));
    expect(controls.status(scope, 'speed')).toBe('pending');
    controls.retire(second);
    expect(controls.status(scope, 'speed')).toBe('live');
    expect(controls.status({ values: { speed: 3 } }, 'speed')).toBeUndefined();
  });

  it('removes structural ownership when an output is published without the old read', () => {
    const controls = createCueParameters();
    const scope = { values: { width: 2 } };
    const output = { label: 'o1' };
    controls.publish({ ...job(scope, output), params: { width: 1 }, paramReads: new Set(['width']),
      paramFootprints: new Map([['o1', { opaque: true }]]) });
    expect(controls.status(scope, 'width')).toBe('pending');
    controls.publish(job(scope, output));
    expect(controls.status(scope, 'width')).toBeUndefined();
  });

  it('keeps scene readers, refreshes a staged deformation, and restores active fallback ownership', () => {
    const controls = createCueParameters();
    const scope = { values: { speed: 1, shape: 1, width: 1 } };
    const output = { label: 'o0' };
    const scene = { ...job(scope, output), params: { ...scope.values },
      paramFootprints: new Map([[output.label, { names: new Set(['width']) }]]) };
    const sceneSpeed = controls.declare(scene, output, 'speed', scene.params);
    controls.publish(scene);

    const previous = () => 1;
    const wave = { ...job(scope), heightRules: new Map([[output, previous]]), params: { ...scope.values },
      paramFootprints: new Map([[output.label, { names: new Set(['shape']) }]]) };
    const waveSpeed = controls.declare(wave, output, 'speed', wave.params);
    scope.values.speed = 2;
    expect(controls.refresh(wave)).toBe(true);
    controls.publish(wave);

    const late = { ...job(scope), heightRules: new Map([[output, () => 2]]) };
    const failed = { ...job(scope), heightRules: new Map([[output, () => NaN]]) };
    const lateSpeed = controls.declare(late, output, 'speed', scope.values);
    const failedSpeed = controls.declare(failed, output, 'speed', scope.values);
    controls.publish(late);
    scope.values.shape = 2;
    scope.values.width = 2;
    expect(controls.status(scope, 'shape')).toBeUndefined();
    expect(controls.status(scope, 'width')).toBe('pending');
    expect(controls.update(scope, 'speed', 3)).toBe(true);
    expect([sceneSpeed(), waveSpeed(), lateSpeed(), failedSpeed()]).toEqual([3, 3, 3, 2]);

    controls.recoverDeformation(output, previous);
    expect(controls.status(scope, 'shape')).toBe('pending');
    expect(controls.update(scope, 'speed', 4)).toBe(true);
    expect([sceneSpeed(), waveSpeed(), lateSpeed()]).toEqual([4, 4, 3]);
    controls.publish(job(scope, output));
    expect(controls.update(scope, 'speed', 5)).toBe(false);
    expect(controls.status(scope, 'shape')).toBeUndefined();
    expect(controls.status(scope, 'width')).toBeUndefined();
  });

  it('retires static deformation reads from a full-buffer cue without dropping scene reads', () => {
    const controls = createCueParameters();
    const scope = { values: { speed: 1, shape: 1, size: 1 } };
    const output = { label: 'o0' };
    const fullRule = () => 1;
    const publishFull = () => {
      const both = { ...job(scope, output), heightRules: new Map([[output, fullRule]]),
        params: { ...scope.values }, paramFootprints: new Map([
          [output.label, { names: new Set(['size']) }],
          ['height:o0', { names: new Set(['shape', 'speed']) }],
        ]) };
      const sceneReader = controls.declare(both, output, 'speed', scope.values);
      controls.publish(both);
      for (const name of ['shape', 'size', 'speed']) scope.values[name]++;
      return sceneReader;
    };
    const sceneReader = publishFull();
    expect(controls.status(scope, 'shape')).toBe('pending');
    expect(controls.status(scope, 'speed')).toBe('pending');
    controls.recoverDeformation(output, () => 0);
    expect(controls.status(scope, 'shape')).toBeUndefined();
    expect(controls.status(scope, 'size')).toBe('pending');
    expect(controls.status(scope, 'speed')).toBe('live');
    controls.update(scope, 'speed', 4);
    expect(sceneReader()).toBe(4);

    publishFull();
    controls.publish({ ...job(scope), heightRules: new Map([[output, () => 2]]) });
    controls.publish({ ...job(scope), heightRules: new Map([[output, () => 3]]) });
    controls.recoverDeformation(output, () => 2);
    expect(controls.status(scope, 'shape')).toBeUndefined();
    expect(controls.status(scope, 'size')).toBe('pending');
  });

  it('only considers the computed keys observed by each published output', () => {
    const controls = createCueParameters();
    const scope = { values: { speed: 1.5, side: 50 } };
    const field = { label: 'o0' };
    const wave = { label: 'o1' };
    controls.publish({ ...job(scope, field, wave), params: { speed: 1, side: 50 },
      paramFootprints: new Map([['o0', { computed: new Set([0]) }], ['o1', { names: new Set(['speed']) }]]),
      paramReads: new Set(['speed', 'side']), computedParamReads: new Map([[0, new Set(['side'])]]) });
    expect(controls.status(scope, 'speed')).toBe('pending');
    controls.publish({ ...job(scope, wave), params: { speed: 1.5 },
      paramFootprints: new Map([['o1', { names: new Set(['speed']) }]]) });
    expect(controls.status(scope, 'speed')).toBe('applied');
  });
});
