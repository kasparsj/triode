import { heightParameterKey } from './cue-source.js';

const componentPrefix = 'component:';
const componentOutputPrefix = output => componentPrefix + output.label + ':';
export const componentIdentity = (output, schema, instance) =>
  componentOutputPrefix(output) + schema.id + ':' + encodeURIComponent(instance);

export function readComponentOverrides(overrides) {
  return new Map(Object.entries(overrides ?? {}).filter(([name]) => name.startsWith(componentPrefix)));
}

function componentValue(param, value) {
  if (!Number.isFinite(value) || value < param.min || value > param.max) return param.value;
  const steps = (value - param.min) / param.step;
  return Math.abs(steps - Math.round(steps)) < 1e-8 ? value : param.value;
}

export function componentParameterDefaults(output, schema, instance, defaults) {
  const identity = componentIdentity(output, schema, instance);
  return schema.params.map(({ name: control, ...metadata }) => {
    const name = identity + ':' + control;
    const descriptor = { ...metadata, name, control, identity, instance, output: output.label };
    const authoredValue = defaults?.[control];
    descriptor.value = componentValue(descriptor, authoredValue);
    if (authoredValue !== undefined) descriptor.authoredDefault = true;
    return descriptor;
  });
}

function componentFields(output, schema, instance, params, overrides, defaults) {
  const identity = componentIdentity(output, schema, instance);
  const fields = componentParameterDefaults(output, schema, instance, defaults).map((descriptor) => {
    const { name } = descriptor;
    const field = { descriptor, value: componentValue(descriptor, params?.[name] ?? overrides?.get(name)) };
    if (descriptor.live) field.read = () => field.value;
    return field;
  });
  return { identity, fields };
}

function componentValues(fields) {
  return Object.fromEntries(fields.map(field => [field.descriptor.control, field.read ?? field.value]));
}

export function readComponentParameters(output, schema, instance, params, overrides, defaults) {
  const { fields } = componentFields(output, schema, instance, params, overrides, defaults);
  return componentValues(fields);
}

export function prepareComponentParameters(components, output, schema, instance, params, overrides, defaults) {
  const { identity, fields } = componentFields(output, schema, instance, params, overrides, defaults);
  return {
    values: componentValues(fields),
    register(state) {
      if (components.has(identity)) throw new Error('Duplicate component instance "' + instance + '" on ' + output.label);
      const entry = { fields, state };
      components.set(identity, entry);
      return () => { if (components.get(identity) === entry) components.delete(identity); };
    },
  };
}

export function initializeComponentStates(candidate, previous) {
  const prior = candidate.paramScope && candidate.paramScope === previous?.paramScope ? previous.components : undefined;
  for (const [identity, { state }] of candidate.components) {
    state?.initialize(prior?.get(identity)?.state);
  }
}

