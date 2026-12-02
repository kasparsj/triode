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
      const readers = job.liveReaders.get(output);
      if (readers) published.set(output, { scope: job.paramScope, readers });
      else published.delete(output);
    }
  }

  function has(scope, name) {
    for (const { scope: owner, readers } of published.values()) {
      if (owner === scope && readers.has(name)) return true;
    }
    return false;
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
    declare, refresh, publish, has, update,
    retire: output => published.delete(output),
    shutdown: () => published.clear(),
    inspect,
  };
}
