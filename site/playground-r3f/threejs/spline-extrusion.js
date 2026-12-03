export const splineExtrusion = {
  id: "spline-extrusion-jsx",
  label: "Spline Extrusion",
  gallery: {
    order: 39, technique: "Geometry",
    description: "Orbit a tube or ride along an open pipe or a closed knot.",
  },
  reference: "webgl_geometry_extrude_splines.html",
  params: [
    { name: "path", label: "Path", min: 0, max: 1, step: 1, value: 0,
      options: [{ value: 0, label: "Granny Knot (closed)" }, { value: 1, label: "Pipe (open)" }] },
    { name: "segments", label: "Tube segments", min: 50, max: 500, step: 50, value: 100 },
    { name: "sides", label: "Tube sides", min: 3, max: 12, step: 1, value: 3 },
    { name: "ride", label: "Ride camera", min: 0, max: 1, step: 1, value: 0 },
    { name: "lookAhead", label: "Look ahead", min: 0, max: 1, step: 1, value: 0 },
  ],
  code: `
// Three.js r157 · webgl_geometry_extrude_splines and CurveExtras.GrannyKnot
class GrannyKnot extends THREE.Curve {
  getPoint(t, point = new THREE.Vector3()) {
    const angle = 2 * Math.PI * t;
    const x = -0.22 * Math.cos(angle) - 1.28 * Math.sin(angle)
      - 0.44 * Math.cos(3 * angle) - 0.78 * Math.sin(3 * angle);
    const y = -0.1 * Math.cos(2 * angle) - 0.27 * Math.sin(2 * angle)
      + 0.38 * Math.cos(4 * angle) + 0.46 * Math.sin(4 * angle);
    const z = 0.7 * Math.cos(3 * angle) - 0.4 * Math.sin(3 * angle);
    return point.set(x, y, z).multiplyScalar(20);
  }
}
const closed = params.path === 0;
const pipe = [
  [0, 10, -10], [10, 0, -10], [20, 0, 0], [30, 0, 10], [30, 0, 20], [20, 0, 30],
  [10, 0, 30], [0, 0, 30], [-10, 10, 30], [-10, 20, 30], [0, 30, 30], [10, 30, 30],
  [20, 30, 15], [10, 30, 10], [0, 30, 10], [-10, 20, 10], [-10, 10, 10],
  [0, 0, 10], [10, -10, 10], [20, -15, 10], [30, -15, 10], [40, -15, 10],
  [50, -15, 10], [60, 0, 10], [70, 0, 0], [80, 0, 0], [90, 0, 0], [100, 0, 0],
];
const path = closed ? new GrannyKnot()
  : new THREE.CatmullRomCurve3(pipe.map(([x, y, z]) => new THREE.Vector3(x - 45, y - 7.5, z - 10)));
const length = path.getLength();
const endTangent = closed ? null : path.getTangentAt(1);
const scale = 4;
const lookAhead = liveParam("lookAhead", o0);
const geometry = new THREE.TubeGeometry(path, Math.floor(params.segments), 2, Math.floor(params.sides), closed);
function Tube() {
  const ride = React.useRef(null);
  const display = TSL.vec4(TSL.sRGBTransferOETF(TSL.output.rgb), TSL.output.a);
  const { position, direction, normal, binormal, target, rotation } = React.useMemo(() => ({
    position: new THREE.Vector3(), direction: new THREE.Vector3(), normal: new THREE.Vector3(),
    binormal: new THREE.Vector3(), target: new THREE.Vector3(), rotation: new THREE.Matrix4(),
  }), []);
  React.useLayoutEffect(() => () => geometry.dispose(), []);
  useFrame(({ camera, clock, scene }) => {
    if (!params.ride) return;
    if (!ride.current) {
      // Keep the published timeline when a parameter edit stays on the same path.
      const previous = o0.passes[0]?.scene?.userData.splineRide;
      const start = previous?.path === params.path ? previous.start : clock.elapsedTime;
      ride.current = { path: params.path, start };
      scene.userData.splineRide = ride.current;
    }
    const phase = Math.max(0, clock.elapsedTime - ride.current.start) / 20;
    // The open ride stops at the endpoint.
    const t = closed ? phase % 1 : Math.min(phase, 1);
    const segments = geometry.parameters.tubularSegments;
    const frame = t * segments;
    const index = Math.min(Math.floor(frame), segments - 1);
    binormal.copy(geometry.binormals[index]).lerp(geometry.binormals[index + 1], frame - index);
    path.getTangentAt(t, direction);
    normal.copy(binormal).cross(direction).normalize();
    path.getPointAt(t, position).multiplyScalar(scale).addScaledVector(normal, 15);
    const ahead = t + 30 / length;
    if (lookAhead()) {
      path.getPointAt(closed ? ahead % 1 : Math.min(1, ahead), target).multiplyScalar(scale);
      // Extend the sight line past the open endpoint to keep the camera turning smoothly.
      if (!closed && ahead > 1) target.addScaledVector(endTangent, (ahead - 1) * length * scale);
    } else {
      target.copy(position).add(direction);
    }
    camera.position.copy(position);
    camera.quaternion.setFromRotationMatrix(rotation.lookAt(position, target, normal));
  });
  return <group scale={scale}>
    <mesh>
      <primitive attach="geometry" object={geometry} />
      <meshLambertNodeMaterial color={0xff00ff} outputNode={display} />
    </mesh>
    <mesh>
      <primitive attach="geometry" object={geometry} />
      <meshBasicMaterial color={0x000000} opacity={0.3} wireframe transparent depthWrite={false} />
    </mesh>
  </group>;
}
renderScene(
  <>
    <color attach="background" args={[0.94, 0.94, 0.94]} />
    <ambientLight intensity={1} />
    <directionalLight position={[0, 0, 1]} intensity={1.5} />
    <Tube />
  </>,
  o0,
  {
    cameraPosition: params.ride ? [0, 0, 500] : [0, 50, 500],
    fov: params.ride ? 84 : 50, near: 0.01, far: 10000, controls: !params.ride, clearAlpha: 1,
  },
);

render(o0);
`,
};
