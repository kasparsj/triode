import { expect, it, vi } from 'vitest';
import { createSignalFactory } from '../../src/graph/index.js';
import { tslTransforms } from '../../src/tsl/transforms.js';
import { bindDrawing, bindTrail } from '../../site/playground-r3f/cue-drawing.js';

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

it('builds the existing fade and layer graph for a constant fade', () => {
  const { scope, outputs: [history, drawing] } = setup();
  bindTrail(scope, [history, drawing], vi.fn(), vi.fn());
  const fade = 0.05;
  scope.trail(drawing, { fade }).out(history);
  const expected = scope.src(history).blend(scope.solid(0, 0, 0, 1), fade).layer(scope.src(drawing)).toGraph();
  expect(history.setGraph.mock.calls[0][0]).toEqual(expected);
  expect(() => scope.trail(drawing, { fade: -1 }).out(history)).toThrow(/fade/i);
  expect(() => scope.trail({}).out(history)).toThrow(/source/);
  expect(() => scope.trail(drawing).out({})).toThrow(/destination/);
  expect(() => scope.trail(history).out()).toThrow(/different/);
  expect(history.setGraph).toHaveBeenCalledTimes(1);
});

it('validates staged fade samples and keeps the last valid fade during playback', () => {
  const { scope, outputs: [history, drawing] } = setup();
  const attachSampler = vi.fn();
  const report = vi.fn();
  bindTrail(scope, [history, drawing], attachSampler, report);
  scope.trail(drawing, {
    fade: ({ time }: { time: number }) => {
      if (time === 3) throw new Error('Bad fade');
      return time / 2;
    },
  }).out(history);
  const [output, sample] = attachSampler.mock.calls[0];
  const blend = history.setGraph.mock.calls[0][0].operations.find(step => step.name === 'blend');
  const read = blend.inputs.find(input => input.name === 'amount').value.evaluate;
  expect(output).toBe(history);
  expect(() => sample({ time: 3 }, false)).toThrow('Bad fade');
  sample({ time: 1 }, false);
  expect(read()).toBe(0.5);
  sample({ time: 4 }, true);
  sample({ time: 3 }, true);
  expect(report).toHaveBeenCalledTimes(1);
  expect(read()).toBe(0.5);
  sample({ time: 0.5 }, true);
  expect(read()).toBe(0.25);
});
