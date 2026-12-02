export function createCueParameters() {
  const published = new Map();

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
      if (!job.graphs.has(output)) continue;
      for (const [name, reader] of readers) {
        const value = job.paramScope.values[name];
        if (reader.value === value) continue;
        reader.value = value;
        changed = true;
      }
    }
    return changed;
  }

  function publish(job) {
    for (const output of job.graphs.keys()) {
      const readers = job.liveReaders.get(output) ?? new Map();
      const footprint = job.paramFootprints?.get(output.label);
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
      if (readers.size || snapshots.size) published.set(output, { scope: job.paramScope, readers, snapshots });
      else published.delete(output);
    }
  }

  function status(scope, name) {
    let live = false;
    let applied = false;
    for (const { scope: owner, readers, snapshots } of published.values()) {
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
    for (const { scope: owner, readers } of published.values()) {
      const reader = owner === scope && readers.get(name);
      if (!reader) continue;
      reader.value = value;
      applied = true;
    }
    return applied;
  }

  function inspect(output) {
    const readers = published.get(output)?.readers ?? [];
    return Object.fromEntries([...readers].map(([name, reader]) => [name, reader.value]));
  }

  return {
    declare, refresh, publish, status, update,
    retire: output => published.delete(output),
    shutdown: () => published.clear(),
    inspect,
  };
}
