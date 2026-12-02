import { expect, it } from 'vitest';
import { Group } from 'three';
import { applyMotion } from '../../site/playground-r3f/cue-motion.js';

it('integrates live rates and samples wobble and pulse at absolute time', () => {
  const group = new Group();
  const phase = { x: 0, y: 0 };
  let speed = 2;
  const props = { spinX: 1, spinY: () => speed, rotationX: Math.sin, scale: (t: number) => t + 1 };
  applyMotion(group, phase, props, 1, 0.25);
  speed = 0;
  applyMotion(group, phase, props, 2, 0.5);
  expect(phase).toEqual({ x: 0.75, y: 0.5 });
  expect(group.rotation.x).toBeCloseTo(0.75 + Math.sin(2));
  expect(group.rotation.y).toBe(0.5);
  expect(group.scale.toArray()).toEqual([3, 3, 3]);
  expect(() => applyMotion(group, phase, { spinX: 10, scale: () => NaN }, 3, 1)).toThrow(/finite/);
  expect(phase).toEqual({ x: 0.75, y: 0.5 });
});
