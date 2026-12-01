export function createCueAdmission() {
  const owners = new Map();

  function admit(footprint) {
    const destinations = new Set(footprint);
    const controller = new AbortController();
    for (const destination of destinations) {
      owners.get(destination)?.abort(new Error('Cue was superseded'));
      owners.set(destination, controller);
    }

    const { signal } = controller;
    return {
      signal,
      cancel() {
        controller.abort(new Error('Cue was superseded'));
        for (const destination of destinations) {
          if (owners.get(destination) === controller) owners.delete(destination);
        }
      },
      claim(destination) {
        signal.throwIfAborted();
        if (!destinations.has(destination)) throw new Error(`Undeclared write to ${destination}`);
      },
    };
  }

  function shutdown() {
    for (const controller of owners.values()) controller.abort(new Error('Scene host is shut down'));
    owners.clear();
  }

  return { admit, shutdown };
}
