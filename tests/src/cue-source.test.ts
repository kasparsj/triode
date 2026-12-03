import { expect, it } from 'vitest';
import { compileCue, cueDestinations, cueParameterFootprints } from '../../site/playground-r3f/cue-source.js';

const analysis = (source) => {
  const range = [0, source.length];
  return cueParameterFootprints(source, range, cueDestinations(source, range, 'buffer'));
};
const footprints = source => analysis(source).footprints;

it('admits a hosted sketch as a source write', () => {
  const source = `await s0.initExtension("https://example.com/sketch/");
src(s0).out(o1);
render(o1);`;
  expect([...cueDestinations(source, [0, source.length], 'buffer')]).toEqual(['s0', 'o1', 'display']);
});

it('attributes independent statements to their actual outputs even in one block', () => {
  const readers = footprints(`const size = params.grid, tint = params['tint'];
renderScene(<mesh scale={size} />, o0);
solid(tint).out(o1);
solid(liveParam('grid', o2)).out(o2);
render(o0);`);
  expect([...readers.keys()]).toEqual(['o0', 'o1']);
  expect([...readers.get('o0').names]).toEqual(['grid']);
  expect([...readers.get('o1').names]).toEqual(['tint']);
});

it('separates scene and deformation footprints within one output and follows publisher aliases', () => {
  const readers = footprints(`const size = params.grid;
const height = params["height"];
const draft = deformHeight(() => height + size + params["extra"]);
const alias = draft;
alias.out(o0);
renderScene(<mesh scale={size + params.zoom} />, o0);`);
  expect([...readers.get('o0').names].sort()).toEqual(['grid', 'zoom']);
  expect([...readers.get('height:o0').names].sort()).toEqual(['extra', 'grid', 'height']);
  expect([...cueDestinations('deformHeight(() => 1).out();', [0, 27], 'buffer')]).toEqual(['o0']);
});

it('uses declared destinations without misattributing a dynamic height write to the scene', () => {
  const readers = footprints(`// @cue writes=o0,display
const waterOutput = o0;
deformHeight(() => params.speed / 4).out(waterOutput);
renderScene(<mesh scale={params.grid} />, o0);
render(o0);`);
  expect([...readers.get('o0').names]).toEqual(['grid']);
  expect([...readers.get('height:o0').names]).toEqual(['speed']);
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
  expect([...readers.get('o0').computed]).toEqual([0]);
  expect(readers.get('o0').opaque).toBe(false);
  expect(readers.get('o1').computed.size).toBe(0);
  expect([...readers.get('o1').names]).toEqual(['tint']);
  expect(footprints('const ignored = params.width; render(o0);').size).toBe(0);
});

it('attributes transparent aliases to the fields they read and respects local shadowing', () => {
  const readers = footprints(`const values = params;
const alias = (values);
solid(alias.side / 100).out(o0);

function show(values) { return values.side; }
solid(params.speed / 2 + show({ side: 5 })).out(o1);
render(o1);`);
  expect(readers.get('o0')).toEqual({ names: new Set(['side']), computed: new Set(), opaque: false });
  expect(readers.get('o1')).toEqual({ names: new Set(['speed']), computed: new Set(), opaque: false });
});

it('records each computed access at its own site without evaluating its key twice', () => {
  const source = `const values = params;
const { [key('side')]: width } = values;
solid(width).out(o0);

solid(params[key('speed')]).out(o1);`;
  const plan = analysis(source);
  const record = new Map();
  const writes = new Map();
  const keys = [];
  const compiled = compileCue(source, [0, source.length], 'buffer', plan);
  const execute = new Function('params', 'key', 'solid', 'o0', 'o1', plan.recorder, compiled);
  execute({ side: 50, speed: 1.5 }, name => { keys.push(name); return name; },
    value => ({ out: output => writes.set(output, value) }), 'o0', 'o1', (site, name) => {
      record.set(site, name);
      return name;
    });
  expect(keys).toEqual(['side', 'speed']);
  expect(writes).toEqual(new Map([['o0', 50], ['o1', 1.5]]));
  expect([...plan.footprints.get('o0').computed].map(site => record.get(site))).toEqual(['side']);
  expect([...plan.footprints.get('o1').computed].map(site => record.get(site))).toEqual(['speed']);
});

it('gives each destructured parameter its own output dependency', () => {
  const readers = footprints(`const values = params;
const { side, speed: rate = params.defaultRate, unused: ignored = 1, ...look } = values;
solid(side / 100).out(o0);

solid(rate / 2).out(o1);

solid(look.tint).out(o2);`);
  expect(readers.get('o0')).toEqual({ names: new Set(['side']), computed: new Set(), opaque: false });
  expect(readers.get('o1')).toEqual({ names: new Set(['speed', 'defaultRate']), computed: new Set(), opaque: false });
  expect(readers.get('o2')).toEqual({ names: new Set(), computed: new Set(), opaque: true });
});

it('keeps the independent speed cue separate from ordinary side destructuring', () => {
  const readers = footprints(`const { side } = params;
solid(side / 100).out(o0);

solid(params.speed / 2).out(o1);
render(o1);`);
  expect(readers.get('o0')).toEqual({ names: new Set(['side']), computed: new Set(), opaque: false });
  expect(readers.get('o1')).toEqual({ names: new Set(['speed']), computed: new Set(), opaque: false });
});
