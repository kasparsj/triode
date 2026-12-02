import { expect, it } from 'vitest';
import { compileCue } from '../../site/playground-r3f/cue-source.js';

type TextureRead = [() => object, string[]?, boolean?];

function registrations(source: string, tsl?: object) {
  const found: { reads: TextureRead[]; literals: object[] }[] = [];
  new Function('setFunction', 'TSL', compileCue(source, [0, source.length], 'buffer'))(
    (_definition: object, reads: TextureRead[] = [], literals: object[] = []) => { found.push({ reads, literals }); },
    tsl,
  );
  return found;
}

it('emits just the statically referenced members of a literal collection or const alias', () => {
  const [{ reads }] = registrations(`const array = [{ id: 'left' }, { id: 'unused' }, { id: 'right' }];
const maps = { height: { id: 'height' }, color: { id: 'color' } };
const alias = array;
setFunction({ node: st => blend(alias[0], maps.height, alias[2], st) });`);

  expect(reads.map(([read, path]) => Object.getOwnPropertyDescriptor(read(), path![0])?.value.id))
    .toEqual(['left', 'height', 'right']);
});

it('leaves computed members and unknown containers opaque during registration', () => {
  const [{ reads }] = registrations(`const maps = { height: 1 };
const unknown = new Proxy({}, { getOwnPropertyDescriptor() { throw new Error('probed'); } });
setFunction({ node: st => blend(maps[choose()], unknown.height, st) });`);

  expect(reads.map(read => read.length)).toEqual([1]);
});

it('marks actual nested literal objects and leaves foreign replacements unmarked', () => {
  const [{ reads, literals }] = registrations(`'use strict';
const images = { maps: [{ id: 'height' }, { id: 'unused' }] };
const replaced = { maps: [{ id: 'replaced' }] };
replaced.maps = new Proxy({}, { getOwnPropertyDescriptor() { throw new Error('probed'); } });
setFunction({ node: st => blend(images.maps[0], replaced.maps[0], st) });`);

  expect(reads.map(([_read, path]) => path)).toEqual([['maps', '0'], ['maps', '0']]);
  const [inner, foreign] = reads.map(([read, path]) => Object.getOwnPropertyDescriptor(read(), path![0])?.value);
  expect(literals).toContain(inner);
  expect(literals).not.toContain(foreign);
});

it('marks a captured runtime TSL node for inspection and preserves its direct texture dependency', () => {
  const image = { id: 'height' };
  const node = { id: 'sample node' };
  const [{ reads }] = registrations(`const image = TSL.image;
const color = TSL.texture(image);
setFunction({ node: st => color.sample(st) });`, { image, texture: () => node });

  expect(reads.map(([read, key, inspectNode]) => [read(), key, inspectNode]))
    .toEqual([[node, undefined, true], [image, undefined, true]]);
});

it('stops a grouped TSL capture at the verified node instead of one of its methods', () => {
  const node = { id: 'sample node' };
  const [{ reads, literals }] = registrations(`const node = TSL.texture();
const maps = { entries: [{ node }] };
setFunction({ node: st => maps.entries[0].node.sample(st) });`, { texture: () => node });

  expect(reads.map(([_read, path, inspect]) => [path, inspect]))
    .toEqual([[['entries', '0', 'node'], true]]);
  expect(literals).toContain(node);
});
