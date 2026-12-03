export const morphTargets = {
  id: "morph-targets-jsx",
  label: "Morph Targets",
  gallery: {
    order: 33, technique: "Geometry",
    description: "Blend a subdivided box toward a sphere and a twisted box.",
  },
  reference: "webgl_morphtargets.html",
  referenceCredit: "Discover three.js",
  params: [
    { name: "spherify", label: "Spherify", min: 0, max: 1, step: 0.01, value: 0 },
    { name: "twist", label: "Twist", min: 0, max: 1, step: 0.01, value: 0 },
  ],
  code: `
// Adapted from Three.js r157 · webgl_morphtargets
const spherify = liveParam("spherify", o0);
const twistAmount = liveParam("twist", o0);
function makeMorphGeometry() {
  const geometry = new THREE.BoxGeometry(2, 2, 2, 32, 32, 32);
  const position = geometry.getAttribute("position");
  const sphere = new THREE.Float32BufferAttribute(new Float32Array(position.count * 3), 3);
  const twist = new THREE.Float32BufferAttribute(new Float32Array(position.count * 3), 3);
  const xAxis = new THREE.Vector3(1, 0, 0);
  const vertex = new THREE.Vector3();
  const project = (a, b, c) => a * Math.sqrt(1 - (b * b + c * c) / 2 + b * b * c * c / 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    sphere.setXYZ(i, project(x, y, z), project(y, z, x), project(z, x, y));
    vertex.set(2 * x, y, z).applyAxisAngle(xAxis, Math.PI * x / 2);
    twist.setXYZ(i, vertex.x, vertex.y, vertex.z);
  }
  geometry.morphAttributes.position = [sphere, twist];
  return geometry;
}
function MorphStudy() {
  const light = React.useRef(null);
  const mesh = React.useRef(null);
  const geometry = React.useMemo(makeMorphGeometry, []);
  const display = React.useMemo(() => TSL.vec4(TSL.sRGBTransferOETF(TSL.output.rgb), TSL.output.a), []);
  React.useLayoutEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(({ camera }) => {
    // Follow the active OrbitControls camera, including its initial trial draw.
    light.current.position.copy(camera.position);
    const weights = mesh.current.morphTargetInfluences;
    weights[0] = spherify();
    weights[1] = twistAmount();
  });
  return <>
    <color attach="background" args={[new THREE.Color(0x8fbcd4).convertLinearToSRGB()]} />
    <ambientLight color={0x8fbcd4} intensity={1.5} />
    <pointLight ref={light} color={0xffffff} intensity={200} position={[0, 0, 10]} />
    <mesh ref={mesh} args={[geometry]}>
      <meshPhongNodeMaterial color={0xff0000} flatShading outputNode={display} />
    </mesh>
  </>;
}
renderScene(<MorphStudy />, o0, {
  cameraPosition: [0, 0, 10], fov: 45, near: 1, far: 20, controls: true, clearAlpha: 1,
});

render(o0);
`,
};
