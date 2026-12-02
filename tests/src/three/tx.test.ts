import { expect, it } from 'vitest';
import { FloatType, LinearFilter, NearestFilter, RedFormat, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three';
import textureHelpers, { createDataTexture, get } from '../../../src/three/tx.js';

it('allocates a distinct typed texture without writing to the named cache', () => {
  const bytes = Uint8Array.from({ length: 16 }, (_, index) => index * 10);
  const options = { id: 'scoped-test', width: 2, height: 2, filter: 'nearest', wrap: 'repeat' };
  const nearest = createDataTexture(bytes, options);
  const linear = createDataTexture(bytes, { ...options, filter: 'linear' });
  try {
    expect(get(options.id)).toBeUndefined();
    expect(nearest).not.toBe(linear);
    expect(nearest.image).toEqual({ data: bytes, width: 2, height: 2 });
    expect(nearest.image.data).toHaveLength(16);
    expect(nearest.type).toBe(UnsignedByteType);
    expect(nearest.format).toBe(RGBAFormat);
    expect(nearest.wrapS).toBe(RepeatWrapping);
    expect(nearest.wrapT).toBe(RepeatWrapping);
    expect(nearest.flipY).toBe(false);
    expect(nearest.minFilter).toBe(NearestFilter);
    expect(nearest.magFilter).toBe(NearestFilter);
    expect(linear.minFilter).toBe(LinearFilter);
    expect(linear.magFilter).toBe(LinearFilter);
  } finally {
    nearest.dispose();
    linear.dispose();
  }
});

it('uses the Float32Array element type and honors explicit row orientation', () => {
  const pixels = new Float32Array([0.25, 0.75]);
  const texture = createDataTexture(pixels, { width: 1, height: 2, flipY: true });
  try {
    expect(texture.image).toEqual({ data: pixels, width: 1, height: 2 });
    expect(texture.type).toBe(FloatType);
    expect(texture.format).toBe(RedFormat);
    expect(texture.flipY).toBe(true);
  } finally {
    texture.dispose();
  }
});

it('keeps the scoped constructor out of the public texture helpers', () => {
  expect(textureHelpers).not.toHaveProperty('createDataTexture');
  expect(textureHelpers.get).toBe(get);
});
