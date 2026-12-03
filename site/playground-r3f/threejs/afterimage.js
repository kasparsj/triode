export const afterimage = {
  id: "afterimage-jsx",
  label: "Afterimage",
  gallery: {
    order: 30, technique: "Feedback",
    description: "Hold the bright edges of a rotating cube across frames.",
  },
  reference: "webgl_postprocessing_afterimage.html",
  params: [
    { name: "enabled", label: "Enable trails", min: 0, max: 1, step: 1, value: 1 },
    { name: "damping", label: "Damping", min: 0, max: 1, step: 0.001, value: 0.96 },
  ],
  code: `
// Three.js r157 · webgl_postprocessing_afterimage and AfterimageShader
const cube = React.createRef();
renderScene(
  <>
    <mesh ref={cube}>
      <boxGeometry args={[1.5, 1.5, 1.5, 2, 2, 2]} />
      <nodeMaterial fragmentNode={TSL.vec4(TSL.normalView.mul(0.5).add(0.5), 1)} />
    </mesh>
    <Spin target={cube} x={0.3} y={0.6} />
  </>,
  o0,
  { cameraPosition: [0, 0, 4], fov: 70, clearAlpha: 1 },
);

const threshold = TSL.vec4(0.1, 0.1, 0.1, 0.1);
const enabled = liveParam("enabled", o1);
const damping = liveParam("damping", o1);
setFunction({
  name: "afterimageDecay",
  type: "combine",
  inputs: [{ name: "damping", type: "float", default: 0.96 }],
  node: (current, history, damping) => {
    const retained = TSL.max(TSL.sign(history.sub(threshold)), 0);
    return TSL.max(current, history.mul(damping, retained));
  },
});
src(o0).afterimageDecay(src(o1), () => enabled() ? damping() : 0).out(o1, { seedFrom: o0 });

// Keep feedback linear, then encode the visible image like r157's OutputPass.
setFunction({
  name: "afterimageDisplay",
  type: "color",
  inputs: [],
  node: (linear) => TSL.vec4(TSL.sRGBTransferOETF(linear.rgb), linear.a),
});
src(o1).afterimageDisplay().out(o2);

render(o2);
`,
};
