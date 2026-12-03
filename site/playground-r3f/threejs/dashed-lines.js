export const dashedLines = {
  id: "dashed-lines-jsx",
  label: "Dashed Lines",
  gallery: {
    order: 34, technique: "Lines",
    description: "Edit the dash and gap separately for a Hilbert curve and the cube edges.",
  },
  reference: "webgl_lines_dashed.html",
  params: [
    { name: "speed", label: "Rotation speed", min: 0, max: 2, step: 0.05, value: 1 },
    { name: "angle", label: "Starting angle", min: 0, max: 6.28, step: 0.01, value: 0 },
  ],
  code: `
// Three.js r157 · webgl_lines_dashed and GeometryUtils.hilbert3D
const curveDash = [1, 0.5];
const boxDash = [3, 1];
const speed = liveParam("speed", o0);
const corners = [
  [-1, 1, -1], [-1, 1, 1], [-1, -1, 1], [-1, -1, -1],
  [1, -1, -1], [1, -1, 1], [1, 1, 1], [1, 1, -1],
];
const octantOrders = [
  [0, 3, 4, 7, 6, 5, 2, 1], [0, 7, 6, 1, 2, 5, 4, 3],
  [0, 7, 6, 1, 2, 5, 4, 3], [2, 3, 0, 1, 6, 7, 4, 5],
  [2, 3, 0, 1, 6, 7, 4, 5], [4, 3, 2, 5, 6, 1, 0, 7],
  [4, 3, 2, 5, 6, 1, 0, 7], [6, 5, 2, 1, 0, 3, 4, 7],
];
const hilbert = corners.flatMap((center, i) => octantOrders[i].map((j) =>
  new THREE.Vector3(...center).multiplyScalar(12.5)
    .addScaledVector(new THREE.Vector3(...corners[j]), 6.25)));
const curve = new THREE.CatmullRomCurve3(hilbert);
const curvePositions = new Float32Array(curve.getPoints(hilbert.length * 6).flatMap((point) => point.toArray()));
const boxCorners = [
  [-25, -25, -25], [-25, 25, -25], [25, 25, -25], [25, -25, -25],
  [-25, -25, 25], [-25, 25, 25], [25, 25, 25], [25, -25, 25],
];
const edges = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
const boxPositions = new Float32Array(edges.flatMap((index) => boxCorners[index]));
function DashedGeometry() {
  const shape = React.useRef(null);
  const border = React.useRef(null);
  const group = React.useRef(null);
  const elapsed = React.useRef(0);
  const displayColor = TSL.vec4(TSL.sRGBTransferOETF(TSL.output.rgb), TSL.output.a);
  React.useLayoutEffect(() => {
    shape.current.computeLineDistances();
    border.current.computeLineDistances();
  }, []);
  useFrame((_, dt) => {
    elapsed.current += dt * speed();
    const angle = params.angle + elapsed.current * 0.25;
    group.current.rotation.set(angle, angle, 0);
  });
  return (
    <group ref={group}>
      <line ref={shape}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[curvePositions, 3]} />
        </bufferGeometry>
        <lineDashedNodeMaterial color={0xffffff} dashSize={curveDash[0]} gapSize={curveDash[1]} outputNode={displayColor} />
      </line>
      <lineSegments ref={border}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[boxPositions, 3]} />
        </bufferGeometry>
        <lineDashedNodeMaterial color={0xffaa00} dashSize={boxDash[0]} gapSize={boxDash[1]} outputNode={displayColor} />
      </lineSegments>
    </group>
  );
}
renderScene(
  <>
    <color attach="background" args={[17 / 255, 17 / 255, 17 / 255]} />
    <fog attach="fog" args={[0x111111, 150, 200]} />
    <DashedGeometry />
  </>,
  o0,
  { cameraPosition: [0, 0, 150], fov: 60, near: 1, far: 200, clearAlpha: 1 },
);

render(o0);
`,
};
