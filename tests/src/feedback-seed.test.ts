import { describe, expect, it, vi } from 'vitest';
import { Color, Vector4 } from 'three';
import Output, { resolveTexture } from '../../src/output.js';
import { planFeedbackSeeds, requireEarlierSeedSource } from '../../site/playground-r3f/feedback-seed.js';
import { stageCandidateFrame, validateCandidateFrame } from '../../site/playground-r3f/output-frame.js';

const graph = { passes: [{}] };

describe('feedback seed planning', () => {
  it('seeds the first binding or a replaced source and keeps history on decay-only edits', () => {
    const source = { passes: [{}] };
    const feedback = {};
    const fresh = new Map([[feedback, { seedFrom: source }]]);
    const retired = new Set();
    const first = planFeedbackSeeds(new Map(), fresh, retired);
    expect(first.seeds).toEqual(new Map([[feedback, source]]));
    const decay = planFeedbackSeeds(first.bindings, fresh, retired);
    expect(decay.seeds.size).toBe(0);
    const producer = planFeedbackSeeds(first.bindings, new Map([[source, graph]]), retired);
    expect(producer.seeds).toEqual(first.seeds);
    expect(planFeedbackSeeds(first.bindings, new Map(), new Set([feedback])).bindings.size).toBe(0);
    expect(planFeedbackSeeds(first.bindings, new Map([[feedback, graph]]), retired).bindings.size).toBe(0);
  });

  it('rejects self, later, missing, and chained seed sources', () => {
    const source = { passes: [] };
    const feedback = { passes: [{}] };
    const display = {};
    const outputs = [source, feedback, display];
    expect(() => requireEarlierSeedSource(outputs, feedback, source)).not.toThrow();
    expect(() => requireEarlierSeedSource(outputs, feedback, feedback)).toThrow('earlier output');
    expect(() => requireEarlierSeedSource(outputs, feedback, display)).toThrow('earlier output');
    const binding = new Map([[feedback, { seedFrom: source }]]);
    expect(() => planFeedbackSeeds(new Map(), binding, new Set())).toThrow('Run the feedback source');
    const chained = new Map([[source, graph], ...binding, [display, { seedFrom: feedback }]]);
    expect(() => planFeedbackSeeds(new Map(), chained, new Set())).toThrow('A feedback seed source cannot itself be seeded');
  });
});

function makeRuntime() {
  function makeTarget(value) {
    return { texture: { value }, clone: () => makeTarget(undefined), dispose: vi.fn() };
  }
  const renderer = {
    backend: {}, debug: {}, autoClear: false,
    getRenderTarget: () => null, setRenderTarget() {},
    getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    getViewport: () => new Vector4(), setViewport() {}, getScissor: () => new Vector4(), setScissor() {},
    getScissorTest: () => false, setScissorTest() {}, getClearColor: () => new Color(), setClearColor() {},
    getClearAlpha: () => 0, initRenderTarget() {},
    copyTextureToTexture(source, destination) { destination.value = source.value; },
  };
  const output = (value) => Object.assign(Object.create(Output.prototype), {
    synth: { renderer }, history: { read: makeTarget(value), write: makeTarget(value) }, passes: [],
  });
  const source = output('prior source');
  const feedback = output('prior feedback');
  const display = output('prior display');
  const runtime = { renderer, o: [source, feedback, display], frameState: () => ({}) };
  const pixels = () => runtime.o.map(out => out.getTexture().value);
  const stageMedia = () => () => {};
  const feedbackDraw = vi.fn((_renderer, target) => { target.texture.value = 'decay'; });
  source.passes = [{ draw: (_renderer, target) => { target.texture.value = 'fresh source'; } }];
  feedback.passes = [{ draw: feedbackDraw }];
  display.passes = [{ draw: (_renderer, target, _frame, view) => {
    expect(feedback.getTexture().value).toBe('prior feedback');
    target.texture.value = resolveTexture(feedback, view).value;
  } }];
  return { runtime, pixels, stageMedia, source, feedback, display, feedbackDraw };
}

it('publishes the new source unchanged through feedback and its display in the same frame', () => {
  const { runtime, pixels, stageMedia, source, feedback, feedbackDraw } = makeRuntime();
  const staged = stageCandidateFrame(runtime, new Map(), stageMedia, new Map([[feedback, source]]));
  expect(pixels()).toEqual(['prior source', 'prior feedback', 'prior display']);
  expect(feedbackDraw).not.toHaveBeenCalled();
  staged.publish();
  staged.dispose();
  expect(pixels()).toEqual(['fresh source', 'fresh source', 'fresh source']);
});

it('keeps current history through validation failure and an aborted seeded publish', async () => {
  const { runtime, pixels, stageMedia, source, feedback, display } = makeRuntime();
  const broken = { passes: [{ draw: () => { throw new Error('Rejected candidate'); } }] };
  await expect(validateCandidateFrame(runtime, new Map([[feedback, broken]]), stageMedia)).rejects.toThrow('Rejected candidate');
  expect(pixels()).toEqual(['prior source', 'prior feedback', 'prior display']);
  const seeds = new Map([[feedback, source]]);
  expect(() => stageCandidateFrame(runtime, new Map([[display, broken]]), stageMedia, seeds)).toThrow('Rejected candidate');
  expect(pixels()).toEqual(['prior source', 'prior feedback', 'prior display']);
  const discarded = stageCandidateFrame(runtime, new Map(), stageMedia, seeds);
  discarded.dispose();
  expect(pixels()).toEqual(['prior source', 'prior feedback', 'prior display']);
});
