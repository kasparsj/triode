import React from 'react';
import { Color } from 'three';

const white = new Color(0xffffff);

export const columnFieldControls = {
  id: 'column-field',
  params: [
    { name: 'count', label: 'Count', group: 'Layout', min: 100, max: 50000, step: 100, value: 50000, live: false },
    { name: 'width', label: 'Width', group: 'Layout', min: 0.01, max: 0.3, step: 0.01, value: 0.02, live: false },
    { name: 'depth', label: 'Depth', group: 'Layout', min: 0.01, max: 0.3, step: 0.01, value: 0.02, live: false },
    { name: 'heightMin', label: 'Low Field Min', group: 'Height', min: -5, max: 0, step: 0.05, value: -2, live: false },
    { name: 'heightMax', label: 'Height Max', group: 'Height', min: 1, max: 12, step: 0.1, value: 5, live: false },
    { name: 'noiseScale', label: 'Noise Scale', group: 'Height', min: 0.05, max: 2, step: 0.01, value: 1, live: false },
  ],
};

export function requireColumnFieldName(name) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new TypeError('ColumnField needs a stable name');
  }
}

export function measureColumnField(layout = 'centered', { count, width, depth }) {
  const centered = layout === 'centered';
  const fractional = layout === 'fractional';
  if (!centered && !fractional && layout !== 'spaced') {
    throw new TypeError('Expected a centered, fractional, or spaced column layout');
  }

  const columns = fractional ? Math.sqrt(count) : Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const box = fractional ? [0.02, 0.02, 0.02] : [width, 1, depth];
  const spacing = fractional ? box[0] : Math.max(width, depth) * 1.4;
  const stepX = centered ? width : spacing;
  const stepZ = centered ? depth : spacing;
  return {
    count, columns, rows, box, stepX, stepZ,
    originX: centered ? (columns - 1) / 2 : columns / 2,
    originZ: centered ? (rows - 1) / 2 : columns / 2,
    fieldWidth: columns * stepX,
    fieldDepth: rows * stepZ,
  };
}

function boxGeometry({ box }) {
  return <boxGeometry args={box} />;
}

export function createColumnField({ Instances, useComponentParameters }) {
  return function ColumnField({ name, layout, defaults, position, sample, geometry = boxGeometry, children }) {
    requireColumnFieldName(name);
    if (typeof sample !== 'function') throw new TypeError('ColumnField needs a sample callback');

    const controls = useComponentParameters(columnFieldControls, name, undefined, defaults);
    const field = measureColumnField(layout, controls);
    const { count, columns, box, stepX, stepZ, originX, originZ } = field;
    const capacity = 2 ** Math.ceil(Math.log2(count));
    const { heightMin, heightMax, noiseScale } = controls;
    const heightControls = { heightMin, heightMax, noiseScale };

    function pose(column, index, mesh) {
      const x = index % columns;
      const z = Math.floor(index / columns);
      const value = sample(x, z, heightControls);
      const height = typeof value === 'number' ? value : value?.height;
      if (!Number.isFinite(height)) throw new TypeError('ColumnField sample must return a finite height');
      column.position.set((x - originX) * stepX, height * box[1] / 2, (z - originZ) * stepZ);
      column.scale.set(1, height, 1);
      if (value.color != null) mesh.setColorAt(index, value.color);
      else if (mesh.instanceColor) mesh.setColorAt(index, white);
    }

    return <Instances name={name} position={position} count={count} capacity={capacity} pose={pose}>
      {geometry(field)}
      {children ?? <meshLambertMaterial />}
    </Instances>;
  };
}
