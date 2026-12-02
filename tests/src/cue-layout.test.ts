import { describe, expect, it } from 'vitest';
import { Box3, BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, SphereGeometry } from 'three';
import { circleChildren, createInstanceWriter, placeChildren, stackChildren } from '../../site/playground-r3f/cue-layout.js';

describe('cue placement', () => {
  it('stacks transformed nested geometry on the group floor using a measured gap', () => {
    const layout = new Group();
    const base = new Group();
    const box = new Mesh(new BoxGeometry(1, 2, 1));
    const sphere = new Mesh(new SphereGeometry(0.75));
    box.rotation.z = Math.PI / 2;
    box.position.y = 2;
    base.scale.y = 2;
    base.add(box);
    layout.add(base, sphere);
    try {
      stackChildren(layout, 0.25);
      expect(new Box3().setFromObject(base, true).min.y).toBeCloseTo(0);
      expect(new Box3().setFromObject(base, true).max.y).toBeCloseTo(2);
      expect(new Box3().setFromObject(sphere, true).min.y).toBeCloseTo(2.25);
      box.scale.x = 2;
      stackChildren(layout, 0.25);
      expect(new Box3().setFromObject(base, true).max.y).toBeCloseTo(4);
      expect(new Box3().setFromObject(sphere, true).min.y).toBeCloseTo(4.25);
    } finally {
      for (const mesh of [box, sphere]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    }
  });

  it('places the same children by angle and bounds authored time-varying coordinates', () => {
    const layout = new Group();
    const first = new Group();
    const second = new Group();
    second.position.y = 0.5;
    layout.add(first, second);
    circleChildren(layout, 2);
    expect(first.position.toArray()).toEqual([2, 0, 0]);
    expect(second.position.x).toBeCloseTo(-2);
    expect(second.position.y).toBe(0.5);
    const bounds = [[-2, -1, -3], [2, 1, 3]];
    const positions = (index, time) => [index - time, Math.sin(time), 10];
    placeChildren(layout, positions, 0, bounds);
    expect(second.position.toArray()).toEqual([1, 0, 3]);
    placeChildren(layout, positions, 10, bounds);
    expect(second.position.toArray()).toEqual([-2, Math.sin(10), 3]);
    expect(layout.children).toEqual([first, second]);
  });
});

it('writes all visible instance matrices and recomputes bounds after zero and growth', () => {
  const writer = createInstanceWriter();
  const geometry = new BoxGeometry();
  const material = new MeshBasicMaterial();
  const mesh = new InstancedMesh(geometry, material, 3);
  const sample = new Matrix4();
  try {
    writer(mesh, 2, (instance, index) => {
      if (index === 0) instance.scale.setScalar(2);
      instance.position.x = index * 6;
    });
    expect(mesh.count).toBe(2);
    expect(mesh.instanceMatrix.count).toBe(3);
    mesh.getMatrixAt(1, sample);
    expect(sample.elements[0]).toBe(1);
    expect(sample.elements[12]).toBe(6);
    expect(mesh.boundingBox.max.x).toBe(6.5);
    const oldVersion = mesh.instanceMatrix.version;
    writer(mesh, 0, () => { throw new Error('Empty draws contain no instance'); });
    expect(mesh.count).toBe(0);
    expect(mesh.boundingBox.isEmpty()).toBe(true);
    expect(mesh.boundingSphere.isEmpty()).toBe(true);
    writer(mesh, 3, (instance, index) => { instance.position.x = index * 10; });
    expect(mesh.count).toBe(3);
    expect(mesh.instanceMatrix.version).toBeGreaterThan(oldVersion);
    expect(mesh.boundingBox.max.x).toBe(20.5);
    expect(mesh.boundingSphere.center.x + mesh.boundingSphere.radius).toBeGreaterThan(20.5);
    expect(() => writer(mesh, 4, () => {})).toThrow('allocated capacity');
    expect(mesh.count).toBe(3);
  } finally {
    mesh.dispose();
    geometry.dispose();
    material.dispose();
  }
});
