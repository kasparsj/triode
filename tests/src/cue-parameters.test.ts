import { describe, expect, it } from 'vitest';
import {
  createCueParameters, initializeComponentStates, prepareComponentParameters, readComponentOverrides,
} from '../../site/playground-r3f/cue-parameters.js';
import {
  createWaveState, normalizeWaveControls, usesLegacyWaveControls, wavesControls,
} from '../../site/playground-r3f/waves-controls.js';

const job = (paramScope, ...outputs) => ({
  paramScope, graphs: new Map(outputs.map(output => [output, {}])), liveReaders: new Map(),
});

describe('component parameter bindings', () => {
  const output = { label: 'o0' };
  const producer = { label: 'o1' };
  const schema = {
    id: 'surface', params: [
      { name: 'relief', label: 'Relief', group: 'Surface', value: 0.6, min: 0, max: 2, step: 0.01, live: true },
      { name: 'subdivisions', label: 'Subdivisions', group: 'Geometry', value: 64, min: 8, max: 160, step: 1, live: false },
    ],
  };
  const ridgeRelief = 'component:o0:surface:Ridge:relief';
  const basinRelief = 'component:o0:surface:Basin:relief';
  const ridgeSubdivisions = 'component:o0:surface:Ridge:subdivisions';

  function prepare(scope) {
    const components = new Map();
    const trial = { ...job(scope, output), graphs: new Map([[output, { components }]]) };
    const params = { ...scope.values };
    const overrides = new Map(scope.componentOverrides);
    return {
      trial,
      bind: (instance: string) => prepareComponentParameters(components, output, schema, instance, params, overrides),
    };
  }

  it('hydrates discovered fields, leaves invalid values at default and consumes only published field seeds', () => {
    const params = createCueParameters();
    const componentOverrides = readComponentOverrides({
      [ridgeRelief]: 1.13, [basinRelief]: 2.5, [ridgeSubdivisions]: 43.5,
      'component:o0:surface:Bank:relief': 1.4, 'component:o2:surface:Bank:relief': 1.2, speed: 2,
    });
    const scope = { values: {}, componentOverrides };
    const { trial, bind } = prepare(scope);
    const ridge = bind('Ridge');
    ridge.register();
    const basin = bind('Basin');
    basin.register();
    expect(() => bind('Ridge').register()).toThrow('Duplicate component instance "Ridge" on o0');
    expect(componentOverrides.size).toBe(5);
    expect(params.refresh(trial)).toBe(false);
    expect(ridge.values.relief()).toBe(1.13);
    expect(ridge.values.subdivisions).toBe(64);
    expect(basin.values.relief()).toBe(0.6);
    expect(params.componentControls(scope)).toEqual([]);
    params.publish(job(scope, output, producer));
    expect(componentOverrides.size).toBe(5);

    params.publish(trial);
    expect([...componentOverrides.keys()]).toEqual(['component:o0:surface:Bank:relief', 'component:o2:surface:Bank:relief']);
    expect(params.componentControls(scope).map(({ name, selectedValue }) => [name, selectedValue])).toEqual([
      [ridgeRelief, 1.13], [ridgeSubdivisions, 64], [basinRelief, 0.6], ['component:o0:surface:Basin:subdivisions', 64],
    ]);
  });

  it('refreshes only the staged live reader and keeps setup selected values pending until publication', () => {
    const params = createCueParameters();
    const scope = { values: { [ridgeRelief]: 1.2, [basinRelief]: 0.8, [ridgeSubdivisions]: 64 } };
    const original = prepare(scope);
    const ridge = original.bind('Ridge');
    const basin = original.bind('Basin');
    ridge.register();
    basin.register();
    params.publish(original.trial);
    const staged = prepare(scope);
    const nextRidge = staged.bind('Ridge');
    const unregister = nextRidge.register();
    unregister();
    nextRidge.register();
    const nextBasin = staged.bind('Basin');
    nextBasin.register();
    scope.values[ridgeRelief] = 1.8;
    scope.values[ridgeSubdivisions] = 80;
    expect(params.update(scope, ridgeRelief, 1.8)).toBe(true);
    expect(params.update(scope, ridgeSubdivisions, 80)).toBe(false);
    expect(params.status(scope, ridgeSubdivisions)).toBe('pending');
    expect(nextRidge.values.relief()).toBe(1.2);
    expect(params.refresh(staged.trial)).toBe(true);
    expect([ridge.values.relief(), nextRidge.values.relief()]).toEqual([1.8, 1.8]);
    expect([basin.values.relief(), nextBasin.values.relief()]).toEqual([0.8, 0.8]);
    expect(nextRidge.values.subdivisions).toBe(64);
    params.publish(staged.trial);
    expect(params.status(scope, ridgeSubdivisions)).toBe('pending');

    const edited = prepare(scope);
    const editedRidge = edited.bind('Ridge');
    const renamed = edited.bind('Cove');
    editedRidge.register();
    renamed.register();
    expect(editedRidge.values.subdivisions).toBe(80);
    expect(renamed.values.relief()).toBe(0.6);
    params.publish(edited.trial);
    expect(params.status(scope, ridgeSubdivisions)).toBe('applied');
    expect(params.status(scope, basinRelief)).toBeUndefined();
    expect(params.componentControls(scope).map(({ instance }) => instance)).toEqual(['Ridge', 'Ridge', 'Cove', 'Cove']);
    expect(params.componentControls({ ...scope })).toEqual([]);
  });
});

