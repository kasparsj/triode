export const dynamicInstancing = {
  id: "dynamic-instancing-jsx",
  label: "Dynamic Instancing",
  gallery: {
    order: 36, technique: "Geometry",
    description: "Animate a lattice of Suzanne heads with one shared geometry.",
  },
  reference: "webgl_instancing_dynamic.html",
  params: [
    { name: "count", label: "Visible instances", min: 0, max: 1000, step: 1, value: 1000 },
    { name: "rotationSpeed", label: "Rotation Speed", min: 0, max: 3, step: 0.05, value: 1 },
  ],
  code: `
// Three.js r157 · webgl_instancing_dynamic
const side = 10;
const capacity = side ** 3;
const count = Math.floor(params.count);
const offset = (side - 1) / 2;
const speed = liveParam("rotationSpeed", o0);
const geometry = await suzanne();
function SuzanneLattice() {
  const phase = React.useRef(0);
  const animate = (mesh, delta) => {
    phase.current += delta * speed();
    const time = phase.current;
    mesh.rotation.x = Math.sin(time / 4);
    mesh.rotation.y = Math.sin(time / 2);
    return time;
  };
  return <Instances count={count} capacity={capacity} animate={animate} pose={(instance, i, mesh, time) => {
    const x = Math.floor(i / (side * side));
    const y = Math.floor(i / side) % side;
    const z = i % side;
    instance.position.set(offset - x, offset - y, offset - z);
    instance.rotation.y = Math.sin(x / 4 + time) + Math.sin(y / 4 + time) + Math.sin(z / 4 + time);
    instance.rotation.z = instance.rotation.y * 2;
  }}>
    <primitive attach="geometry" object={geometry} />
    <nodeMaterial fragmentNode={TSL.vec4(TSL.normalView.mul(0.5).add(0.5), 1)} />
  </Instances>;
}
renderScene(<SuzanneLattice />, o0, { cameraPosition: [9, 9, 9], fov: 60, far: 100, clearAlpha: 1 });

render(o0);
`,
};
