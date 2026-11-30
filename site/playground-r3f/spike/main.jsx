import React, { useLayoutEffect } from 'react';
import { createRoot, extend, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three/webgpu';
import { expression, uv } from 'three/tsl';
import { createSignalFactory } from '../../../src/graph/signal.js';
import { coreTransforms } from '../../../src/tsl/core-transforms.js';
import { compileSignal } from '../../../src/tsl/signal-node.js';
import {
  createBlit, createRenderer, createSignalPass, createTarget, rendererInfo, validateDraw,
} from '../../../src/tsl/renderer.js';

extend(THREE);

async function run() {
  const canvas = document.querySelector('canvas');
  const { width, height } = canvas;
  const forceWebGL = new URL(location.href).searchParams.has('forceWebGL');
  const renderer = await createRenderer(canvas, { forceWebGL });
  renderer.setSize(width, height, false);
  renderer.setClearColor(0, 0);

  function clear(target) {
    renderer.setRenderTarget(target);
    renderer.clear();
  }

  const resolveTexture = output => output.read.texture;
  const slots = Array.from({ length: 4 }, () => ({
    read: createTarget(width, height),
    write: createTarget(width, height),
    setGraph(graph) { this.pass = createSignalPass(graph, factory.registry, resolveTexture); },
  }));
  const [o0, o1, o2, o3] = slots;
  for (const slot of slots) {
    clear(slot.read);
    clear(slot.write);
  }
  renderer.setRenderTarget(null);

  const factory = createSignalFactory(coreTransforms, { defaultOutput: o0 });
  const { solid, src } = factory.generators;
  let pulse = 0;
  solid(() => pulse, 0, 0, 1).out(o1);
  src(o2).out(o3);
  solid(0, 0, 0, 1).layer(src(o2)).blend(src(o0), 0.5).out(o0);

  const sceneSignal = compileSignal(src(o1).toGraph(), factory.registry, {
    resolveTexture, coordinates: uv(),
  });
  const material = new THREE.MeshBasicNodeMaterial({ toneMapped: false });
  material.colorNode = sceneSignal.node.rgb;
  material.opacityNode = sceneSignal.node.a;
  const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 100);
  camera.position.z = 2.6;
  const root = createRoot(canvas);
  const colorSpace = renderer.outputColorSpace;
  const toneMapping = renderer.toneMapping;
  await root.configure({ gl: renderer, frameloop: 'never', camera, size: { width, height } });
  renderer.outputColorSpace = colorSpace;
  renderer.toneMapping = toneMapping;
  let animated = 0;
  const state = await new Promise(resolve => {
    function ConfirmScene() {
      const state = useThree();
      useLayoutEffect(() => { resolve(state); }, [state]);
      useFrame(() => { animated++; }, 1);
      return <mesh material={material}><boxGeometry /></mesh>;
    }
    root.render(<ConfirmScene />);
  });

  const blit = createBlit();
  let count = 0;
  let requestId;
  let afterFrame;
  let rejectFrame;
  let frameInit;
  let running = true;
  let sampling = false;
  function draw() {
    if (!running) return;
    try {
      frameInit?.();
      const frame = { time: count / 60, bpm: 60, width, height };
      for (const slot of slots) {
        if (slot === o2) {
          state.advance(frame.time, false);
          sceneSignal.update(frame);
          clear(slot.write);
          renderer.render(state.scene, state.camera);
        } else {
          slot.pass.draw(renderer, slot.write, frame);
        }
        [slot.read, slot.write] = [slot.write, slot.read];
      }
      blit.draw(renderer, o0.read.texture, null);
      count++;
      pulse = 0;
      afterFrame?.();
    } catch (error) {
      running = false;
      if (rejectFrame) rejectFrame(error);
      else throw error;
    }
    if (running && !sampling) requestId = requestAnimationFrame(draw);
  }

  const nextFrame = (before) => new Promise((resolve, reject) => {
    frameInit = before;
    rejectFrame = reject;
    afterFrame = () => {
      afterFrame = frameInit = rejectFrame = null;
      resolve();
    };
  });

  async function inspect() {
    const result = [];
    if (count < 16) await new Promise(resolve => {
      function warm() {
        if (count >= 16) resolve();
        else requestAnimationFrame(warm);
      }
      warm();
    });
    cancelAnimationFrame(requestId);
    sampling = true;
    const copy = document.createElement('canvas');
    copy.width = copy.height = 1;
    const context = copy.getContext('2d');
    try {
      for (let step = 0; step < 7; step++) {
        const ready = nextFrame(() => { pulse = Number(step === 1); });
        requestId = requestAnimationFrame(draw);
        await ready;
        const pixels = slots.map(({ read }) => renderer.readRenderTargetPixelsAsync(read, 64, 48, 1, 1));
        context.globalCompositeOperation = 'copy';
        context.drawImage(canvas, 64, 48, 1, 1, 0, 0, 1, 1);
        const presented = Array.from(context.getImageData(0, 0, 1, 1).data);
        const targets = (await Promise.all(pixels)).map(data => Array.from(data.subarray(0, 4), THREE.DataUtils.fromHalfFloat));
        result.push({ offset: step - 1, targets, presented });
      }
    } finally {
      sampling = false;
      if (running) requestId = requestAnimationFrame(draw);
    }
    return result;
  }

  // Sample the last good sketch while the GPU checks an invalid node in a separate target.
  async function rejectCue() {
    const original = o0.pass;
    const start = count;
    const scratch = createTarget(width, height);
    const prior = renderer.getRenderTarget();
    factory.setFunction({ name: 'invalid', type: 'src', node: () => expression('triode_undefined_value', 'vec4') });
    const bad = createSignalPass(factory.generators.invalid().toGraph(), factory.registry, resolveTexture);
    let message;
    try {
      await validateDraw(renderer, () => {
        try {
          bad.draw(renderer, scratch, { time: 0, bpm: 60, width, height });
        } finally {
          renderer.setRenderTarget(prior);
        }
      });
      o0.pass = bad;
    } catch (error) {
      message = error.message;
    } finally {
      if (o0.pass !== bad) bad.dispose();
      scratch.dispose();
    }
    await nextFrame();
    return { rejected: Boolean(message), message, samePass: o0.pass === original, advanced: count > start };
  }

  requestId = requestAnimationFrame(draw);
  window.spike = {
    info: { ...rendererInfo(renderer), secure: isSecureContext, hasWebGPU: Boolean(navigator.gpu), three: THREE.REVISION },
    inspect,
    rejectCue,
    counts: () => ({ rendered: count, animated, canvases: document.querySelectorAll('canvas').length }),
    stop: () => { running = false; cancelAnimationFrame(requestId); },
  };
}

run().catch(error => { window.spikeError = String(error.stack ?? error); throw error; });
