export const dynamicWaterGeometry = {
  id: "dynamic-water-geometry-jsx",
  label: "Dynamic Water Geometry",
  gallery: {
    order: 37, technique: "Geometry",
    description: "Edit the wave and navigate the moving water surface.",
  },
  reference: "webgl_geometry_dynamic.html",
  params: [
    { name: "speed", label: "Wave speed", min: 0, max: 2, step: 0.1, value: 1 },
    { name: "movement", label: "Move speed", min: 1, max: 10, step: 0.5, value: 5 },
  ],
  code: `
// Three.js r157 · webgl_geometry_dynamic
// Change the divisor in i / 5, then press Alt+Enter on this block.
deformHeight((i, t) => 0.35 * Math.sin(i / 5 + (t + i) / 7)).out(o0);

// Click the preview, use WASD or arrows to move, and drag to turn. Tab leaves the preview.
const speed = liveParam("speed", o0);
const movement = liveParam("movement", o0);
const image = "https://raw.githubusercontent.com/mrdoob/three.js/181e04eea8b569dc09048f9dc644310ed6b745a6/examples/textures/water.jpg";
const bitmap = await new THREE.ImageLoader().loadAsync(image);
const sky = new THREE.Color(0xaaccff);
const skyDisplay = sky.clone().convertLinearToSRGB();
function WaterSurface() {
  const surface = React.useRef(null);
  const display = TSL.vec4(TSL.sRGBTransferOETF(TSL.output.rgb), TSL.output.a);
  const map = React.useMemo(() => {
    const texture = new THREE.Texture(bitmap);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(5, 5);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  }, []);
  useHeightSurface(surface, speed);
  React.useLayoutEffect(() => {
    surface.current.geometry.rotateX(-Math.PI / 2);
    return () => map.dispose();
  }, [map]);
  return <>
    <primitive attach="background" object={skyDisplay} />
    <fogExp2 attach="fog" args={[sky, 0.07]} />
    <mesh ref={surface} frustumCulled={false}>
      <planeGeometry args={[200, 200, 127, 127]} />
      <meshBasicNodeMaterial color={0x0044ff} map={map} outputNode={display} />
    </mesh>
  </>;
}
renderScene(<><WalkCamera speed={movement} /><WaterSurface /></>, o0, { cameraPosition: [0, 2, 0], fov: 60, near: 0.01, far: 200, clearAlpha: 1 });

render(o0);
`,
};
