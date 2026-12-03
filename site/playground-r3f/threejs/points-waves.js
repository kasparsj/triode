export const pointsWaves = {
  id: "points-waves-jsx",
  label: "Points Waves",
  reference: "webgl_points_waves.html",
  params: [
    { name: "speed", label: "Wave speed", min: 0, max: 2, step: 0.05, value: 1 },
    { name: "cameraHeight", label: "View height", min: 0, max: 16, step: 0.1, value: 0 },
    { name: "side", label: "Grid side", min: 10, max: 100, step: 1, value: 50 },
  ],
  code: `
// Three.js r157 · webgl_points_waves
const side = Math.floor(params.side);
const index = TSL.float(TSL.instanceIndex);
const column = index.div(side).floor();
const row = index.mod(side);
const phase = TSL.uniform(0);
const wave = column.add(phase).mul(0.3).sin().add(row.add(phase).mul(0.5).sin());
const position = TSL.vec3(column.sub(side / 2), wave.mul(0.5), row.sub(side / 2));
// r157's point diameter is scale * 300 / depth in source units. One unit here is 100 upstream.
const diameter = wave.add(2).mul(60).div(TSL.positionView.z.negate().max(0.01));
const disc = TSL.step(TSL.uv().sub(0.5).length(), 0.475);
const speed = liveParam("speed", o0);
function WaveGrid() {
  useFrame((_, dt) => { phase.value += dt * 6 * speed(); });
  return (
    <sprite count={side * side} frustumCulled={false}>
      <pointsNodeMaterial color={0xffffff} positionNode={position} sizeNode={diameter}
        sizeAttenuation={false} opacityNode={disc} alphaTest={0.5}
        transparent={false} alphaToCoverage={false} />
    </sprite>
  );
}
renderScene(<>
  <WaveGrid />
  <PointerFollow height={liveParam("cameraHeight", o0)} />
</>, o0, {
  cameraPosition: [0, 0, 10], fov: 75, near: 0.01, far: 100, clearAlpha: 1,
  pointsWave: { phase, side },
});

render(o0);
`,
};
