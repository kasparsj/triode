// Adapted from Three.js r157 webgl_buffergeometry_drawrange by fernandojsg.
// License: site/static/licenses/threejs-r157.txt
import React, { useLayoutEffect, useMemo, useRef } from 'react';
import {
  AdditiveBlending, BoxGeometry, Color, DynamicDrawUsage, EdgesGeometry,
  InstancedBufferAttribute, MathUtils, PointsNodeMaterial,
} from 'three/webgpu';
import { instancedBufferAttribute } from 'three/tsl';

const capacity = 1000;
const half = 4;

export function createParticleLinks(useCueFrame) {
  return function ParticleLinks({ count, linkDistance, limitLinks, neighborLimit, showDots, showLines }) {
    if (!Number.isInteger(count) || count < 0 || count > capacity) {
      throw new RangeError(`Particle count must be an integer from 0 to ${capacity}`);
    }
    const points = useRef(null);
    const lines = useRef(null);
    const group = useRef(null);
    const { particles, velocities, neighbors, endpoints, colors, dotsMaterial, edges } = useMemo(() => {
      let seed = 7243;
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const position = new Float32Array(capacity * 3);
      const velocities = new Float32Array(position.length);
      for (let i = 0; i < position.length; i++) {
        position[i] = (random() * 2 - 1) * half;
        velocities[i] = (random() * 2 - 1) * 0.6;
      }
      const particles = new InstancedBufferAttribute(position, 3).setUsage(DynamicDrawUsage);
      const dotsMaterial = new PointsNodeMaterial({
        color: 0xffffff, size: 3, sizeAttenuation: false, alphaToCoverage: false,
        blending: AdditiveBlending, transparent: true, depthWrite: false,
      });
      dotsMaterial.positionNode = instancedBufferAttribute(particles);
      const box = new BoxGeometry(2 * half, 2 * half, 2 * half);
      const edges = new EdgesGeometry(box);
      box.dispose();
      // Two vertices per possible pair, with three components per vertex.
      const components = capacity * (capacity - 1) * 3;
      return {
        particles, velocities, dotsMaterial, edges,
        neighbors: new Uint16Array(capacity),
        endpoints: new Float32Array(components),
        colors: new Float32Array(components),
      };
    }, []);
    useLayoutEffect(() => () => {
      dotsMaterial.dispose();
      edges.dispose();
      particles.dispose();
    }, [dotsMaterial, edges, particles]);
    useCueFrame(({ clock }, dt) => {
      group.current.rotation.y = clock.elapsedTime * 0.1;
      const positions = particles.array;
      const step = Math.min(dt, 0.1);
      for (let i = 0; i < count * 3; i++) {
        const next = positions[i] + velocities[i] * step;
        positions[i] = MathUtils.clamp(next, -half, half);
        if (next < -half || next > half) velocities[i] *= -1;
      }
      particles.needsUpdate = true;
      points.current.visible = Boolean(showDots()) && count > 0;
      lines.current.visible = Boolean(showLines());
      const distance = linkDistance();
      const maxDistanceSquared = distance ** 2;
      const maxConnections = limitLinks() ? Math.floor(neighborLimit()) : capacity;
      neighbors.fill(0, 0, count);
      let used = 0;
      if (lines.current.visible && maxDistanceSquared && maxConnections) {
        for (let i = 0; i < count; i++) {
          const a = i * 3;
          for (let j = i + 1; j < count && neighbors[i] < maxConnections; j++) {
            if (neighbors[j] >= maxConnections) continue;
            const b = j * 3;
            const dx = positions[a] - positions[b];
            const dy = positions[a + 1] - positions[b + 1];
            const dz = positions[a + 2] - positions[b + 2];
            const distanceSquared = dx * dx + dy * dy + dz * dz;
            if (distanceSquared >= maxDistanceSquared) continue;
            const shade = 1 - Math.sqrt(distanceSquared) / distance;
            for (let axis = 0; axis < 3; axis++) {
              endpoints[used + axis] = positions[a + axis];
              endpoints[used + 3 + axis] = positions[b + axis];
              colors[used + axis] = shade;
              colors[used + 3 + axis] = shade;
            }
            used += 6;
            neighbors[i]++;
            neighbors[j]++;
          }
        }
      }
      const geometry = lines.current.geometry;
      // The buffers stay allocated. Draw only the vertices written this frame.
      geometry.setDrawRange(0, used / 3);
      if (!used) return;
      for (const attribute of [geometry.attributes.position, geometry.attributes.color]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, used);
        attribute.needsUpdate = true;
      }
    });
    return <group name="particle-links" ref={group}>
      <lineSegments>
        <primitive attach="geometry" object={edges} />
        <lineBasicMaterial color={new Color().setRGB(0.28, 0.28, 0.28)} />
      </lineSegments>
      <sprite ref={points} count={count} visible={Boolean(showDots()) && count > 0} frustumCulled={false}>
        <primitive attach="material" object={dotsMaterial} />
      </sprite>
      <lineSegments ref={lines} visible={Boolean(showLines())} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[endpoints, 3]} usage={DynamicDrawUsage} />
          <bufferAttribute attach="attributes-color" args={[colors, 3]} usage={DynamicDrawUsage} />
        </bufferGeometry>
        <lineBasicMaterial vertexColors transparent depthWrite={false} blending={AdditiveBlending} />
      </lineSegments>
    </group>;
  };
}
