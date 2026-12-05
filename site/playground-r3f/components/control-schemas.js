export const terrainSurfaceControls = {
  id: 'terrain-surface',
  params: [
    { name: 'relief', label: 'Relief', group: 'Surface', unit: 'world units', value: 0.6,
      min: 0, max: 2, step: 0.01, live: true },
    { name: 'subdivisions', label: 'Subdivisions', group: 'Geometry', value: 64,
      min: 8, max: 160, step: 1, live: false },
  ],
};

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
