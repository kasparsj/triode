import React from 'react';
import { Color } from 'three';
import { columnFieldControls } from './control-schemas.js';

const white = new Color(0xffffff);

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
