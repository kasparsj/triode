export const geometryColors = {
  id: "geometry-colors-jsx",
  label: "Geometry Colors",
  reference: "webgl_geometry_colors.html",
  params: [
    { name: "parallax", label: "Pointer response", min: 0, max: 2, step: 0.1, value: 1 },
    { name: "wireframe", label: "Black edges", min: 0, max: 1, step: 1, value: 1 },
  ],
  code: `
// Adapted from Three.js r157 · webgl_geometry_colors
function makeIcosahedron(ramp) {
  const radius = 2;
  const geometry = new THREE.IcosahedronGeometry(radius, 1);
  const position = geometry.getAttribute("position");
  const colors = new THREE.Float32BufferAttribute(new Float32Array(position.count * 3), 3);
  const color = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const height = (position.getY(i) / radius + 1) / 2;
    ramp(color, height);
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  geometry.setAttribute("color", colors);
  return geometry;
}
function makeShadowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const fade = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  fade.addColorStop(0.1, "#d2d2d2");
  fade.addColorStop(1, "#ffffff");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}
function ColorStudy() {
  const shapes = React.useMemo(() => {
    const srgb = THREE.SRGBColorSpace;
    return [
      makeIcosahedron((color, height) => color.setHSL(height, 1, 0.5, srgb)),
      makeIcosahedron((color, height) => color.setRGB(1, 0.8 - height, 0, srgb)),
      makeIcosahedron((color, height) => color.setHSL(0, height, 0.5, srgb)),
    ];
  }, []);
  const shadow = React.useMemo(makeShadowTexture, []);
  const display = React.useMemo(() => TSL.vec4(TSL.sRGBTransferOETF(TSL.output.rgb), TSL.output.a), []);
  const pointer = React.useRef(new THREE.Vector2());
  const disconnect = React.useRef(null);
  React.useLayoutEffect(() => () => {
    disconnect.current?.();
    shapes.forEach((shape) => shape.dispose());
    shadow.dispose();
  }, [shapes, shadow]);
  useFrame(({ camera, gl }, dt) => {
    if (!disconnect.current) {
      const canvas = gl.domElement;
      const move = (event) => {
        const bounds = canvas.getBoundingClientRect();
        pointer.current.set(event.clientX - bounds.left - bounds.width / 2,
          bounds.height / 2 - (event.clientY - bounds.top)).multiplyScalar(0.01 * params.parallax);
      };
      const reset = () => pointer.current.set(0, 0);
      canvas.addEventListener("pointermove", move);
      canvas.addEventListener("pointerleave", reset);
      disconnect.current = () => {
        canvas.removeEventListener("pointermove", move);
        canvas.removeEventListener("pointerleave", reset);
      };
    }
    // Keep the outside icosahedra in frame when the editor narrows the stage.
    const fov = Math.max(20, Math.atan(6.6 / (18 * camera.aspect)) * 360 / Math.PI);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    const ease = 1 - Math.pow(0.95, dt * 60);
    camera.position.x += (pointer.current.x - camera.position.x) * ease;
    camera.position.y += (pointer.current.y - camera.position.y) * ease;
    camera.lookAt(0, 0, 0);
  });
  return <>
    <color attach="background" args={[0xffffff]} />
    <directionalLight position={[0, 0, 1]} intensity={3} />
    {shapes.map((shape, i) => <group key={i} position={[(i - 1) * 4, 0, 0]}>
      <mesh position={[0, -2.5, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[3, 3]} />
        <meshBasicNodeMaterial map={shadow} outputNode={display} />
      </mesh>
      <mesh geometry={shape} rotation={[i === 0 ? -1.87 : 0, 0, 0]}>
        <meshPhongNodeMaterial flatShading vertexColors shininess={0} outputNode={display}
          polygonOffset={Boolean(params.wireframe)} polygonOffsetFactor={1} polygonOffsetUnits={1} />
        {Boolean(params.wireframe) && <mesh geometry={shape} renderOrder={1}>
          <meshBasicMaterial color={0x000000} wireframe depthWrite={false} />
        </mesh>}
      </mesh>
    </group>)}
  </>;
}
renderScene(<ColorStudy />, o0, { cameraPosition: [0, 0, 18], fov: 20, near: 0.01, far: 100, clearAlpha: 1 });
render(o0);
`,
};