describe('component state publication', () => {
  const o0 = { label: 'o0' };
  const o1 = { label: 'o1' };
  const paramScope = {};
  type StateTarget = { paramScope: object, components: Map<string, unknown> };
  const scene = (scope = paramScope): StateTarget => ({ paramScope: scope, components: new Map() });
  const bind = (target: StateTarget, output: { label: string }, name: string, side = 50) => {
    const phase = { value: 0 };
    const binding = prepareComponentParameters(target.components, output, wavesControls, name, {}, new Map());
    const unregister = binding.register(createWaveState(phase, side));
    return { phase, unregister };
  };

  it('initializes only same-scope matching instances from their latest phase and side', () => {
    const committed = scene();
    const alpha = bind(committed, o0, 'Alpha');
    const beta = bind(committed, o0, 'Beta');
    const otherOutput = bind(committed, o1, 'Alpha');
    const staged = scene();
    const nextAlpha = bind(staged, o0, 'Alpha', 40);
    const nextBeta = bind(staged, o0, 'Beta');
    const nextOutput = bind(staged, o1, 'Alpha');
    const renamed = bind(staged, o0, 'Renamed');
    expect(() => bind(staged, o0, 'Alpha')).toThrow('Duplicate component instance "Alpha" on o0');
    // Components advance while the same cue waits for its final draw.
    alpha.phase.value = 3;
    beta.phase.value = 6;
    otherOutput.phase.value = 9;
    initializeComponentStates(staged, committed);
    expect([nextAlpha.phase.value, nextBeta.phase.value, nextOutput.phase.value, renamed.phase.value]).toEqual([0, 6, 9, 0]);
    expect(nextBeta.phase).not.toBe(beta.phase);
    const reset = scene({});
    const newScope = bind(reset, o0, 'Beta');
    initializeComponentStates(reset, committed);
    expect(newScope.phase.value).toBe(0);
    expect([alpha.phase.value, beta.phase.value, otherOutput.phase.value]).toEqual([3, 6, 9]);
  });

  it('unregisters only its candidate binding, even if a replacement has the same identity', () => {
    const committed = scene();
    const active = bind(committed, o0, 'Alpha');
    const staged = scene();
    const abandoned = bind(staged, o0, 'Alpha');
    const sibling = bind(staged, o1, 'Alpha');
    active.phase.value = 3;
    abandoned.unregister();
    const replacement = bind(staged, o0, 'Alpha');
    abandoned.unregister();
    initializeComponentStates(staged, committed);
    expect([abandoned.phase.value, replacement.phase.value, sibling.phase.value, active.phase.value]).toEqual([0, 3, 0, 3]);
    replacement.unregister();
    sibling.unregister();
    expect(staged.components.size).toBe(0);
    expect(committed.components.size).toBe(1);
  });

  it('migrates only the stock Wave aliases and leaves explicit component values in charge', () => {
    const speed = 'component:o0:waves:Waves:speed';
    const side = 'component:o0:waves:Waves:side';
    const other = 'component:o1:waves:Waves:side';
    const saved = Object.freeze({ speed: 0.35, side: 64, cameraHeight: 3.2, [other]: 30 });
    expect(normalizeWaveControls(saved)).toEqual({ ...saved, [speed]: 0.35, [side]: 64 });
    const mixed = { ...saved, [speed]: 0.5, [side]: 42 };
    expect(normalizeWaveControls(mixed)).toEqual({ ...mixed, speed: 0.5, side: 42 });
    expect(normalizeWaveControls(null)).toBeNull();
  });

  it('recognizes the inline legacy option regardless of layout and ignores commented examples', () => {
    expect(usesLegacyWaveControls('renderScene(scene, o0, {\n  pointsWave: { phase, side },\n});')).toBe(true);
    expect(usesLegacyWaveControls('renderScene(scene, o0, { pointsWave: { phase, side } });')).toBe(true);
    expect(usesLegacyWaveControls('renderScene(<Waves name="Waves" />, o0);')).toBe(false);
    expect(usesLegacyWaveControls('// pointsWave: { phase, side }')).toBe(false);
    expect(usesLegacyWaveControls(`/*
renderScene(scene, o0, {
  pointsWave: { phase, side },
});
*/
renderScene(<Waves name="Waves" />, o0);`)).toBe(false);
  });

  it('uses the old aliases without dropping explicit named overrides or synthesizing new ones', () => {
    const stockSpeed = 'component:o0:waves:Waves:speed';
    const stockSide = 'component:o0:waves:Waves:side';
    const otherSide = 'component:o1:waves:Waves:side';
    expect(normalizeWaveControls({ speed: 0.35, side: 64, [stockSpeed]: 0.75, [otherSide]: 20 }, true))
      .toEqual({ speed: 0.75, side: 64, [stockSpeed]: 0.75, [otherSide]: 20 });
    expect(normalizeWaveControls({ speed: 0.35, side: 64, [stockSide]: 42 }, true))
      .toEqual({ speed: 0.35, side: 42, [stockSide]: 42 });
  });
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
