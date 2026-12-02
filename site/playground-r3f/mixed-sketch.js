export const mixedSketch = {
  id: 'mixed-sketch',
  label: 'Hydra texture and JSX cube',
  params: [{ name: 'spin', label: 'Spin', value: 0.8, min: 0, max: 4, step: 0.1 }],
  code: `solid(0.15, 0.25, 0.5).out(o1);

const cube = React.createRef();
function Spin() {
  useFrame((_, dt) => {
    if (cube.current) cube.current.rotation.y += params.spin * dt;
  });
  return null;
}
renderScene(
  <>
    <ambientLight intensity={0.65} />
    <directionalLight position={[2, 3, 4]} intensity={0.9} />
    <mesh ref={cube}>
      <boxGeometry />
      <TriodeMaterial signal={osc().rotateDeg(noise(1).mult(45))} lighting="phong" />
    </mesh>
    <Spin />
  </>,
  o2,
  { clearAlpha: 0, controls: true },
);

src(o1).layer(src(o2)).blend(src(o0), 0.15).out(o0);

render(o0);`,
};