export function createCueParameters() {
  const published = new Map();
  const deformations = new Map();

  function declare(job, output, name, params) {
    if (!Object.hasOwn(params ?? {}, name) || !Number.isFinite(params[name])) {
      throw new TypeError('Expected a declared scalar parameter: ' + name);
    }
    if (!job.liveReaders.has(output)) job.liveReaders.set(output, new Map());
    const readers = job.liveReaders.get(output);
    if (!readers.has(name)) {
      const reader = { value: params[name] };
      reader.read = () => reader.value;
      readers.set(name, reader);
    }
    return readers.get(name).read;
  }

  function refresh(job) {
    if (!job.paramScope) return false;
    let changed = false;
    const refreshReader = (name, reader) => {
      const value = job.paramScope.values[name];
      if (!Number.isFinite(value) || reader.value === value) return;
      reader.value = value;
      changed = true;
    };
    for (const [output, readers] of job.liveReaders) {
      if (!job.graphs.has(output) && !job.heightRules?.has(output)) continue;
      for (const [name, reader] of readers) refreshReader(name, reader);
    }
    for (const { components } of job.graphs.values()) {
      for (const { fields } of components?.values() ?? []) {
        for (const field of fields) {
          if (field.read) refreshReader(field.descriptor.name, field);
        }
      }
    }
    return changed;
  }

  function capture(job, output, height = false) {
    const combined = height && job.graphs.has(output);
    const readers = new Map(combined ? [] : job.liveReaders.get(output));
    const sceneFootprint = job.paramFootprints?.get(output.label);
    // Standalone rules also accept indirect writes that the source analysis cannot classify.
    const footprint = height ? job.paramFootprints?.get(heightParameterKey(output.label)) ??
      (combined ? undefined : sceneFootprint) : sceneFootprint;
    const names = new Set(footprint?.names);
    let opaque = footprint?.opaque;
    for (const site of footprint?.computed ?? []) {
      const keys = job.computedParamReads.get(site);
      if (keys === null) opaque = true;
      else for (const name of keys ?? []) names.add(name);
    }
    if (opaque) for (const name of job.paramReads) names.add(name);
    const snapshots = new Map();
    for (const name of names) if (Object.hasOwn(job.params, name)) snapshots.set(name, job.params[name]);
    const controls = [];
    if (!height) {
      for (const { fields } of job.graphs.get(output)?.components?.values() ?? []) {
        for (const field of fields) {
          const { name } = field.descriptor;
          if (field.read) readers.set(name, field);
          else snapshots.set(name, field.value);
          controls.push({ ...field.descriptor, selectedValue: field.value });
        }
      }
    }
    return { scope: job.paramScope, readers, snapshots, controls };
  }

  function publish(job) {
    for (const output of job.graphs.keys()) {
      deformations.delete(output);
      const entry = capture(job, output);
      if (entry.readers.size || entry.snapshots.size) published.set(output, entry);
      else published.delete(output);
      const overrides = job.paramScope?.componentOverrides;
      for (const { name } of entry.controls) overrides?.delete(name);
    }
    for (const [output, rule] of job.heightRules ?? []) {
      const previous = deformations.get(output);
      const current = capture(job, output, true);
      // The surface keeps its prior rule only when the callback changes.
      const fallback = previous?.rule === rule ? previous.fallback : previous?.current;
      deformations.set(output, { rule, current, fallback });
    }
  }

  function recoverDeformation(output, rule) {
    const entry = deformations.get(output);
    if (!entry) return;
    if (entry.fallback) {
      deformations.set(output, { rule, current: entry.fallback });
    } else {
      deformations.delete(output);
    }
  }

  function* owners(includeFallback = false) {
    yield* published.values();
    for (const { current, fallback } of deformations.values()) {
      yield current;
      if (includeFallback && fallback) yield fallback;
    }
  }

  function status(scope, name) {
    let live = false;
    let applied = false;
    for (const { scope: owner, readers, snapshots } of owners()) {
      if (owner !== scope) continue;
      live ||= readers.has(name);
      if (snapshots.has(name)) {
        if (snapshots.get(name) !== scope.values[name]) return 'pending';
        applied = true;
      }
    }
    return live ? 'live' : applied ? 'applied' : undefined;
  }

  function update(scope, name, value) {
    let applied = false;
    for (const { scope: owner, readers } of owners(true)) {
      const reader = owner === scope && readers.get(name);
      if (!reader) continue;
      reader.value = value;
      applied = true;
    }
    return applied;
  }

  function inspect(output) {
    const sceneReaders = published.get(output)?.readers ?? [];
    const waveReaders = deformations.get(output)?.current.readers ?? [];
    return Object.fromEntries([...sceneReaders, ...waveReaders].map(([name, reader]) => [name, reader.value]));
  }

  function componentControls(scope) {
    return [...published.values()].flatMap(entry => entry.scope === scope ? entry.controls : []);
  }

  return {
    declare, refresh, publish, status, update, componentControls,
    recoverDeformation,
    retire(output) {
      published.delete(output);
      deformations.delete(output);
    },
    shutdown() {
      published.clear();
      deformations.clear();
    },
    inspect,
  };
}
