// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Initialize indexed slots for a sweep of circular sections in the YZ plane.
 * The caller owns the packed XYZ position and normal arrays and the triangle
 * index array. Each write takes finite centers and nonnegative radii in ring
 * order and updates only the selected slot. Zero-radius rings share a center.
 */
export function createFixedYZSweep({ slots, rings, sides, positions, normals, indices }) {
  if (!Number.isSafeInteger(slots) || slots < 1 ||
    !Number.isSafeInteger(rings) || rings < 2 || !Number.isSafeInteger(sides) || sides < 3) {
    throw new RangeError('A fixed YZ sweep needs slots, at least two rings and at least three sides');
  }
  const verticesPerSlot = rings * sides;
  const vertexCount = slots * verticesPerSlot;
  const indexLimit = indices instanceof Uint16Array ? 0x10000 : 0x100000000;
  if (!(indices instanceof Uint16Array || indices instanceof Uint32Array) || vertexCount > indexLimit ||
    positions.length < 3 * vertexCount || normals.length < 3 * vertexCount ||
    indices.length < slots * (rings - 1) * sides * 6) {
    throw new RangeError('Sweep buffers must cover all vertices and indices');
  }

  const circle = Array.from({ length: sides }, (_, side) => {
    const angle = 2 * Math.PI * side / sides;
    return [Math.cos(angle), Math.sin(angle)];
  });
  let index = 0;
  for (let slot = 0; slot < slots; slot++) {
    for (let ring = 0; ring < rings - 1; ring++) {
      const base = slot * verticesPerSlot + ring * sides;
      for (let side = 0; side < sides; side++) {
        const a = base + side;
        const b = base + (side + 1) % sides;
        indices[index++] = a;
        indices[index++] = b;
        indices[index++] = a + sides;
        indices[index++] = b;
        indices[index++] = b + sides;
        indices[index++] = a + sides;
      }
    }
  }

  function write(slot, centers, radii) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= slots ||
      centers.length < rings || radii.length < rings) {
      throw new RangeError('Sweep write needs a valid slot and one center and radius per ring');
    }
    let offset = slot * verticesPerSlot * 3;
    for (let ring = 0; ring < rings; ring++) {
      const before = Math.max(0, ring - 1);
      const after = Math.min(rings - 1, ring + 1);
      const a = centers[before];
      const b = centers[after];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const dr = radii[after] - radii[before];
      // Regularize the surface normal toward the outward section normal
      // where the sweep becomes nearly tangent to the section plane.
      const outward = dx * dx + Math.max(1e-12, 0.22 * (dx * dx + dy * dy + dz * dz));
      const center = centers[ring];
      const radius = radii[ring];
      for (const [y, z] of circle) {
        positions[offset] = center.x;
        positions[offset + 1] = center.y + radius * y;
        positions[offset + 2] = center.z + radius * z;
        const nx = -dx * (dy * y + dz * z + dr);
        const ny = outward * y;
        const nz = outward * z;
        const inverseLength = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
        normals[offset] = nx * inverseLength;
        normals[offset + 1] = ny * inverseLength;
        normals[offset + 2] = nz * inverseLength;
        offset += 3;
      }
    }
  }

  return { write, sectionY: side => circle[side][0] };
}
