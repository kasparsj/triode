import { expect, it } from 'vitest';
import { cueDestinations, cueParameterFootprints } from '../../site/playground-r3f/cue-source.js';

const footprints = (source) => {
  const range = [0, source.length];
  return cueParameterFootprints(source, range, cueDestinations(source, range, 'buffer'));
};

it('attributes independent statements to their actual outputs even in one block', () => {
  const readers = footprints(`const size = params.grid;
const tint = params['tint'];
renderScene(<mesh scale={size} />, o0);
solid(tint).out(o1);
solid(liveParam('grid', o2)).out(o2);
render(o0);`);
  expect([...readers.keys()]).toEqual(['o0', 'o1']);
  expect([...readers.get('o0').names]).toEqual(['grid']);
  expect([...readers.get('o1').names]).toEqual(['tint']);
});

it('follows deferred JSX and shared declarations across cue boundaries', () => {
  const readers = footprints(`const span = params.span;

function Box() { return <mesh scale={span} position={[params.center, 0, 0]} />; }
renderScene(<Box />, o0);

solid(span).out(o1);

solid(0).out(o2);`);
  expect([...readers.get('o0').names].sort()).toEqual(['center', 'span']);
  expect([...readers.get('o1').names]).toEqual(['span']);
  expect(readers.has('o2')).toBe(false);
});

it('keeps an indirect read in its consuming cue and leaves display-only runs unowned', () => {
  const readers = footprints(`const key = 'width';
const values = params;
renderScene(<mesh scale={values[key]} />, o0);

solid(params.tint).out(o1);`);
  expect(readers.get('o0').dynamic).toBe(true);
  expect(readers.get('o1').dynamic).toBe(false);
  expect([...readers.get('o1').names]).toEqual(['tint']);
  expect(footprints('const ignored = params.width; render(o0);').size).toBe(0);
});
