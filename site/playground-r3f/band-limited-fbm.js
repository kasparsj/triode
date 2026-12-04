// SPDX-License-Identifier: AGPL-3.0-only
export const bandLimitedFbm = {
  id: 'band-limited-fbm',
  label: 'Band-limited fBm',
  gallery: {
    order: 4.25,
    technique: 'Textures',
    description: 'Compare regular fBm on the left with band-limited fBm on the right. Watch the fine grain as the two boxes turn and shrink.',
    source: 'site/playground-r3f/band-limited-fbm.js',
  },
  params: [{ name: 'scale', label: 'Noise scale', min: 2, max: 20, step: 1, value: 8 }],
  code: `// Inspired by https://github.com/kasparsj/hy/blob/a9f40c7af4563f07f337dada044c599a543d7c89/src/shaders/fbm/blfbm.frag
{
  const frequencies = [1, 2, 4, 8, 16, 32];
  const filterOctaves = TSL.Fn(([uv, scale, ...octaves]) => {
    // Measure interpolated mesh UVs in the fragment shader before weighting the octaves.
    const footprint = TSL.fwidth(uv.mul(scale)).length().toVar();
    const value = TSL.float(0).toVar();
    for (const [i, frequency] of frequencies.entries()) {
      const weight = TSL.smoothstep(0.35, 0.9, footprint.mul(frequency)).oneMinus();
      value.addAssign(octaves[i].mul(weight).mul(0.5 / frequency));
    }
    return TSL.vec4(TSL.vec3(value), 1);
  });

  setFunction({
    name: "filterFbmOctaves",
    type: "src",
    inputs: [
      { name: "scale", type: "float", default: 10 },
      ...frequencies.map((_, i) => ({ name: "octave" + i, type: "float", default: 0 })),
    ],
    node: (uv, scale, ...octaves) => filterOctaves(uv, scale, ...octaves.slice(0, frequencies.length)),
  });

  // Use the same simplex noise, octave frequencies and amplitudes as fbm(scale, 0, 6).
  function bandLimitedFbm(scale) {
    return filterFbmOctaves(scale, ...frequencies.map(frequency => snoise(scale * frequency)));
  }

  const scale = params.scale;
  const materials = [fbm(scale, 0, frequencies.length), bandLimitedFbm(scale)]
    .map(signal => signal.map(-1, 1, 0.12, 0.88));

  function Comparison() {
    const pair = React.useRef();
    useFrame(({ camera, clock }) => {
      const t = clock.elapsedTime;
      // Keep both silhouettes inside the frame in portrait as well as landscape.
      const size = Math.min(camera.right / 1.25, camera.top) * (0.50 + 0.32 * Math.cos(t * 0.65));
      pair.current.children.forEach((box, i) => {
        box.position.x = camera.right * (i === 0 ? -0.5 : 0.5);
        box.rotation.set(0.24, 0.45 + 0.40 * Math.sin(t * 1.4), 0);
        box.scale.setScalar(size);
      });
    });
    return <group ref={pair}>
      {materials.map((signal, i) => <mesh key={i} name={i === 0 ? "Regular fBm" : "Band-limited fBm"}>
        <boxGeometry />
        <TriodeMaterial signal={signal} />
      </mesh>)}
    </group>;
  }

  renderScene(<>
    <color attach="background" args={[0.045, 0.061, 0.079]} />
    <Comparison />
  </>, o0, { orthographic: true, cameraPosition: [0, 0, 4] });
  render(o0);
}`,
};
