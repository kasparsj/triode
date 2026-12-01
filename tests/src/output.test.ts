import { describe, expect, it, vi } from 'vitest';
import Output from '../../src/output.js';

describe('output history', () => {
  const makeOutput = () => {
    const read = { texture: {} };
    const write = { texture: {} };
    const renderer = {};
    const pass = { draw: vi.fn(), dispose: vi.fn() };
    const output = Object.assign(Object.create(Output.prototype), {
      history: { read, write }, passes: [pass], synth: { renderer },
    });
    return { output, pass, read, write, renderer };
  };

  it('publishes the written target once after a pass', () => {
    const { output, pass, read, write, renderer } = makeOutput();
    const frame = { time: 2 };
    output.tick(frame);
    expect(pass.draw).toHaveBeenCalledWith(renderer, write, frame);
    expect(output.getTexture()).toBe(write.texture);
    expect(output.history.write).toBe(read);
  });

  it('keeps the last texture for a quarantined or externally targeted pass', () => {
    const { output, pass, read } = makeOutput();
    pass.enabled = false;
    output.tick({});
    expect(pass.draw).not.toHaveBeenCalled();
    pass.enabled = true;
    pass.renderTarget = {};
    output.tick({});
    expect(pass.draw).toHaveBeenCalledTimes(1);
    expect(output.getTexture()).toBe(read.texture);
  });

  it('keeps the last texture if a draw throws', () => {
    const { output, pass, read } = makeOutput();
    pass.draw.mockImplementation(() => { throw new Error('Draw failed'); });
    expect(() => output.tick({})).toThrow('Draw failed');
    expect(output.getTexture()).toBe(read.texture);
  });

  it('disposes the replaced graph exactly once', () => {
    const { output, pass } = makeOutput();
    const replacement = [{ draw: vi.fn(), dispose: vi.fn() }];
    output.installGraph({ passes: replacement });
    expect(pass.dispose).toHaveBeenCalledTimes(1);
    expect(output.passes).toBe(replacement);
    output.stop();
    expect(replacement[0].dispose).toHaveBeenCalledTimes(1);
  });
});
