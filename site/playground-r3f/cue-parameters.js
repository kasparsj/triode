import { heightParameterKey } from './cue-source.js';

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
    for (const [output, readers] of job.liveReaders) {
      if (!job.graphs.has(output) && !job.heightRules?.has(output)) continue;
      for (const [name, reader] of readers) {
        const value = job.paramScope.values[name];
        if (reader.value === value) continue;
        reader.value = value;
        changed = true;
      }
    }
    return changed;
  }

  function capture(job, output, height = false) {
    const combined = height && job.graphs.has(output);
    const readers = combined ? new Map() : job.liveReaders.get(output) ?? new Map();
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
    return { scope: job.paramScope, readers, snapshots };
  }

  function publish(job) {
    for (const output of job.graphs.keys()) {
      deformations.delete(output);
      const entry = capture(job, output);
      if (entry.readers.size || entry.snapshots.size) published.set(output, entry);
      else published.delete(output);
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

  return {
    declare, refresh, publish, status, update,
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
