import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { bindNumericUniform } from '../numeric-uniform.js';

const controls = {
  id: 'terrain-surface',
  params: [
    { name: 'relief', label: 'Relief', group: 'Surface', unit: 'world units', value: 0.6,
      min: 0, max: 2, step: 0.01, live: true },
    { name: 'subdivisions', label: 'Subdivisions', group: 'Geometry', value: 64,
      min: 8, max: 160, step: 1, live: false },
  ],
};

function plane(subdivisions) {
  return <planeGeometry args={[2, 2, subdivisions, subdivisions]} />;
}

export function createTerrainSurface({ useComponentParameters, useFrame, DisplacedMaterial }) {
  return function TerrainSurface({
    name: instance, height, paint, position, geometry = plane,
    amount, segments, wireframe = false, castShadow, receiveShadow,
  }) {
    if (typeof instance !== 'string' || !instance.trim()) {
      throw new TypeError('TerrainSurface needs a stable name');
    }
    const usesRelief = amount === undefined;
    const usesSubdivisions = segments === undefined;
    const schema = useMemo(() => ({
      id: controls.id,
      params: controls.params.filter(({ name }) => name === 'relief' ? usesRelief : usesSubdivisions),
    }), [usesRelief, usesSubdivisions]);
    const { relief, subdivisions } = useComponentParameters(schema, instance, { height, paint });
    const displacement = useMemo(() => relief && bindNumericUniform(relief), [relief]);
    const mesh = useRef();
    useFrame(() => { displacement?.update(); });
    useLayoutEffect(() => {
      const { attributes } = mesh.current.geometry;
      if (!attributes.position || !attributes.normal || !attributes.uv) {
        throw new TypeError('Terrain geometry needs position, normal, and UV attributes');
      }
    }, []);

    return (
      <mesh ref={mesh} name={instance} position={position} rotation={[-Math.PI / 2, 0, 0]}
        castShadow={castShadow} receiveShadow={receiveShadow}>
        {geometry(segments ?? subdivisions)}
        <DisplacedMaterial source={height} colorSource={paint} amount={displacement?.node ?? amount}
          wireframe={wireframe} flatShading={!wireframe} />
      </mesh>
    );
  };
}
