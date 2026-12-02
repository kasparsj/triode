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
    expect(controls.has(scope, 'speed')).toBe(false);
    controls.publish(original);
    expect(controls.has(scope, 'speed')).toBe(true);
    expect(controls.update(scope, 'speed', 2)).toBe(true);
    expect(first()).toBe(2);
    expect(second()).toBe(2);

    controls.publish(job(scope, 'o0'));
    expect(controls.update(scope, 'speed', 3)).toBe(true);
    expect(first()).toBe(2);
    expect(second()).toBe(3);
    expect(controls.inspect('o1')).toEqual({ speed: 3 });
    controls.retire('o1');
    expect(controls.has(scope, 'speed')).toBe(false);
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
});
