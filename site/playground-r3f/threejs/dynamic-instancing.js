export const dynamicInstancing = {
  id: "dynamic-instancing-jsx",
  label: "Dynamic Instancing",
  reference: "webgl_instancing_dynamic.html",
  params: [
    { name: "count", label: "Visible instances", min: 0, max: 1000, step: 1, value: 1000 },
  ],
  code: `
// Three.js r157 · webgl_instancing_dynamic
const side = 10;
const capacity = side ** 3;
const asset = "https://raw.githubusercontent.com/mrdoob/three.js/181e04eea8b569dc09048f9dc644310ed6b745a6/examples/models/json/suzanne_buffergeometry.json";
// Keep one geometry per Playground runtime while staged and visible cues overlap.
const assetKey = Symbol.for("triode.r157.suzanne");
const resource = o0[assetKey] ??= {
  users: 0,
  geometry: new THREE.BufferGeometryLoader().loadAsync(asset).then(geometry => {
    geometry.computeVertexNormals();
    return geometry.scale(0.5, 0.5, 0.5);
  }),
};
const geometry = await resource.geometry.catch(error => {
  if (o0[assetKey] === resource) delete o0[assetKey];
  throw error;
});
function SuzanneLattice() {
  const mesh = React.useRef(null);
  const dummy = React.useMemo(() => new THREE.Object3D(), []);
  const count = Math.floor(params.count);
  React.useLayoutEffect(() => {
    resource.users++;
    mesh.current.count = count;
    mesh.current.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return () => {
      if (--resource.users === 0) {
        geometry.dispose();
        if (o0[assetKey] === resource) delete o0[assetKey];
      }
    };
  }, []);
  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    const instances = mesh.current;
    instances.rotation.x = Math.sin(time / 4);
    instances.rotation.y = Math.sin(time / 2);
    for (let i = 0; i < count; i++) {
      const x = Math.floor(i / (side * side));
      const y = Math.floor(i / side) % side;
      const z = i % side;
      dummy.position.set(4.5 - x, 4.5 - y, 4.5 - z);
      dummy.rotation.y = Math.sin(x / 4 + time) + Math.sin(y / 4 + time) + Math.sin(z / 4 + time);
      dummy.rotation.z = dummy.rotation.y * 2;
      dummy.updateMatrix();
      instances.setMatrixAt(i, dummy.matrix);
    }
    instances.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} args={[undefined, undefined, capacity]} frustumCulled={false}>
    <primitive attach="geometry" object={geometry} />
    <nodeMaterial fragmentNode={TSL.vec4(TSL.normalView.mul(0.5).add(0.5), 1)} />
  </instancedMesh>;
}
renderScene(<SuzanneLattice />, o0, { cameraPosition: [9, 9, 9], fov: 60, far: 100, clearAlpha: 1 });
render(o0);
`,
};
