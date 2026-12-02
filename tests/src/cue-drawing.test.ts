import { expect, it, vi } from 'vitest';
import { createSignalFactory } from '../../src/graph/index.js';
import { tslTransforms } from '../../src/tsl/transforms.js';
import { bindDrawing } from '../../site/playground-r3f/cue-drawing.js';

function setup() {
  const outputs = ['o0', 'o1'].map(id => ({ id, setGraph: vi.fn() }));
  const { generators } = createSignalFactory(tslTransforms, { textureReference: output => output.id });
  const scope = { ...generators };
  const grid = vi.fn();
  bindDrawing(scope, outputs, grid);
  return { scope, outputs, grid };
}

it('maps one-dimensional loops and rectangular dot fields to the staged grid', () => {
  const { scope, outputs, grid } = setup();
  const position = scope.gradient();
  const color = scope.cnoise(8);
  scope.draw('loop', 5, { position }).out();
  scope.draw('dots', [4, 3], { position, size: 2, color }).out(outputs[1]);
  expect(grid.mock.calls[0]).toEqual([expect.objectContaining({ style: 'loop', width: 5, height: 1 }), outputs[0]]);
  expect(grid.mock.calls[1]).toEqual([{
    style: 'dots', width: 4, height: 3, size: 2, positionSignal: position, colorSignal: color,
  }, outputs[1]]);
  for (const [style, count] of [['loop', [3, 2]], ['dots', [4]], ['dots', [0, 3]], ['loop', 1.5], ['strip', 10]]) {
    expect(() => scope.draw(style, count, { position }).out()).toThrow();
  }
  expect(() => scope.draw('loop', 5).out()).toThrow(/position/);
  expect(grid).toHaveBeenCalledTimes(2);
});

it.each([0.05, () => 0.1])('builds the existing fade and layer graph for %s', fade => {
  const { scope, outputs: [history, drawing] } = setup();
  scope.trail(drawing, { fade }).out(history);
  const expected = scope.src(history).blend(scope.solid(0, 0, 0, 1), fade).layer(scope.src(drawing)).toGraph();
  expect(history.setGraph.mock.calls[0][0]).toEqual(expected);
  expect(() => scope.trail(drawing, { fade: -1 }).out(history)).toThrow(/fade/);
  expect(() => scope.trail({}).out(history)).toThrow(/source/);
  expect(() => scope.trail(drawing).out({})).toThrow(/destination/);
  expect(history.setGraph).toHaveBeenCalledTimes(1);
});
