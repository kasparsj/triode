import { BufferAttribute } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createHeightSurface, defaultWaterHeight } from '../../site/playground-r3f/cue-deformation.js';

function setup() {
  const position = new BufferAttribute(new Float32Array(24), 3);
  const report = vi.fn();
  const surface = createHeightSurface(position, report);
  const heights = () => Array.from({ length: position.count }, (_, i) => position.getY(i));
  surface.advance(2);
  return { surface, heights, report };
}

describe('cue height surface', () => {
  it('can stage and restore a complete edit before publishing it at the current phase', () => {
    const { surface, heights } = setup();
    const before = heights();
    const edit = surface.prepare((i, t) => i + t);
    const restore = edit.stage();
    expect(heights()).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    restore();
    expect(heights()).toEqual(before);

    surface.advance(1);
    edit.check();
    edit.publish();
    expect(surface.elapsed).toBe(3);
    expect(heights()).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it.each([NaN, Infinity, Number.MAX_VALUE])('rejects invalid Float32 height %s anywhere in the buffer', bad => {
    const { surface, heights } = setup();
    const before = heights();
    expect(() => surface.prepare(i => i === 7 ? bad : i)).toThrow('vertex 7');
    expect(heights()).toEqual(before);
  });

  it('keeps animating the prior rule when a published edit later throws', () => {
    const { surface, heights, report } = setup();
    surface.prepare((i, t) => 2 * t + i).publish();
    surface.prepare((i, t) => {
      if (t > 2 && i === 7) throw Error('late wave failure');
      return 10;
    }).publish();
    expect(heights()).toEqual(Array(8).fill(10));
    surface.advance(1);
    expect(heights()).toEqual([6, 7, 8, 9, 10, 11, 12, 13]);
    surface.advance(1);
    expect(heights()[0]).toBe(8);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('keeps the last complete heights if both rules fail and permits a fresh edit', () => {
    const { surface, heights, report } = setup();
    surface.prepare((i, t) => t > 3 ? NaN : defaultWaterHeight(i, t)).publish();
    surface.prepare((i, t) => t > 3 ? Infinity : i + 1).publish();
    const before = heights();
    surface.advance(2);
    surface.advance(1);
    expect(heights()).toEqual(before);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][0].errors).toHaveLength(2);
    surface.prepare((i, t) => i + t).publish();
    expect(heights()[0]).toBe(5);
  });

  it('resumes the previous rule when it becomes valid again', () => {
    const { surface, heights, report } = setup();
    surface.prepare((i, t) => t === 3 ? NaN : i + t).publish();
    surface.prepare((i, t) => t >= 3 ? Infinity : 42).publish();
    surface.advance(1);
    expect(heights()).toEqual(Array(8).fill(42));
    surface.advance(1);
    expect(heights()).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
    expect(report).toHaveBeenCalledTimes(1);
  });
});
