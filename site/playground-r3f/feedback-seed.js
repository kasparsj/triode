export function requireEarlierSeedSource(outputs, target, source) {
  const index = outputs.indexOf(source);
  if (index < 0 || index >= outputs.indexOf(target)) {
    throw new TypeError('Feedback must seed from an earlier output');
  }
}

export function planFeedbackSeeds(active, graphs, retiring) {
  const bindings = new Map(active);
  for (const output of retiring) bindings.delete(output);
  for (const [output, { seedFrom }] of graphs) {
    if (seedFrom) bindings.set(output, seedFrom);
    else bindings.delete(output);
  }

  const seeds = new Map();
  for (const [output, source] of bindings) {
    if (bindings.has(source)) throw new TypeError('A feedback seed source cannot itself be seeded');
    if (active.get(output) === source && !graphs.has(source)) continue;
    const passes = graphs.get(source)?.passes ?? source.passes;
    if (retiring.has(source) || !passes.some(pass => pass.enabled !== false && !pass.renderTarget)) {
      throw new Error('Run the feedback source before or with the feedback cue');
    }
    seeds.set(output, source);
  }
  return { bindings, seeds };
}
