import { Box3, DynamicDrawUsage, Matrix4, Object3D, Vector3 } from 'three';

export function stackChildren(group, gap) {
  const identity = new Matrix4();
  const bounds = new Box3();
  const box = new Box3();
  const point = new Vector3();
  function measure(object, parent) {
    if (object.matrixAutoUpdate) object.updateMatrix();
    const relative = new Matrix4().multiplyMatrices(parent, object.matrix);
    const positions = object.geometry?.getAttribute('position');
    if (positions && !object.isInstancedMesh && !object.isBatchedMesh) {
      for (let index = 0; index < positions.count; index++) {
        if (object.isMesh) object.getVertexPosition(index, point);
        else point.fromBufferAttribute(positions, index);
        bounds.expandByPoint(point.applyMatrix4(relative));
      }
    } else {
      const source = object.boundingBox !== undefined ? object : object.geometry;
      if (source) {
        if (!source.boundingBox) source.computeBoundingBox();
        bounds.union(box.copy(source.boundingBox).applyMatrix4(relative));
      }
    }
    for (const child of object.children) measure(child, relative);
  }
  let floor = 0;
  for (const child of group.children) {
    bounds.makeEmpty();
    measure(child, identity);
    if (bounds.isEmpty()) continue;
    child.position.y += floor - bounds.min.y;
    floor += bounds.max.y - bounds.min.y + gap;
  }
}

export function circleChildren(group, radius) {
  const { children } = group;
  for (const [index, child] of children.entries()) {
    const angle = index * Math.PI * 2 / children.length;
    child.position.x = Math.cos(angle) * radius;
    child.position.z = Math.sin(angle) * radius;
  }
}

export function placeChildren(group, position, time, bounds) {
  const [min, max] = bounds ?? [];
  if (bounds && [0, 1, 2].some(axis =>
    !Number.isFinite(min?.[axis]) || !Number.isFinite(max?.[axis]) || min[axis] > max[axis])) {
    throw new RangeError('Expected finite placement bounds in ascending order');
  }
  for (const [index, child] of group.children.entries()) {
    const coordinates = position(index, time);
    if (coordinates?.length !== 3 || !coordinates.every(Number.isFinite)) {
      throw new TypeError('Expected three finite placement coordinates');
    }
    if (!bounds) child.position.fromArray(coordinates);
    else child.position.set(...coordinates.map((value, axis) => Math.min(max[axis], Math.max(min[axis], value))));
  }
}

export function createInstanceWriter() {
  const transforms = new WeakMap();
  return function writeInstances(mesh, count, pose) {
    if (!mesh) return;
    if (!Number.isInteger(count) || count < 0 || count > mesh.instanceMatrix.count) {
      throw new RangeError('Visible instance count must fit the allocated capacity');
    }
    let instance = transforms.get(mesh);
    if (!instance) {
      instance = new Object3D();
      transforms.set(mesh, instance);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    }
    for (let index = 0; index < count; index++) {
      instance.position.set(0, 0, 0);
      instance.rotation.set(0, 0, 0);
      instance.scale.set(1, 1, 1);
      pose(instance, index);
      instance.updateMatrix();
      mesh.setMatrixAt(index, instance.matrix);
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
  };
}
