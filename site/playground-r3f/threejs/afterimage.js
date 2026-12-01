export const afterimage = {
  id: "afterimage-jsx",
  label: "Afterimage",
  reference: "webgl_postprocessing_afterimage.html",
  params: [
    { name: "enabled", label: "Enable trails", min: 0, max: 1, step: 1, value: 1 },
    { name: "damping", label: "Damping", min: 0, max: 1, step: 0.001, value: 0.96 },
  ],
  code: `
// Three.js r157 · webgl_postprocessing_afterimage and AfterimageShader
const cube = React.createRef();
let hasHistory = false;
function Spin() {
  useFrame(({ scene }, dt) => {
    // On the first published frame, seed the trail from this cube alone.
    if (!hasHistory) hasHistory = o0.passes.some(pass => pass.scene === scene);
    cube.current.rotation.x += 0.005 * dt * 60;
    cube.current.rotation.y += 0.01 * dt * 60;
  });
  return null;
}
renderScene(
  <>
    <mesh ref={cube}>
      <boxGeometry args={[1.5, 1.5, 1.5, 2, 2, 2]} />
      <nodeMaterial fragmentNode={TSL.vec4(TSL.normalView.mul(0.5).add(0.5), 1)} />
    </mesh>
    <Spin />
  </>,
  o0,
  { cameraPosition: [0, 0, 4], fov: 70, clearAlpha: 1 },
);
setFunction({
  name: "afterimageDecay",
  type: "combine",
  inputs: [{ name: "damping", type: "float", default: 0.96 }],
  node: (current, history, damping) => {
    const retained = TSL.max(TSL.sign(history.sub(0.1)), 0);
    return TSL.max(current, history.mul(damping, retained));
  },
});
setFunction({
  name: "afterimageDisplay",
  type: "color",
  inputs: [],
  node: (linear) => TSL.vec4(TSL.sRGBTransferOETF(linear.rgb), linear.a),
});
// Keep feedback linear, then encode the visible image like r157's OutputPass.
src(o0).afterimageDecay(src(o1), () => hasHistory && params.enabled ? params.damping : 0).out(o1);
src(o1).afterimageDisplay().out(o2);
render(o2);
`,
};
