import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { uniform } from 'three/tsl';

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
  function TerrainSurface({ instance, height, paint, position, geometry = plane }) {
    const { relief, subdivisions } = useComponentParameters(controls, instance, { height, paint });
    const amount = useMemo(() => uniform(relief()), [relief]);
    const mesh = useRef();
    useFrame(() => { amount.value = relief(); });
    useLayoutEffect(() => {
      const { attributes } = mesh.current.geometry;
      if (!attributes.position || !attributes.normal || !attributes.uv) {
        throw new TypeError('Terrain geometry needs position, normal, and UV attributes');
      }
    }, []);

    return (
      <mesh ref={mesh} name={instance} position={position} rotation={[-Math.PI / 2, 0, 0]}>
        {geometry(subdivisions)}
        <DisplacedMaterial source={height} colorSource={paint} amount={amount} flatShading />
      </mesh>
    );
  }

  return function terrainSurface(instance, props) {
    if (typeof instance !== 'string' || !instance.trim()) {
      throw new TypeError('terrainSurface needs a stable instance name');
    }
    return <TerrainSurface {...props} key={instance} instance={instance} />;
  };
}
