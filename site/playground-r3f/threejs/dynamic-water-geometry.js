export const dynamicWaterGeometry = {
  id: "dynamic-water-geometry-jsx",
  label: "Dynamic Water Geometry",
  reference: "webgl_geometry_dynamic.html",
  params: [
    { name: "speed", label: "Wave speed", min: 0, max: 2, step: 0.1, value: 1 },
    { name: "movement", label: "Move speed", min: 1, max: 10, step: 0.5, value: 5 },
  ],
  code: `
// Three.js r157 · webgl_geometry_dynamic
// Click the preview, use WASD or arrows to move, and drag to turn. Tab leaves the preview.
const image = "https://raw.githubusercontent.com/mrdoob/three.js/181e04eea8b569dc09048f9dc644310ed6b745a6/examples/textures/water.jpg";
const bitmap = await new THREE.ImageLoader().loadAsync(image);
const sky = new THREE.Color(0xaaccff);
function Water() {
  const surface = React.useRef(null);
  const input = React.useRef(null);
  const waterDisplay = React.useRef(null);
  const elapsed = React.useRef(0);
  const map = React.useMemo(() => {
    const texture = new THREE.Texture(bitmap);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(5, 5);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  }, []);
  React.useLayoutEffect(() => {
    surface.current.geometry.rotateX(-Math.PI / 2);
    surface.current.geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
    return () => {
      input.current?.dispose();
      map.dispose();
    };
  }, [map]);
  useFrame(({ camera, gl, scene }, dt) => {
    const position = surface.current.geometry.attributes.position;
    elapsed.current += dt * params.speed * 10;
    for (let i = 0; i < position.count; i++) {
      position.setY(i, 0.35 * Math.sin(i / 5 + (elapsed.current + i) / 7));
    }
    position.needsUpdate = true;
    const drawsWater = o0.passes.some(pass => pass.scene === scene);
    if (drawsWater && !waterDisplay.current) waterDisplay.current = o1.passes;
    const displayedOutput = o0.synth.output;
    const showsWater = displayedOutput === o0 || (displayedOutput === o1 && o1.passes === waterDisplay.current);
    if (!drawsWater || !showsWater || o0.synth.isRenderingAll) {
      input.current?.dispose();
      input.current = null;
      if (!drawsWater) camera.lookAt(camera.position.x, camera.position.y, camera.position.z - 1);
      return;
    }
    if (!input.current) {
      const canvas = gl.domElement;
      const oldTabIndex = canvas.getAttribute("tabindex");
      const keys = new Set();
      const direction = new THREE.Euler().setFromQuaternion(camera.quaternion, "YXZ");
      const movementKeys = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"]);
      const keydown = event => {
        if (!movementKeys.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        keys.add(event.code);
      };
      const keyup = event => keys.delete(event.code);
      const blur = () => keys.clear();
      const pointerdown = () => canvas.focus({ preventScroll: true });
      const pointermove = event => {
        if (document.activeElement !== canvas || !(event.buttons & 1)) return;
        direction.y -= event.movementX * 0.003;
        direction.x = THREE.MathUtils.clamp(direction.x - event.movementY * 0.003, -1.3, 1.3);
      };
      const listeners = { keydown, keyup, blur, pointerdown, pointermove };
      canvas.tabIndex = 0;
      for (const [type, listener] of Object.entries(listeners)) canvas.addEventListener(type, listener);
      input.current = {
        keys, direction,
        dispose() {
          for (const [type, listener] of Object.entries(listeners)) canvas.removeEventListener(type, listener);
          if (oldTabIndex === null) canvas.removeAttribute("tabindex");
          else canvas.setAttribute("tabindex", oldTabIndex);
        },
      };
    }
    const { keys, direction } = input.current;
    const forward = Number(keys.has("KeyW") || keys.has("ArrowUp"))
      - Number(keys.has("KeyS") || keys.has("ArrowDown"));
    const strafe = Number(keys.has("KeyD") || keys.has("ArrowRight"))
      - Number(keys.has("KeyA") || keys.has("ArrowLeft"));
    const distance = dt * params.movement / (forward && strafe ? Math.SQRT2 : 1);
    camera.rotation.set(0, direction.y, 0);
    camera.translateX(strafe * distance);
    camera.translateZ(-forward * distance);
    camera.rotation.copy(direction);
  });
  return <>
    <primitive attach="background" object={sky} />
    <fogExp2 attach="fog" args={[sky, 0.07]} />
    <mesh ref={surface} frustumCulled={false}>
      <planeGeometry args={[200, 200, 127, 127]} />
      <meshBasicMaterial color={0x0044ff} map={map} />
    </mesh>
  </>;
}
renderScene(<Water />, o0, { cameraPosition: [0, 2, 0], fov: 60, near: 0.01, far: 200, clearAlpha: 1 });
setFunction({
  name: "waterDisplay",
  type: "color",
  inputs: [],
  node: color => TSL.vec4(TSL.sRGBTransferOETF(color.rgb), color.a),
});
src(o0).waterDisplay().out(o1);
render(o1);
`,
};
