export const renderToTexture = {
  id: "render-to-texture-jsx",
  label: "Render to Texture",
  reference: "webgl_rtt.html",
  params: [
    { name: "motion", label: "Animate", min: 0, max: 1, step: 1, value: 1 },
    { name: "phase", label: "Torus phase", min: 0, max: 6.28, step: 0.01, value: 0 },
  ],
  code: `
// Three.js r157 · webgl_rtt
function TextureScene() {
  const panel = React.useRef(null);
  const large = React.useRef(null);
  const small = React.useRef(null);
  const elapsed = React.useRef(0);
  const blue = React.useMemo(() => TSL.uniform(0), []);
  const uv = TSL.uv();
  const field = TSL.vec4(
    uv.x.mul(TSL.step(0.5, uv.y)),
    uv.y.mul(TSL.step(0.5, uv.x)),
    blue, 1,
  );
  useFrame(({ size }, dt) => {
    panel.current.scale.set(size.width, size.height, 1);
    elapsed.current += dt * params.motion;
    const turn = params.phase + elapsed.current * 1.5;
    large.current.rotation.y = -turn;
    small.current.rotation.y = -turn + Math.PI / 2;
    const ramp = (turn * 0.4) % 2;
    blue.value = ramp <= 1 ? ramp : 2 - ramp;
  });
  return <>
    <directionalLight color={0xffffff} intensity={3} position={[0, 0, 1]} />
    <directionalLight color={0xffd5d5} intensity={4.5} position={[0, 0, -1]} />
    <mesh ref={panel} position={[0, 0, -220]}>
      <planeGeometry />
      <nodeMaterial fragmentNode={field} />
    </mesh>
    <mesh ref={large} scale={1.5}>
      <torusGeometry args={[100, 25, 15, 30]} />
      <meshPhongMaterial color={0x9c9c9c} specular={0xffaa00} shininess={5} />
    </mesh>
    <mesh ref={small} position={[0, 150, 0]} scale={0.75}>
      <torusGeometry args={[100, 25, 15, 30]} />
      <meshPhongMaterial color={0x9c0000} specular={0xff2200} shininess={5} />
    </mesh>
  </>;
}
function SphereGrid() {
  const grid = React.useRef(null);
  const target = React.useRef(new THREE.Vector2());
  const uv = TSL.uv();
  const sample = React.useMemo(() => TSL.texture(
    o1.getTexture(), TSL.vec2(uv.x, uv.y.oneMinus()),
  ).setUpdateMatrix(false), []);
  // Both consumers apply r157's final linear-to-sRGB conversion.
  const screenColor = TSL.sRGBTransferOETF(sample.rgb.clamp(0, 1));
  const position = TSL.vec4(TSL.positionLocal.xy, 0, 1);
  const refresh = () => { sample.value = o1.getTexture(); };
  React.useLayoutEffect(() => {
    const sphere = new THREE.Object3D();
    sphere.rotation.y = -Math.PI / 2;
    for (let i = 0; i < 25; i++) {
      sphere.position.set((i % 5 - 2) * 20, (Math.floor(i / 5) - 2) * 20, 0);
      sphere.updateMatrix();
      grid.current.setMatrixAt(i, sphere.matrix);
    }
    grid.current.instanceMatrix.needsUpdate = true;
  }, []);
  const disconnect = React.useRef(null);
  React.useLayoutEffect(() => () => disconnect.current?.(), []);
  useFrame(({ camera, gl }, dt) => {
    if (!disconnect.current) {
      const canvas = gl.domElement;
      const move = (event) => {
        const bounds = canvas.getBoundingClientRect();
        target.current.set(event.clientX - bounds.left - bounds.width / 2,
          bounds.height / 2 - (event.clientY - bounds.top));
      };
      const reset = () => target.current.set(0, 0);
      canvas.addEventListener("pointermove", move);
      canvas.addEventListener("pointerleave", reset);
      disconnect.current = () => {
        canvas.removeEventListener("pointermove", move);
        canvas.removeEventListener("pointerleave", reset);
      };
    }
    const ease = 1 - Math.pow(0.95, dt * 60);
    camera.position.x += (target.current.x - camera.position.x) * ease;
    camera.position.y += (target.current.y - camera.position.y) * ease;
    camera.lookAt(0, 0, 0);
  });
  return <>
    <mesh renderOrder={-1} frustumCulled={false} onBeforeRender={refresh}>
      <planeGeometry args={[2, 2]} />
      <nodeMaterial vertexNode={position} fragmentNode={TSL.vec4(screenColor, 1)}
        depthTest={false} depthWrite={false} />
    </mesh>
    <instancedMesh ref={grid} args={[undefined, undefined, 25]} onBeforeRender={refresh}>
      <sphereGeometry args={[10, 64, 32]} />
      <meshBasicNodeMaterial colorNode={screenColor} />
    </instancedMesh>
  </>;
}
renderScene(<TextureScene />, o1, { orthographic: "pixels", cameraPosition: [0, 0, 400], far: 1000 });
renderScene(<SphereGrid />, o2, { cameraPosition: [0, 0, 100], fov: 30, near: 1, clearAlpha: 1 });
render(o2);
`,
};
