import { BoxGeometry, Mesh, Scene } from 'three';
import { expect, it, vi } from 'vitest';
import { createSuzanneAsset } from '../../site/playground-r3f/suzanne-asset.js';

const settle = () => Promise.resolve().then(() => Promise.resolve());

it('shares a pending Suzanne load and retires only after the actual final published owner', async () => {
  const geometry = new BoxGeometry();
  const dispose = vi.spyOn(geometry, 'dispose');
  let finish;
  const load = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const asset = createSuzanneAsset(load);
  const a = {};
  const b = {};
  const pending = asset.acquire(a);
  expect(asset.acquire(b)).toBe(pending);
  asset.release(a);
  await Promise.resolve();
  expect(load).toHaveBeenCalledTimes(1);
  finish(geometry);
  expect(await pending).toBe(geometry);
  const scene = new Scene();
  const mesh = new Mesh(geometry);
  scene.add(mesh);
  const firstOutput = {};
  const secondOutput = {};
  expect(asset.stage(b, scene)).toBe(true);
  asset.publish(b, new Map([[firstOutput, { usesSuzanne: true }], [secondOutput, { usesSuzanne: true }]]));
  asset.release(firstOutput);
  await settle();
  expect(dispose).not.toHaveBeenCalled();
  asset.release(secondOutput);
  await settle();
  expect(dispose).toHaveBeenCalledTimes(1);
  asset.shutdown();
  expect(dispose).toHaveBeenCalledTimes(1);
  mesh.material.dispose();
});

it('disposes an abandoned load after it resolves and permits retry after a failed request', async () => {
  const geometry = new BoxGeometry();
  const dispose = vi.spyOn(geometry, 'dispose');
  let finish;
  const load = vi.fn().mockRejectedValueOnce(new Error('Unavailable'))
    .mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const asset = createSuzanneAsset(load);
  await expect(asset.acquire({})).rejects.toThrow('Unavailable');
  const abandoned = {};
  const pending = asset.acquire(abandoned);
  await Promise.resolve();
  asset.release(abandoned);
  finish(geometry);
  await pending;
  await settle();
  expect(load).toHaveBeenCalledTimes(2);
  expect(dispose).toHaveBeenCalledTimes(1);
});

it('keeps already-loaded geometry through synchronous supersession before mount', async () => {
  const geometry = new BoxGeometry();
  const dispose = vi.spyOn(geometry, 'dispose');
  const load = vi.fn().mockResolvedValue(geometry);
  const asset = createSuzanneAsset(load);
  const stale = {};
  const replacement = {};
  expect(await asset.acquire(stale)).toBe(geometry);
  asset.release(stale);
  expect(await Promise.resolve().then(() => asset.acquire(replacement))).toBe(geometry);
  expect(load).toHaveBeenCalledTimes(1);
  expect(dispose).not.toHaveBeenCalled();
  asset.shutdown();
  expect(dispose).toHaveBeenCalledTimes(1);
});
