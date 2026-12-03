import React, { useLayoutEffect, useMemo } from 'react';
import { float, instanceIndex, positionView, step, uniform, uv, vec3 } from 'three/tsl';
import { createWaveState, wavesControls } from './waves-controls.js';

export function createWaves({ useComponentBinding, useFrame }) {
  return function Waves({ name: instance, position }) {
    if (typeof instance !== 'string' || !instance.trim()) {
      throw new TypeError('Waves needs a stable name');
    }
    const binding = useComponentBinding(wavesControls, instance);
    const { side, speed } = binding.values;
    const waveState = useMemo(() => createWaveState(uniform(0), side), [binding, side]);
    useLayoutEffect(() => binding.register(waveState), [binding, waveState]);
    const nodes = useMemo(() => {
      const index = float(instanceIndex);
      const column = index.div(side).floor();
      const row = index.mod(side);
      const { phase } = waveState;
      const wave = column.add(phase).mul(0.3).sin().add(row.add(phase).mul(0.5).sin());
      return {
        positionNode: vec3(column.sub(side / 2), wave.mul(0.5), row.sub(side / 2)),
        // The size in r157 is scale * 300 / depth. One world unit here is 100 upstream.
        sizeNode: wave.add(2).mul(60).div(positionView.z.negate().max(0.01)),
        opacityNode: step(uv().sub(0.5).length(), 0.475),
      };
    }, [side, waveState]);
    useFrame((_, dt) => { waveState.phase.value += dt * 6 * speed(); });
    return (
      <sprite name={instance} position={position} count={side * side} frustumCulled={false}>
        <pointsNodeMaterial {...nodes} color={0xffffff} sizeAttenuation={false} alphaTest={0.5}
          transparent={false} alphaToCoverage={false} />
      </sprite>
    );
  };
}
