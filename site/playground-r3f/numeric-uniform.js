import { uniform } from 'three/tsl';

export function bindNumericUniform(read) {
  const node = uniform(read());
  return {
    node,
    update() { node.value = read(); },
  };
}
