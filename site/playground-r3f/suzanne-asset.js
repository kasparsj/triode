import { BufferGeometryLoader } from 'three';

import { suzanneAssetUrl } from './source-dependencies.js';

async function loadSuzanne() {
  const geometry = await new BufferGeometryLoader().loadAsync(suzanneAssetUrl);
  geometry.computeVertexNormals();
  return geometry.scale(0.5, 0.5, 0.5);
}

export function createSuzanneAsset(load = loadSuzanne) {
  let asset;

  function disposeUnused(entry) {
    if (entry !== asset || entry.owners.size || !entry.geometry) return;
    asset = undefined;
    entry.geometry.dispose();
  }

  function scheduleDisposal(entry) {
    if (entry.owners.size || !entry.geometry || entry.retiring) return;
    entry.retiring = true;
    // Admission cancels a trial synchronously before evaluating its replacement.
    queueMicrotask(() => queueMicrotask(() => {
      entry.retiring = false;
      disposeUnused(entry);
    }));
  }

  function acquire(owner) {
    if (!asset) {
      const entry = asset = { owners: new Set() };
      entry.ready = Promise.resolve().then(load).then(geometry => {
        entry.geometry = geometry;
        scheduleDisposal(entry);
        return geometry;
      }, error => {
        asset = undefined;
        throw error;
      });
    }
    asset.owners.add(owner);
    return asset.ready;
  }

  function stage(owner, scene) {
    if (!asset?.geometry) return false;
    let used = false;
    scene.traverse(object => { if (object.geometry === asset.geometry) used = true; });
    if (used) asset.owners.add(owner);
    return used;
  }

  function publish(owner, graphs) {
    if (!asset) return;
    for (const [output, graph] of graphs) {
      if (graph.usesSuzanne) asset.owners.add(output);
      else asset.owners.delete(output);
    }
    release(owner);
  }

  function release(owner) {
    if (!asset) return;
    asset.owners.delete(owner);
    scheduleDisposal(asset);
  }

  function shutdown() {
    if (!asset) return;
    asset.owners.clear();
    disposeUnused(asset);
  }

  return { acquire, stage, publish, release, shutdown };
}
