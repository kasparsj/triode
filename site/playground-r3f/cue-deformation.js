export const defaultWaterHeight = (i, t) => 0.35 * Math.sin(i / 5 + (t + i) / 7);

export function createHeightSurface(position, report, onRecover) {
  let elapsed = 0;
  let rule = defaultWaterHeight;
  let fallback;
  let recovering = false;
  let heights = new Float32Array(position.count);
  let scratch = new Float32Array(position.count);

  function sample(callback, target) {
    for (let i = 0; i < target.length; i++) {
      const height = callback(i, elapsed);
      if (!Number.isFinite(height) || !Number.isFinite(Math.fround(height))) {
        throw new TypeError('Expected a finite height at vertex ' + i);
      }
      target[i] = height;
    }
  }

  function write(values) {
    for (let i = 0; i < values.length; i++) position.setY(i, values[i]);
    position.needsUpdate = true;
  }

  function prepare(next) {
    const values = new Float32Array(position.count);
    sample(next, values);
    let phase = elapsed;
    return {
      stage() {
        write(values);
        return () => write(heights);
      },
      check() {
        if (phase === elapsed) return;
        sample(next, values);
        phase = elapsed;
      },
      publish() {
        if (next !== rule) fallback = rule;
        rule = next;
        recovering = false;
        heights = values;
        write(heights);
      },
    };
  }

  function advance(delta) {
    elapsed += delta;
    try {
      sample(rule, scratch);
    } catch (error) {
      if (recovering) return;
      recovering = true;
      if (!fallback) {
        report(error);
        return;
      }
      // Try the previous publication at the same phase before touching live positions.
      rule = fallback;
      fallback = undefined;
      onRecover?.(rule);
      try {
        sample(rule, scratch);
      } catch (previousError) {
        report(new AggregateError([error, previousError],
          String(error) + '. Previous height rule also failed with ' + String(previousError)));
        return;
      }
      report(error);
    }
    recovering = false;
    [heights, scratch] = [scratch, heights];
    write(heights);
  }

  return { prepare, advance, get elapsed() { return elapsed; } };
}
