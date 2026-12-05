import React, { useLayoutEffect, useMemo } from 'react';
import { createPortal, createRoot, extend, unmountComponentAtNode, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createMipmappedSampler, ScenePass } from './scene-pass.js';
import { stageCandidateFrame, validateCandidateFrame } from './output-frame.js';
import { createSignalFactory } from '../../src/graph/index.js';
import { createSamples, fieldCoordinates, pathCoordinates, readSamples, segmentCoordinates } from '../../src/lib/drawing-samples.js';
import { warnTransformDeprecation } from '../../src/lib/deprecations.js';
import { prepareOutputGraph, resolveTexture } from '../../src/output.js';
import { createDataTexture } from '../../src/three/tx.js';
import { validateDraw } from '../../src/tsl/renderer.js';
import { createDisplacedMaterial, createHydraMaterial, createMaterialTexture, createSignalDrawing } from '../../src/tsl/scene-material.js';
import { observeSignalNodes } from '../../src/tsl/signal-node.js';
import { cueError, hookNames, liveReads } from './cue-bindings.js';
import { applyMedia, disposeMedia, sourceScope } from './cue-media.js';
import { bindDrawing, bindTrail } from './cue-drawing.js';
import { createCueAdmission } from './cue-admission.js';
import { createHeightSurface } from './cue-deformation.js';
import {
  componentIdentity, createCueParameters, initializeComponentStates, prepareComponentParameters, readComponentParameters,
} from './cue-parameters.js';
import { applyMotion } from './cue-motion.js';
import { createCuePointer } from './cue-pointer.js';
import { circleChildren, createInstanceWriter, placeChildren, stackChildren } from './cue-layout.js';
import { createParticleLinks } from './components/particle-links.jsx';
import { createSuzanneAsset } from './suzanne-asset.js';
import { createTerrainSurface } from './components/terrain-surface.jsx';
import { bindNumericUniform } from './numeric-uniform.js';
import { columnFieldControls } from './components/control-schemas.js';
import { createColumnField, measureColumnField, requireColumnFieldName } from './components/column-field.jsx';
import { planFeedbackSeeds, requireEarlierSeedSource } from './feedback-seed.js';
import { connectWalkCamera } from './walk-camera.js';
import { createWaves } from './waves.jsx';

extend(THREE);

const SceneCandidate = React.createContext(null);

function hasComponentPolicy(candidate, policy) {
  for (const { state } of candidate?.components.values() ?? []) {
    if (state?.[policy]) return true;
  }
  return false;
}

function ManualDraw() {
  useFrame(() => {}, 1);
  return null;
}

class CandidateBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    this.props.fail(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Ready({ ready }) {
  useLayoutEffect(ready, [ready]);
  return null;
}

// The compatible path covers a direct leaf mesh alongside leaf lights.
// The portal owns the staged lights, material, and animation subscriptions.
function compatibleMesh(tree, scene, Spin) {
  const children = tree?.type === React.Fragment ? tree.props.children : tree;
  const roots = Array.isArray(children) ? children : [children];
  const element = roots.find((child) => child?.type === 'mesh');
  const objects = scene.children.filter((child) => !(child.isLight && child.children.length === 0));
  const [source] = objects;
  if (!element || objects.length !== 1 || !source.isMesh || source.children.length) return null;
  const geometry = React.Children.toArray(element.props.children)
    .find((child) => typeof child.type === 'string' && child.type.endsWith('Geometry'));
  const ref = element.props.ref;
  const spins = roots.filter(child => child?.type === Spin);
  if (!geometry || (ref != null && typeof ref !== 'object') || (!ref && !spins.length)) return null;
  if (spins.some(({ props: { target } }) => typeof target === 'string'
    ? target !== source.name
    : !ref || target !== ref)) return null;
  return {
    source,
    ref,
    identity: JSON.stringify([element.key, element.props.args, geometry.type, geometry.props.args]),
    rotation: JSON.stringify(element.props.rotation),
  };
}

function copyMesh(target, source) {
  target.copy(source, false);
  target.rotation.copy(source.rotation);
  target.onBeforeRender = source.onBeforeRender;
  target.onAfterRender = source.onAfterRender;
}

function prepareVisibleScene(candidate, previous, Spin) {
  const mesh = compatibleMesh(candidate.tree, candidate.scene, Spin);
  if (!mesh) return () => {};
  const previousMesh = previous?.mesh;
  const compatible = previousMesh?.identity === mesh.identity;
  const visible = compatible ? previousMesh.visible : mesh.source.clone(false);
  const saved = compatible ? visible.clone(false) : null;
  if (saved) copyMesh(saved, visible);
  try {
    copyMesh(visible, mesh.source);
    if (compatible && previousMesh.rotation === mesh.rotation) visible.rotation.copy(saved.rotation);
  } catch (error) {
    if (saved) copyMesh(visible, saved);
    throw error;
  }
  candidate.scene.remove(mesh.source);
  candidate.scene.add(visible);
  candidate.mesh = { ...mesh, visible };
  if (mesh.ref) mesh.ref.current = visible;
  return () => {
    candidate.scene.remove(visible);
    candidate.scene.add(mesh.source);
    candidate.mesh = undefined;
    if (mesh.ref) mesh.ref.current = mesh.source;
    if (saved) {
      copyMesh(visible, saved);
      previous.scene.add(visible);
    }
  };
}

export async function createSceneHost(runtime, onError) {
  const { renderer } = runtime;
  const root = createRoot(runtime.canvas);
  const { toneMapping, outputColorSpace } = renderer;
  const colorManagement = THREE.ColorManagement.enabled;
  const { width, height } = runtime;
  await root.configure({
    gl: renderer,
    frameloop: 'never',
    size: { width, height, top: 0, left: 0 },
    dpr: renderer.getPixelRatio(),
  });
  renderer.toneMapping = toneMapping;
  renderer.outputColorSpace = outputColorSpace;
  THREE.ColorManagement.enabled = colorManagement;

  const mounted = new Map();
  const committed = new Map();
  const outputProducers = new Map();
  let inspectedOutput;
  let inspectionEpoch = 0;
  const presetOwners = new Map();
  const disjointPresetSwitches = new Map(runtime.o.map(output => [output, new Map()]));
  const historyEntries = new Map();
  const cameras = new Map();
  let store;
  let generation = 0;
  let publication = 0;
  let historyVersion = 0;
  let stageSizeVersion = 0;
  let deferredControlsDelta = 0;
  let feedbackSources = new Map();
  const admissions = createCueAdmission();
  const liveParameters = createCueParameters();
  const TerrainSurface = createTerrainSurface({ useComponentParameters, useFrame: useCueFrame, DisplacedMaterial });
  const ColumnField = createColumnField({ Instances, useComponentParameters });
  const Waves = createWaves({ useComponentBinding, useFrame: useCueFrame });
  const pointer = createCuePointer(renderer.domElement);
  const writeInstances = createInstanceWriter();
  const ParticleLinks = createParticleLinks(useCueFrame);
  const suzanneAsset = createSuzanneAsset();
  const waiting = new Set();
  const sourceOwners = new Map();
  const textureOwners = new Map();
  const scopedDataTextures = new WeakMap();
  const cueTargets = new WeakSet();
  const functionTextures = new WeakMap();
  let disposed = false;
  let drawingJob = null;
  let walkInput;

  function mount() {
    store = root.render(
      <>
        <ManualDraw />
        {[...mounted.values()].map((candidate) => (
          <React.Fragment key={candidate.id}>
            {createPortal(
              <CandidateBoundary fail={candidate.fail}>
                <SceneCandidate.Provider value={candidate}>
                  {candidate.tree}
                  <Ready ready={candidate.ready} />
                </SceneCandidate.Provider>
              </CandidateBoundary>,
              candidate.scene,
              { camera: candidate.camera },
            )}
          </React.Fragment>
        ))}
      </>,
    );
  }
  mount();

  function setCandidateActive(candidate, active) {
    candidate.active = active;
    for (const effect of candidate.liveEffects) effect(active);
  }

  function remove(candidate) {
    if (candidate.mesh) {
      candidate.scene.remove(candidate.mesh.visible);
      candidate.scene.add(candidate.mesh.source);
    }
    setCandidateActive(candidate, false);
    mounted.delete(candidate.id);
    candidate.components.clear();
    candidate.fail(new Error('Scene was retired'));
    mount();
  }

  function getCamera(output) {
    if (!cameras.has(output)) {
      const camera = new THREE.PerspectiveCamera(50, runtime.width / runtime.height, 0.1, 1000);
      camera.position.set(0, 0, 2.6);
      camera.lookAt(0, 0, 0);
      cameras.set(output, { camera, controls: null });
    }
    return cameras.get(output);
  }

  function sizeCamera(camera, width, height) {
    const aspect = width / height;
    if (camera.isOrthographicCamera) {
      const mode = camera.userData.orthographic;
      const viewAspect = mode === 'viewport' ? window.innerWidth / window.innerHeight : mode === 'texture' ? 1 : aspect;
      camera.left = mode === 'pixels' ? -width / 2 : -Math.max(1, viewAspect);
      camera.right = -camera.left;
      camera.bottom = mode === 'pixels' ? -height / 2 : -Math.max(1, 1 / viewAspect);
      camera.top = -camera.bottom;
    } else {
      camera.aspect = aspect;
    }
    camera.updateProjectionMatrix();
  }

  function positionSceneCamera(camera, options) {
    camera.position.fromArray(options.cameraPosition ?? [0, 0, options.orthographic ? 1 : 2.6]);
    camera.lookAt(0, 0, 0);
  }

  function newSceneCamera(projection, { fov, near, far }) {
    const camera = projection
      ? new THREE.OrthographicCamera(-1, 1, 1, -1, near, far)
      : new THREE.PerspectiveCamera(fov, runtime.width / runtime.height, near, far);
    camera.userData.orthographic = projection;
    return camera;
  }

  function applyCandidateLens(camera, lens, changes) {
    camera.near = lens.near;
    camera.far = lens.far;
    if (camera.isPerspectiveCamera) camera.fov = lens.fov;
    if (lens.zoom !== undefined) camera.zoom = lens.zoom;
    for (const [field, value] of changes ?? []) {
      if (value?.isVector3 || value?.isQuaternion) camera[field].copy(value);
      else if (field === 'view' && value) camera.view = { ...value };
      else camera[field] = value;
    }
    camera.updateProjectionMatrix();
  }

  function syncCandidatePose(candidate) {
    const staged = candidate.camera;
    const { near, far, fov } = staged;
    staged.copy(getCamera(candidate.output).camera, false);
    applyCandidateLens(staged, { near, far, fov, zoom: candidate.authoredZoom }, candidate.cameraChanges);
  }

  function recordCameraChanges(candidate, before) {
    // Preserve camera edits made by the trial callback, including one-time edits.
    const fields = [
      'position', 'quaternion', 'scale', 'up', 'near', 'far', 'zoom', 'view',
      'fov', 'aspect', 'focus', 'filmGauge', 'filmOffset', 'left', 'right', 'top', 'bottom',
    ];
    for (const field of fields) {
      const value = candidate.camera[field];
      const original = before[field];
      let same = value?.equals ? value.equals(original) : Object.is(value, original);
      if (field === 'view' && value && original) {
        const keys = Object.keys(value);
        same = keys.length === Object.keys(original).length && keys.every(key => value[key] === original[key]);
      }
      if (!same) {
        let saved = value;
        if (value?.clone) saved = value.clone();
        else if (field === 'view' && value) saved = { ...value };
        candidate.cameraChanges ??= new Map();
        candidate.cameraChanges.set(field, saved);
      }
    }
  }

  function prepareScene(tree, output, options, job) {
    const { camera: hostCamera, retired } = getCamera(output);
    const projection = options.orthographic || false;
    const { fov = 50, near = 0.1, far = projection ? 100 : 1000 } = options;
    const replaceCamera = retired || projection !== (hostCamera.userData.orthographic ?? false);
    const changeLens = hostCamera.near !== near || hostCamera.far !== far
      || (!projection && hostCamera.fov !== fov);
    const candidate = {
      id: ++generation,
      tree,
      scene: new THREE.Scene(),
      camera: replaceCamera ? newSceneCamera(projection, { fov, near, far }) : hostCamera.clone(),
      output,
      options,
      order: job.order,
      paramScope: job.paramScope,
      components: new Map(),
      callbacks: new Set(),
      liveEffects: new Set(),
      active: false,
    };
    const published = committed.get(output);
    const legacy = job.paramScope && job.preset?.legacySceneState?.(options, output);
    if (legacy) {
      const identity = componentIdentity(output, legacy.schema, legacy.name);
      legacy.validate(published?.components.get(identity)?.state);
      prepareComponentParameters(candidate.components, output, legacy.schema, legacy.name).register(legacy.state);
    }
    const previous = published?.options;
    const previousPosition = previous?.cameraPosition;
    // A baked scene always uses the authored camera instead of a previous orbit.
    const resetZoom = replaceCamera || options.staticScene || options.cameraZoom !== previous?.cameraZoom;
    candidate.camera.userData.orthographic = projection;
    candidate.replaceCamera = replaceCamera;
    candidate.changeLens = changeLens || resetZoom;
    candidate.camera.near = near;
    candidate.camera.far = far;
    if (!projection) candidate.camera.fov = fov;
    candidate.moveCamera = replaceCamera || options.staticScene
      || options.cameraPosition?.some((value, i) => value !== previousPosition?.[i]);
    if (candidate.moveCamera) positionSceneCamera(candidate.camera, options);
    if (resetZoom) candidate.camera.zoom = candidate.authoredZoom = options.cameraZoom ?? 1;
    sizeCamera(candidate.camera, runtime.width, runtime.height);
    candidate.pass = new ScenePass(candidate.scene, candidate.camera, options);
    candidate.acknowledged = new Promise((resolve, reject) => {
      candidate.fail = (cause) => {
        const error = cueError(cause, 'JSX');
        candidate.error = error;
        if (candidate.active) {
          candidate.pass.enabled = false;
          disconnectWalkCamera(candidate);
          onError(error);
        } else {
          reject(error);
        }
      };
      candidate.ready = () => resolve();
    });
    const { components } = candidate;
    const { params, componentOverrides } = job;
    candidate.prepareComponent = (schema, instance, defaults) =>
      prepareComponentParameters(components, output, schema, instance, params, componentOverrides, defaults);
    const graph = Object.assign(prepareOutputGraph([candidate.pass]), {
      candidate, components, textures: new Set(), functionReaders: new Set(),
    });
    candidate.observeSignal = (signal, registry) => {
      if (!job.finished) watchSignalTextures(job, signal, registry, graph.textures, graph.functionReaders);
    };
    setGraph(job, output, graph);
    return candidate;
  }

  function useComponentBinding(schema, instance, inputs = {}, defaults) {
    const candidate = React.useContext(SceneCandidate);
    for (const [name, output] of Object.entries(inputs)) {
      if (!runtime.o.includes(output) || output === candidate.output) {
        throw new TypeError('Expected a separate Triode output for terrain ' + name);
      }
    }
    return useMemo(() => candidate.prepareComponent(schema, instance, defaults),
      [candidate, schema, instance, defaults]);
  }

  function useComponentParameters(schema, instance, inputs, defaults) {
    const binding = useComponentBinding(schema, instance, inputs, defaults);
    useLayoutEffect(binding.register, [binding]);
    return binding.values;
  }

  function useCueFrame(callback) {
    const candidate = React.useContext(SceneCandidate);
    const getState = useThree((state) => state.get);
    useLayoutEffect(() => {
      const runTrial = (delta) => callback(getState(), delta);
      candidate.callbacks.add(runTrial);
      return () => candidate.callbacks.delete(runTrial);
    }, [callback, getState]);
    useFrame((state, delta, frame) => {
      if (!candidate.active || candidate.error) return;
      try {
        // A portal keeps its initial camera when publication reuses the visible one.
        const liveState = state.camera === candidate.camera ? state : { ...state, camera: candidate.camera };
        callback(liveState, delta, frame);
      } catch (cause) {
        const error = cueError(cause, 'Animation');
        candidate.error = error;
        candidate.pass.enabled = false;
        disconnectWalkCamera(candidate);
        onError(error);
      }
    });
  }

  const valueOf = (value) => typeof value === 'function' ? value() : value;

  function useHeightSurface(ref, speed = 1) {
    const candidate = React.useContext(SceneCandidate);
    useLayoutEffect(() => {
      if (candidate.heightSurface) throw new Error('Expected one height surface per scene');
      const { geometry } = ref.current;
      const position = geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
      const surface = createHeightSurface(position,
        error => {
          if (candidate.active) outputProducers.delete(candidate.output);
          onError(cueError(error, 'Deformation'));
        },
        rule => { if (candidate.active) liveParameters.recoverDeformation(candidate.output, rule); });
      candidate.heightSurface = surface;
      return () => { candidate.heightSurface = undefined; };
    }, [candidate, ref]);
    useCueFrame((_, dt) => {
      const rate = valueOf(speed);
      if (!Number.isFinite(rate)) throw new TypeError('Expected a finite wave speed');
      candidate.heightSurface.advance(candidate.active ? dt * rate * 10 : 0);
    });
  }

  function disconnectWalkCamera(candidate) {
    if (walkInput?.candidate !== candidate) return;
    walkInput.input.dispose();
    walkInput = undefined;
  }

  function WalkCamera({ speed = 5 }) {
    const candidate = React.useContext(SceneCandidate);
    useLayoutEffect(() => {
      if (candidate.walkCamera) throw new Error('Expected one WalkCamera per scene');
      const release = active => { if (!active) disconnectWalkCamera(candidate); };
      candidate.walkCamera = true;
      candidate.liveEffects.add(release);
      return () => {
        candidate.walkCamera = false;
        candidate.liveEffects.delete(release);
        disconnectWalkCamera(candidate);
      };
    }, [candidate]);
    useCueFrame(({ camera }, dt) => {
      const rate = valueOf(speed);
      if (!Number.isFinite(rate)) throw new TypeError('Expected a finite move speed');
      if (!candidate.active) {
        if (candidate.moveCamera || !committed.get(candidate.output)?.walkCamera) {
          camera.lookAt(camera.position.x, camera.position.y, camera.position.z - 1);
        }
        return;
      }
      if (runtime.output !== candidate.output || runtime.isRenderingAll) {
        disconnectWalkCamera(candidate);
        return;
      }
      if (walkInput?.candidate !== candidate) {
        if (walkInput) disconnectWalkCamera(walkInput.candidate);
        walkInput = { candidate, input: connectWalkCamera(renderer.domElement, camera) };
      }
      walkInput.input.move(dt, rate);
    });
    return null;
  }

  function Spin({ target, x = 0, y = 0, z = 0 }) {
    const candidate = React.useContext(SceneCandidate);
    useCueFrame((_, dt) => {
      let object;
      if (typeof target === 'string') {
        if (!target.trim()) throw new Error('Spin target name must be non-empty');
        const matches = candidate.scene.getObjectsByProperty('name', target);
        if (!matches.length) throw new Error('Spin target not found: ' + JSON.stringify(target));
        if (matches.length > 1) throw new Error('Spin target name is ambiguous: ' + JSON.stringify(target));
        [object] = matches;
      } else {
        object = target.current;
      }
      if (!object) return;
      object.rotation.x += valueOf(x) * dt;
      object.rotation.y += valueOf(y) * dt;
      object.rotation.z += valueOf(z) * dt;
    });
    return null;
  }

  function Motion({ children, name, ...props }) {
    const group = React.useRef(null);
    const phase = React.useRef({ x: 0, y: 0 });
    const candidate = React.useContext(SceneCandidate);
    const apply = (time, dt) => applyMotion(group.current, phase.current, props, time, dt);
    useCueFrame(({ clock }, dt) => apply(clock.elapsedTime, dt));

    useLayoutEffect(() => {
      // Only a unique top-level Motion can inherit a previous cue's spin.
      const roots = React.Children.toArray(candidate.tree?.type === React.Fragment
        ? candidate.tree.props.children : candidate.tree);
      const wrappers = roots.filter(root => root.type === Motion);
      if (wrappers.length !== 1 || wrappers[0].props.children !== children || group.current.parent !== candidate.scene) return;
      const child = React.isValidElement(children) ? children : null;
      if (!child) return;
      const slot = {
        wrapperKey: wrappers[0].key, childKey: child.key, childType: child.type, phase: phase.current, apply,
      };
      candidate.motion = slot;
      return () => { if (candidate.motion === slot) candidate.motion = null; };
    }, [candidate, children, apply]);
    return <group name={name} ref={group}>{children}</group>;
  }

  function PointerFollow({ height = 0, scale = 0.01 }) {
    const candidate = React.useContext(SceneCandidate);
    useLayoutEffect(() => {
      let connected = false;
      const connect = (active) => {
        if (connected === active) return;
        if (active) pointer.acquire();
        else pointer.release();
        connected = active;
      };
      candidate.liveEffects.add(connect);
      connect(candidate.active);
      return () => {
        candidate.liveEffects.delete(connect);
        connect(false);
      };
    }, [candidate]);
    useCueFrame(({ camera }, dt) => {
      const ease = 1 - Math.pow(0.95, dt * 60);
      const sensitivity = valueOf(scale);
      camera.position.x += (pointer.offset.x * sensitivity - camera.position.x) * ease;
      camera.position.y += (valueOf(height) + pointer.offset.y * sensitivity - camera.position.y) * ease;
      camera.lookAt(0, 0, 0);
    });
    return null;
  }

  function usePlacementGroup(ref) {
    const group = React.useRef(null);
    React.useImperativeHandle(ref, () => group.current, []);
    return group;
  }

  function Stack({ gap = 0, children, ref, ...props }) {
    const group = usePlacementGroup(ref);
    useLayoutEffect(() => stackChildren(group.current, gap), [children, gap]);
    return <group {...props} ref={group}>{children}</group>;
  }

  function Circle({ radius = 1, children, ref, ...props }) {
    const group = usePlacementGroup(ref);
    useLayoutEffect(() => circleChildren(group.current, radius), [children, radius]);
    return <group {...props} ref={group}>{children}</group>;
  }

  function Place({ position, bounds, children, ref, ...props }) {
    const group = usePlacementGroup(ref);
    useCueFrame(({ clock }) => placeChildren(group.current, position, clock.elapsedTime, bounds));
    return <group {...props} ref={group}>{children}</group>;
  }

  function InstanceAnimation({ mesh, animate, update }) {
    useCueFrame((_, delta) => {
      if (mesh.current) update(animate(mesh.current, delta));
    });
    return null;
  }

  function Instances({ count, capacity = count, pose, animate, children, ref, ...props }) {
    const mesh = React.useRef(null);
    function update(frame) {
      const current = mesh.current;
      writeInstances(current, count, (instance, i) => pose(instance, i, current, frame));
      if (current?.instanceColor) current.instanceColor.needsUpdate = true;
    }
    useLayoutEffect(() => {
      if (!animate) update();
    }, [animate, capacity, children, count, pose]);
    React.useImperativeHandle(ref, () => mesh.current, [capacity]);
    return <instancedMesh {...props} ref={mesh} args={[undefined, undefined, capacity]}>
      {children}
      {animate && <InstanceAnimation mesh={mesh} animate={animate} update={update} />}
    </instancedMesh>;
  }

  function useSceneResource(pass, resource, sampler) {
    useLayoutEffect(() => {
      const update = (renderer, frame, view) => {
        sampler?.update(renderer, view);
        resource.update(frame, view);
      };
      pass.prepare.add(update);
      return () => {
        pass.prepare.delete(update);
        if (resource.dispose) resource.dispose();
        else resource.material.dispose();
        sampler?.dispose();
      };
    }, [pass, resource, sampler]);
  }

  function TriodeMaterial({ signal, lighting, mipmappedSource }) {
    const candidate = React.useContext(SceneCandidate);
    const { pass, output } = candidate;
    const sampler = useMemo(() => mipmappedSource && createMipmappedSampler(mipmappedSource), [mipmappedSource]);
    const resource = useMemo(() => createHydraMaterial(
      runtime, sampler ? runtime.generator.generators.src(sampler.texture) : signal,
      { lighting, output, observeSignal: candidate.observeSignal },
    ), [signal, lighting, sampler, output, candidate]);
    useLayoutEffect(() => {
      if (sampler) resource.material.userData.mipmappedTexture = sampler.texture;
    }, [resource, sampler]);
    useSceneResource(pass, resource, sampler);
    return <primitive object={resource.material} attach="material" />;
  }

  function useDrawing(kind, input, { closed, shape, size, sizeScale, depthTest } = {}) {
    const candidate = React.useContext(SceneCandidate);
    const { pass, output } = candidate;
    const resource = useMemo(() => createSignalDrawing(runtime, kind, input, {
      closed, shape, size, sizeScale, output, depthTest,
      observeSignal: candidate.observeSignal,
    }), [candidate, kind, input, closed, shape, size, sizeScale, depthTest, output]);
    useSceneResource(pass, resource);
    return resource.object;
  }

  function PointField({ source, width, height, position, color, shape, size, sizeScale, depthTest }) {
    const input = useMemo(() => source === undefined
      ? { coordinates: fieldCoordinates(width, height), position, color }
      : readSamples(source), [source, width, height, position, color]);
    const object = useDrawing('points', input, { shape, size, sizeScale, depthTest });
    return <primitive object={object} />;
  }

  function Path({ source, count, position, color, closed }) {
    const input = useMemo(() => source === undefined
      ? { coordinates: pathCoordinates(count, !closed), position, color }
      : readSamples(source), [source, count, position, color, closed]);
    const object = useDrawing('path', input, { closed });
    return <primitive object={object} />;
  }

  function Segments({ columns, rows, position, color }) {
    const input = useMemo(() => ({ coordinates: segmentCoordinates(columns, rows), position, color }),
      [columns, rows, position, color]);
    const object = useDrawing('segments', input);
    return <primitive object={object} />;
  }

  function DisplacedMaterial({ source, amount, wireframe, color, colorSource = color, flatShading }) {
    const { pass } = React.useContext(SceneCandidate);
    const resource = useMemo(() => createDisplacedMaterial(source, amount, wireframe, colorSource, flatShading),
      [source, amount, wireframe, colorSource, flatShading]);
    useSceneResource(pass, resource);
    return <primitive object={resource.material} attach="material" />;
  }

  function useOutputTexture(source, { flipY } = {}) {
    if (!runtime.o.includes(source)) throw new TypeError('Expected a Triode texture output');
    const { pass } = React.useContext(SceneCandidate);
    const { node, update } = useMemo(() => createMaterialTexture(source, { flipY }), [source, flipY]);
    useLayoutEffect(() => {
      // Resolve the texture just before drawing, when the pass can see trial history.
      const read = (_renderer, frame, view) => update(frame, view);
      pass.prepare.add(read);
      return () => { pass.prepare.delete(read); };
    }, [pass, update]);
    return node;
  }

  function HeightShadows({ source, light }) {
    const previous = React.useRef();
    useCueFrame(() => {
      const shadow = light.current?.shadow;
      const passes = source.passes;
      if (!shadow || passes === previous.current) return;
      previous.current = passes;
      shadow.autoUpdate = !(passes.length === 1 && passes[0].staticTexture);
      if (!shadow.autoUpdate) shadow.needsUpdate = true;
    });
    return null;
  }

  function discardGraph(graph) {
    if (graph.candidate && mounted.has(graph.candidate.id)) remove(graph.candidate);
    graph.components?.clear();
    graph.dispose();
  }

  function setGraph(job, output, graph) {
    const previous = job.graphs.get(output);
    if (previous) discardGraph(previous);
    job.graphs.set(output, graph);
    if (job.findProducer) job.producers.set(output, job.findProducer(output.label));
  }

  function holdDataTexture(job, texture, readers) {
    if (!scopedDataTextures.has(texture)) return;
    if (!scopedDataTextures.get(texture)) throw new Error('Data texture has retired. Create it in the producer cue.');
    job.provisionalTextures.add(texture);
    readers?.add(texture);
  }

  function holdRenderTarget(job, target) {
    job.targets.add(target);
    job.provisionalTextures.add(target);
  }

  function readFunctionTextures(job, { readBindings, literalContainers }, readers) {
    let visitNode;
    for (const [read, path, inspectNode] of readBindings ?? []) {
      let value;
      try { value = read(); }
      catch (error) {
        // A callback may close over a binding initialized later in the cue.
        if (error instanceof ReferenceError) continue;
        throw error;
      }
      for (const [index, key] of (path ?? []).entries()) {
        if (scopedDataTextures.has(value)) break;
        // A nested member may have been replaced with an arbitrary object since the literal was created.
        if (value === null || typeof value !== 'object' || (index && !literalContainers?.includes(value))) {
          value = undefined;
          break;
        }
        value = Object.getOwnPropertyDescriptor(value, key)?.value;
      }
      holdDataTexture(job, value, readers);
      if (inspectNode && (!path || literalContainers?.includes(value)) && value instanceof THREE.Node) {
        visitNode ??= readTextureNodes(job, readers);
        visitNode(value);
      }
    }
  }

  function holdSignalTextures(job, graph, registry, readers) {
    for (const { name, inputs } of graph.operations) {
      const resources = functionTextures.get(registry.get(name)?.node);
      if (resources) {
        for (const target of resources.targets) holdRenderTarget(job, target);
        for (const texture of resources.dataTextures) holdDataTexture(job, texture);
        readFunctionTextures(job, resources);
      }
      for (const { value } of inputs) {
        if (value.kind === 'signal') holdSignalTextures(job, value.graph, registry, readers);
        if (value.kind === 'texture') holdDataTexture(job, resolveTexture(value.reference), readers);
      }
    }
  }

  function readTextureNodes(job, readers) {
    const visited = new Set();
    function visitAttribute(attribute) {
      if (attribute?.isTexture) holdDataTexture(job, attribute, readers);
      if (!attribute?.isNode || visited.has(attribute)) return false;
      visited.add(attribute);
      if (attribute.isTextureNode) holdDataTexture(job, attribute.value, readers);
      let lazy = Boolean(attribute.isShaderCallNodeInternal);
      for (const child of attribute.getChildren()) lazy = visitAttribute(child) || lazy;
      return lazy;
    }
    return visitAttribute;
  }

  function watchSignalTextures(job, signal, registry, readers, functionReaders) {
    holdSignalTextures(job, signal, registry, readers);
    const visit = readTextureNodes(job, readers);
    observeSignalNodes(signal, (definition, node) => {
      const resources = functionTextures.get(definition.node);
      // TSL functions run their JavaScript setup later. Their node tree can omit closed-over textures here.
      if (resources && visit(node) && functionReaders) {
        readFunctionTextures(job, resources, readers);
        functionReaders.add(resources);
      }
    });
  }

  function holdSceneTextures(job, graph) {
    const visited = new Set();
    const visitAttribute = readTextureNodes(job, graph.textures);
    const visitMaterial = (material) => {
      if (!material || visited.has(material)) return;
      visited.add(material);
      Object.values(material).forEach(visitAttribute);
    };
    const { scene } = graph.candidate;
    for (const value of [scene.background, scene.environment, scene.backgroundNode, scene.environmentNode]) {
      visitAttribute(value);
    }
    visitMaterial(scene.overrideMaterial);
    scene.traverse((object) => {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.forEach(visitMaterial);
    });
  }

  function createCueScope(job, lease) {
    const scope = Object.assign(Object.create(null), {
      React, THREE, TSL, ref: React.createRef, useFrame: useCueFrame,
      TriodeMaterial, PointField, Path, Segments, DisplacedMaterial,
      useOutputTexture, HeightShadows, TerrainSurface, ColumnField, Waves, bindNumericUniform,
      Spin, PointerFollow, Stack, Circle, Place, Instances, ParticleLinks, writeInstances, samples: createSamples,
    });
    function claim(destination) {
      lease.claim(destination);
      if (job.finished || !job.evaluating) throw new Error('Managed writes require a new cue');
    }
    scope.Motion = Motion;
    scope.columnFieldLayout = ({ name, layout, defaults }, output = runtime.o[0]) => {
      requireColumnFieldName(name);
      if (!runtime.o.includes(output)) throw new TypeError('Expected a Triode column field output');
      const controls = readComponentParameters(output, columnFieldControls, name, job.params, job.componentOverrides, defaults);
      return measureColumnField(layout, controls);
    };
    scope.liveParam = (name, output = runtime.o[0]) => {
      if (!runtime.o.includes(output)) throw new TypeError('Expected a Triode parameter output');
      claim(output.label);
      return liveParameters.declare(job, output, name, job.params ?? scope.params);
    };
    Object.assign(scope, { WalkCamera, useHeightSurface });
    scope.deformHeight = (rule) => {
      if (typeof rule !== 'function') throw new TypeError('Expected a height callback');
      return {
        out(output = runtime.o[0]) {
          if (!runtime.o.includes(output)) throw new TypeError('Expected a Triode deformation output');
          claim(output.label);
          job.heightRules.set(output, rule);
          if (job.findProducer) job.producers.set(output, job.findProducer(output.label));
        },
      };
    };
    scope.dataTexture = (data, options) => {
      lease.signal.throwIfAborted();
      if (!job.evaluating) throw new Error('Data textures must be created during cue evaluation');
      const texture = createDataTexture(data, options);
      scopedDataTextures.set(texture, true);
      holdDataTexture(job, texture);
      return texture;
    };
    scope.suzanne = () => {
      lease.signal.throwIfAborted();
      if (!job.evaluating) throw new Error('Suzanne must be loaded during cue evaluation');
      const ready = suzanneAsset.acquire(job).then(geometry => {
        lease.signal.throwIfAborted();
        return geometry;
      });
      ready.catch(() => {});
      return ready;
    };
    const registry = createSignalFactory(runtime.generator.registry.values(), {
      defaultOutput: runtime.o[0],
      onTransform: method => warnTransformDeprecation(runtime, method),
      changeListener: ({ type, method, synth }) => {
        if (type === 'add') scope[method] = synth.generators[method];
      },
      observeStep(definition, inputs) {
        if (job.finished) return;
        const resources = functionTextures.get(definition.node);
        if (resources) {
          for (const target of resources.targets) holdRenderTarget(job, target);
          for (const texture of resources.dataTextures) holdDataTexture(job, texture);
          readFunctionTextures(job, resources);
        }
        // A chain may outlive its input's published owner while evaluation awaits.
        for (const input of inputs) {
          if (!input?.isTexture) continue;
          if (cueTargets.has(input.renderTarget)) holdRenderTarget(job, input.renderTarget);
          holdDataTexture(job, input);
        }
      },
      outputPolicy: {
        out(chain, output, { seedFrom, staticTexture, ...settings }) {
          lease.signal.throwIfAborted();
          if (!runtime.o.includes(output)) throw new TypeError('Expected a Triode output');
          claim(output.label);
          if (settings.renderTarget) throw new Error('Cue contains an unmanaged render target or scene');
          if (seedFrom !== undefined) {
            requireEarlierSeedSource(runtime.o, output, seedFrom);
            const previousSeed = job.graphs.get(output)?.seedFrom;
            if (settings.viewport || (previousSeed && previousSeed !== seedFrom)) {
              throw new Error('Feedback seeding requires one source and the whole output');
            }
          }
          const signal = chain.toGraph();
          const textures = new Set();
          const functionReaders = new Set();
          watchSignalTextures(job, signal, chain.factory.registry, textures, functionReaders);
          const graph = output.prepareGraph(signal, settings, chain.factory.registry);
          if (staticTexture === true) for (const pass of graph.passes) pass.staticTexture = true;
          setGraph(job, output, Object.assign(graph, { textures, functionReaders, seedFrom }));
        },
        tex(chain, output, settings) {
          lease.signal.throwIfAborted();
          if (!job.evaluating) throw new Error('Cue textures must be created during evaluation');
          const { fbo, render, stop, disposePrev, renderTarget, autoClear, viewport, ...textureOptions } = settings;
          if (!runtime.o.includes(output)) throw new TypeError('Expected a Triode texture output');
          if (renderTarget || render || stop) {
            throw new Error('Cue textures render offscreen. Use out() to update an output.');
          }
          const graph = chain.toGraph();
          watchSignalTextures(job, graph, chain.factory.registry);
          const target = output.createFbo({ ...textureOptions, ...fbo });
          cueTargets.add(target);
          holdRenderTarget(job, target);
          const validation = validateDraw(renderer, () => {
            output.renderTexture(graph, {
              autoClear, viewport, renderTarget: target, render: false, stop: false, disposePrev: false,
            }, chain.factory.registry);
          });
          validation.catch(() => {});
          job.textureChecks.push(validation);
          return target.texture;
        },
      },
    });
    for (const name of [...liveReads, ...hookNames]) {
      Object.defineProperty(scope, name, {
        get: () => job.hooks.has(name) ? job.hooks.get(name) : runtime.synth[name],
        ...(hookNames.includes(name) ? { set: (value) => {
          claim(name);
          if (['speed', 'bpm', 'fps'].includes(name)) {
            if (value != null && !Number.isFinite(value)) throw new TypeError(name + ' must be a number');
          } else if (typeof value !== 'function') {
            throw new TypeError(name + ' must be a function');
          }
          job.hooks.set(name, value);
        } } : {}),
      });
    }
    scope.onFrame = (callback) => { scope.update = (dt) => callback(dt, runtime.synth.time); };
    scope.screencap = () => {
      claim('capture');
      job.capture = true;
    };
    scope.vidRecorder = Object.fromEntries(['start', 'stop'].map((action) => [
      action, () => {
        claim('capture');
        if (job.record) throw new Error('Use a separate cue for each recording action');
        job.record = action;
      },
    ]));
    scope.setFunction = (definition, readBindings, literalContainers) => {
      claim('registry');
      const { name, node } = definition;
      if (typeof node !== 'function') {
        throw new TypeError('setFunction requires a TSL node callback. Open GLSL sketches in the archive.');
      }
      if (!/^[a-zA-Z_$][\w$]*$/.test(name) || name in Object.prototype) {
        throw new Error('Expected a valid cue function name');
      }
      if (Object.hasOwn(scope, name) && !Object.hasOwn(registry.generators, name)) {
        throw new Error('Reserved cue binding: ' + name);
      }
      for (const target of functionTextures.get(node)?.targets ?? []) holdRenderTarget(job, target);
      const registered = { ...definition, node: (...args) => node(...args) };
      const resources = {
        targets: job.targets, dataTextures: new Set(), readBindings: Array.isArray(readBindings) ? readBindings : null,
        literalContainers: Array.isArray(literalContainers) ? literalContainers : null,
      };
      readFunctionTextures(job, resources);
      functionTextures.set(registered.node, resources);
      job.functionRegistrations.add(resources);
      registry.setFunction(registered);
      job.functions.set(name, registered);
    };
    for (const slot of runtime.o) scope[slot.label] = slot;
    for (const slot of runtime.s) {
      scope[slot.label] = sourceScope(slot, (prepare) => {
        claim(slot.label);
        const previous = job.media.get(slot);
        previous?.controller.abort(new Error('Source was replaced in this cue'));
        const controller = new AbortController();
        const signal = AbortSignal.any([lease.signal, controller.signal, job.lifetime.signal]);
        const pending = Promise.resolve().then(() => {
          signal.throwIfAborted();
          return prepare(signal);
        }).then((resource) => {
          if (signal.aborted) disposeMedia(resource);
          signal.throwIfAborted();
          return resource;
        }).catch((cause) => { throw cueError(cause, 'Media'); });
        pending.catch(() => {});
        if (previous) previous.pending.then(disposeMedia, () => {});
        job.media.set(slot, { controller, pending });
        const ready = pending.then(() => undefined);
        ready.catch(() => {});
        return ready;
      }, error => onError(cueError(error, 'Media')));
    }
    scope.renderScene = (tree, output = runtime.o[0], options = {}) => {
      if (!runtime.o.includes(output)) throw new Error('Expected a Triode scene output');
      claim(output.label);
      prepareScene(tree, output, options, job);
    };
    bindDrawing(scope, runtime.o, (kind, props, output) => {
      const Drawing = kind === 'path' ? Path : PointField;
      scope.renderScene(<Drawing {...props} />, output, { orthographic: 'viewport' });
    });
    scope.render = (output) => {
      claim('display');
      if (output !== undefined && !runtime.o.includes(output)) throw new Error('Expected a Triode display output');
      job.display = { output };
    };
    bindTrail(scope, runtime.o, (output, sample) => {
      const [pass] = job.graphs.get(output).passes;
      // Sample before the shader's dynamic-input fallback can swallow a staged error.
      pass.beforeDraw = frame => sample(frame, job.finished);
    }, error => onError(cueError(error, 'Trail')));
    return scope;
  }

  function trialAnimation(candidate, delta) {
    const mesh = compatibleMesh(candidate.tree, candidate.scene, Spin);
    const rotation = mesh?.source.rotation.clone();
    try {
      for (const callback of candidate.callbacks) callback(delta);
    } finally {
      if (rotation) mesh.source.rotation.copy(rotation);
    }
  }

  function stageInputs(job) {
    const rollback = [];
    for (const [slot, { resource }] of job.media) {
      const { src, tex, dynamic, width, height } = slot;
      rollback.push(() => Object.assign(slot, { src, tex, dynamic, width, height }));
      applyMedia(slot, resource);
    }
    for (const edit of job.heightEdits) rollback.push(edit.stage());
    return () => rollback.reverse().forEach(restore => restore());
  }

  function prepareHeightEdits(job, retiring) {
    job.heightEdits = [];
    for (const [output, rule] of job.heightRules) {
      job.lease.claim(output.label);
      const graph = job.graphs.get(output);
      const candidate = graph ? graph.candidate : committed.get(output);
      if (!candidate?.heightSurface || candidate.error || retiring.has(output)) {
        throw new Error('No compatible height surface on ' + output.label);
      }
      const edit = candidate.heightSurface.prepare(rule);
      // A mounted draft owns its own geometry. A retained scene changes only at publication.
      if (graph) edit.publish();
      else job.heightEdits.push(edit);
    }
  }

  function rejectDraw(job, error) {
    waiting.delete(job);
    job.lease.signal.removeEventListener('abort', job.abort);
    job.discard();
    job.reject(cueError(error, 'Draw'));
  }

  function canRetire({ output, owner, passes }) {
    return presetOwners.get(output) === owner &&
      (output.passes === passes || owner.retireOnPresetSwitch);
  }

  function* retiringOutputs(job) {
    for (const retirement of job.retiredOutputs ?? []) {
      if (canRetire(retirement)) yield retirement.output;
    }
    if (!job.replacesPreset) return;
    for (const [output, owner] of presetOwners) {
      if (owner === job.preset || job.graphs.has(output)) continue;
      const current = committed.get(output);
      // A component scene can become the owner after switch preparation.
      if (current?.order < job.order && hasComponentPolicy(current, 'retireWithPreset')) yield output;
    }
  }

  function preparePresetOwner(graph, output, preset) {
    graph.preset = preset;
    const { candidate } = graph;
    const previousPreset = candidate && getCamera(output).preset;
    if (candidate && previousPreset !== undefined && preset !== previousPreset
      && (previousPreset === null || preset.reference || previousPreset.reference)) {
      candidate.moveCamera = candidate.replaceCamera = true;
      candidate.camera.copy(newSceneCamera(candidate.camera.userData.orthographic, candidate.camera));
      candidate.camera.userData.orthographic = candidate.options.orthographic || false;
      positionSceneCamera(candidate.camera, candidate.options);
      candidate.camera.zoom = candidate.options.cameraZoom ?? 1;
      sizeCamera(candidate.camera, runtime.width, runtime.height);
    }
  }

  function validate(job, delta) {
    job.validating = true;
    job.width = runtime.width;
    job.height = runtime.height;
    job.stageSizeVersion = stageSizeVersion;
    job.publication = publication;
    job.sizeChanged = false;
    const trail = job.resetTrailHistory && job.display?.output;
    // This is the last draft that actually wrote the output, including late cues after navigation.
    job.resetHistory = historyEntries.has(trail) && historyEntries.get(trail) !== job.draftEntry ? trail : undefined;
    const retiring = new Set(retiringOutputs(job));
    job.feedback = planFeedbackSeeds(feedbackSources, job.graphs, retiring);
    let validation;
    drawingJob = job;
    try {
      for (const { candidate } of job.graphs.values()) {
        if (!candidate) continue;
        if (candidate.error) throw candidate.error;
        let before;
        if (candidate.changeLens && !candidate.moveCamera) {
          syncCandidatePose(candidate);
          before = candidate.camera.clone();
        }
        trialAnimation(candidate, delta / 1000);
        if (before) recordCameraChanges(candidate, before);
      }
      prepareHeightEdits(job, retiring);
      validation = job.graphs.size || job.media.size
        ? validateCandidateFrame(runtime, job.graphs, () => stageInputs(job), job.media.size > 0, job.resetHistory)
        : Promise.resolve();
    } finally {
      drawingJob = null;
    }
    validation.then(() => {
      if (job.finished) return;
      job.validating = false;
      job.validated = true;
    }, error => {
      if (!job.finished) rejectDraw(job, error);
    });
    if (job.lease.signal.aborted) job.abort();
  }

  function run(lease, evaluate, {
    preset, presetDestinations = [], replacePreset = false, keepPreset = false,
    params, paramScope, paramFootprints, paramReads, computedParamReads,
    draftEntry, resetTrailHistory, findProducer, reportOutputs,
  } = {}) {
    lease.signal.throwIfAborted();
    const presetMotions = new Map();
    if (preset?.retireOnPresetSwitch && !replacePreset && draftEntry !== undefined) {
      for (const [output, owner] of presetOwners) {
        const motion = committed.get(output)?.motion;
        if (owner === preset && motion && historyEntries.get(output) === draftEntry) {
          presetMotions.set(output, motion);
        }
      }
    }
    const job = {
      order: ++generation,
      graphs: new Map(), hooks: new Map(), functions: new Map(), media: new Map(), heightRules: new Map(),
      targets: new Set(), functionRegistrations: new Set(), provisionalTextures: new Set(), textureChecks: [],
      liveReaders: new Map(), params, paramScope, preset,
      componentOverrides: new Map(paramScope?.componentOverrides),
      paramFootprints, paramReads, computedParamReads, draftEntry, resetTrailHistory,
      findProducer, producers: new Map(), inspectionEpoch, reportOutputs,
      lifetime: new AbortController(), lease, display: null,
      width: runtime.width, height: runtime.height,
    };
    textureOwners.set(job, job.provisionalTextures);
    function discard() {
      if (job.finished) return;
      job.finished = true;
      job.lifetime.abort();
      job.frame?.dispose();
      replaceTextureOwners([job]);
      for (const { pending } of job.media.values()) pending.then(disposeMedia, () => {});
      job.media.clear();
      for (const graph of job.graphs.values()) discardGraph(graph);
      job.graphs.clear();
      suzanneAsset.release(job);
    }
    job.discard = discard;
    return new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
      job.abort = () => {
        if (drawingJob === job) return;
        waiting.delete(job);
        discard();
        reject(lease.signal.reason);
      };
      lease.signal.addEventListener('abort', job.abort, { once: true });
      Promise.resolve().then(async () => {
        lease.signal.throwIfAborted();
        job.evaluating = true;
        try {
          await evaluate(createCueScope(job, lease));
        } finally {
          job.evaluating = false;
        }
        lease.signal.throwIfAborted();
        for (const resources of job.functionRegistrations) {
          readFunctionTextures(job, resources, resources.dataTextures);
          resources.readBindings = null;
          resources.literalContainers = null;
        }
        await Promise.all([
          ...job.textureChecks,
          ...Array.from(job.media.values(), async (entry) => { entry.resource = await entry.pending; }),
        ]);
        lease.signal.throwIfAborted();
        const ownedOutputs = runtime.o.filter(output => presetDestinations.includes(output.label));
        // A complete JSX preset edit can keep showing the current output without calling render again.
        const keepsPresetDisplay = !job.display && !runtime.isRenderingAll && preset?.reference
          && presetOwners.get(runtime.output) === preset
          && ownedOutputs.every(output => job.graphs.has(output))
          && ownedOutputs.some(output => job.graphs.get(output)?.candidate);
        const display = keepsPresetDisplay ? runtime.output : job.display?.output;
        const publishesPreset = preset && display && job.graphs.has(display) && ownedOutputs.includes(display);
        for (const [output, graph] of job.graphs) {
          const ownsOutput = (publishesPreset || keepPreset) && presetDestinations.includes(output.label);
          if (ownsOutput || (preset && paramScope && hasComponentPolicy(graph.candidate, 'retireWithPreset'))) {
            preparePresetOwner(graph, output, preset);
          }
        }
        if (publishesPreset && replacePreset) {
          job.replacesPreset = true;
          job.retiredOutputs = [...presetOwners].filter(([output, owner]) =>
            !job.graphs.has(output) && owner !== preset &&
            !hasComponentPolicy(committed.get(output), 'retireWithPreset') &&
            (owner.reference || preset.reference || owner.retireOnPresetSwitch))
            .map(([output, owner]) => ({ output, owner, passes: output.passes }));
        }
        const candidates = [...job.graphs.values()].flatMap(({ candidate }) => candidate ? [candidate] : []);
        for (const candidate of candidates) mounted.set(candidate.id, candidate);
        if (candidates.length) mount();
        await Promise.all(candidates.map((candidate) => candidate.acknowledged));
        lease.signal.throwIfAborted();
        for (const [output, graph] of job.graphs) {
          const { candidate } = graph;
          if (!candidate) continue;
          // A component scene block can establish ownership without a display cue.
          if (!graph.preset && preset && paramScope && hasComponentPolicy(candidate, 'retireWithPreset')) {
            preparePresetOwner(graph, output, preset);
          }
          // A compatible edit in the same draft still belongs to the preset.
          if (!graph.preset && compatibleMotion(presetMotions.get(output), candidate.motion)) {
            graph.continuingPreset = preset;
          }
          holdSceneTextures(job, graph);
          graph.usesSuzanne = suzanneAsset.stage(job, candidate.scene);
        }
        waiting.add(job);
      }).catch((error) => {
        lease.signal.removeEventListener('abort', job.abort);
        discard();
        reject(error);
      });
    });
  }

  function replaceTextureOwners(owners, targetsForOwner = () => undefined) {
    const retired = new Set();
    for (const owner of owners) {
      for (const target of textureOwners.get(owner) ?? []) retired.add(target);
      const targets = targetsForOwner(owner);
      if (targets?.size) textureOwners.set(owner, targets);
      else textureOwners.delete(owner);
    }
    const active = new Set([...textureOwners.values()].flatMap(owned => [...owned]));
    for (const target of retired) {
      if (active.has(target)) continue;
      if (scopedDataTextures.has(target)) scopedDataTextures.set(target, false);
      target.dispose();
    }
  }

  function transferTextures(job) {
    const owners = new Map();
    for (const name of job.hooks.keys()) owners.set(name, job.targets);
    for (const [name, { node }] of job.functions) {
      owners.set('function:' + name, new Set([...job.targets, ...functionTextures.get(node).dataTextures]));
    }
    for (const [output, graph] of job.graphs) {
      if (graph.candidate) graph.candidate.observeSignal = undefined;
      const textures = new Set([...job.targets, ...(graph.textures ?? [])]);
      for (const { dataTextures } of graph.functionReaders ?? []) {
        for (const texture of dataTextures) textures.add(texture);
      }
      owners.set(output, textures);
    }
    // Drop the provisional owner in the same transfer so unused textures retire here.
    replaceTextureOwners([...owners.keys(), job], owner => owners.get(owner));
  }

  function assertCurrent(job) {
    job.lease.signal.throwIfAborted();
    if (job.stageSizeVersion !== stageSizeVersion ||
      job.width !== runtime.width || job.height !== runtime.height || job.sizeChanged) {
      throw new Error('Stage resized during cue publication');
    }
  }

  function compatibleMotion(prior, motion) {
    return prior && motion && prior.wrapperKey === motion.wrapperKey &&
      prior.childType === motion.childType && prior.childKey === motion.childKey;
  }

  function prepareVisibleScenes(job, rollbacks) {
    for (const [output, { candidate, continuingPreset }] of job.graphs) {
      job.lease.claim(output.label);
      if (!candidate) continue;
      if (candidate.error) throw candidate.error;
      if (continuingPreset && presetOwners.get(output) !== continuingPreset) {
        throw new Error('The previous motion preset was replaced');
      }
      const previous = committed.get(output);
      if (job.preset && job.paramScope && hasComponentPolicy(candidate, 'retireWithPreset')) {
        for (const [preset, order] of disjointPresetSwitches.get(output)) {
          if (preset !== job.preset && job.order < order) throw new Error('The previous component preset was replaced');
        }
      }
      if (!job.frame) {
        // Sample committed state only for the final scratch draw, not the initial shader trial.
        initializeComponentStates(candidate, previous);
      }
      const motion = candidate.motion;
      if (motion) {
        const prior = previous?.motion;
        const compatible = compatibleMotion(prior, motion);
        motion.phase.x = compatible ? prior.phase.x : 0;
        motion.phase.y = compatible ? prior.phase.y : 0;
        motion.apply(store.getState().clock.elapsedTime, 0);
      }
      rollbacks.push(prepareVisibleScene(candidate, previous, Spin));
      if (!candidate.moveCamera) {
        if (candidate.changeLens) syncCandidatePose(candidate);
        else candidate.pass.camera = getCamera(output).camera;
      }
    }
  }

  const releaseOutputFrame = runtime.setOutputFrameHook(({ delta, drawRetained: drawInstalled }) => {
    const drawRetained = () => {
      historyVersion++;
      return drawInstalled();
    };
    const staged = [...waiting].find(job => job.frame);
    const stagedState = staged && [...staged.graphs.values()].some(({ candidate }) => hasComponentPolicy(candidate, 'reserveFrame'));
    if (staged) {
      try { assertCurrent(staged); }
      catch (error) {
        rejectDraw(staged, error);
        return drawRetained();
      }
    }
    // Keep an eligible scratch frame and the live scene at the same pose and phase.
    // R3F catches up against the absolute synth time when advancement resumes.
    const holdsStagedPose = (staged?.heightEdits.length || stagedState)
      && staged.historyVersion === historyVersion && (!staged.checkingFrame || staged.reserveFrame);
    deferredControlsDelta += delta;
    if (!holdsStagedPose) {
      for (const { controls } of cameras.values()) controls?.update(deferredControlsDelta / 1000);
      deferredControlsDelta = 0;
      store.getState().advance(runtime.synth.time, false);
    }
    if (staged?.checkingFrame) return staged.reserveFrame ? false : drawRetained();
    if (staged && staged.historyVersion !== historyVersion) {
      staged.frame.dispose();
      staged.frame = null;
      // Give a slower GPU one uninterrupted publication attempt after retained playback advanced.
      staged.reserveFrame = true;
    }
    const job = staged ?? [...waiting].find(job => !job.validating);
    if (!job) return drawRetained();

    const liveValuesChanged = liveParameters.refresh(job);
    if (!job.validated || job.stageSizeVersion !== stageSizeVersion ||
      job.width !== runtime.width || job.height !== runtime.height || job.publication !== publication || liveValuesChanged) {
      job.frame?.dispose();
      job.frame = null;
      try { validate(job, delta); }
      catch (error) { rejectDraw(job, error); }
      return drawRetained();
    }

    const rollbacks = [];
    const restoreScenes = () => {
      while (rollbacks.length) rollbacks.pop()();
    };
    drawingJob = job;
    try {
      assertCurrent(job);
      if (job.record) {
        const recorder = runtime.synth.vidRecorder;
        const recording = recorder?.mediaRecorder?.state === 'recording';
        if (!recorder || (job.record === 'start') === recording) {
          throw cueError(new Error('Recording cannot ' + job.record + ' in its current state'), 'Capture');
        }
      }
      prepareVisibleScenes(job, rollbacks);
      if (!job.frame && (job.graphs.size || job.media.size || job.heightEdits.length)) {
        job.historyVersion = historyVersion;
        for (const edit of job.heightEdits) edit.check();
        job.frame = stageCandidateFrame(runtime, job.graphs, () => stageInputs(job), job.feedback.seeds, job.resetHistory);
        if (job.frame.validation) {
          job.checkingFrame = true;
          job.frame.validation.then(() => {
            job.checkingFrame = false;
          }, error => {
            if (!job.finished) rejectDraw(job, error);
          });
          restoreScenes();
          assertCurrent(job);
          return false;
        }
      }
      if (job.frame) {
        assertCurrent(job);
        job.frame.publish();
        for (const edit of job.heightEdits) edit.publish();
        job.frame.dispose();
        job.frame = null;
        historyVersion++;
      } else {
        drawRetained();
        assertCurrent(job);
      }
    } catch (error) {
      restoreScenes();
      rejectDraw(job, error);
      return false;
    } finally {
      drawingJob = null;
    }

    waiting.delete(job);
    job.lease.signal.removeEventListener('abort', job.abort);
    feedbackSources = job.feedback.bindings;
    const id = ++publication;
    for (const [output, graph] of job.graphs) {
      const previous = committed.get(output);
      if (previous) remove(previous);
      output.installGraph(graph);
      if (job.draftEntry !== undefined) historyEntries.set(output, job.draftEntry);
      const owner = graph.preset ?? graph.continuingPreset;
      if (owner && graph.passes.length) {
        presetOwners.set(output, owner);
      } else {
        presetOwners.delete(output);
      }
      const { candidate } = graph;
      const host = cameras.get(output);
      if (host?.controls && (!candidate?.options.controls || candidate.replaceCamera)) {
        host.controls.dispose();
        host.controls = null;
      }
      if (!candidate) {
        committed.delete(output);
        continue;
      }
      committed.set(output, candidate);
      host.retired = false;
      host.preset = owner ?? null;
      setCandidateActive(candidate, true);
      candidate.publication = id;
      if (candidate.replaceCamera) host.camera = candidate.camera;
      else if (candidate.moveCamera) host.camera.copy(candidate.camera);
      else if (candidate.changeLens) applyCandidateLens(host.camera, candidate.camera, candidate.cameraChanges);
      candidate.camera = host.camera;
      candidate.pass.camera = host.camera;
      if (candidate.options.controls && !host.controls) {
        host.controls = new OrbitControls(host.camera, renderer.domElement);
      }
      if (host.controls) host.controls.autoRotate = candidate.options.autoRotate === true;
    }
    const retired = [];
    for (const output of retiringOutputs(job)) {
      retired.push(output);
      retireOutput(output);
    }
    for (const output of new Set([...job.graphs.keys(), ...job.heightRules.keys()])) {
      const producer = job.producers.get(output);
      if (job.inspectionEpoch === inspectionEpoch && producer && outputAvailable(output)) {
        outputProducers.set(output, producer);
      }
      else outputProducers.delete(output);
    }
    if (inspectedOutput && !outputAvailable(inspectedOutput)) inspectedOutput = undefined;
    if (job.graphs.size) mount();
    for (const [slot, { resource }] of job.media) {
      disposeMedia(sourceOwners.get(slot));
      applyMedia(slot, resource);
      sourceOwners.set(slot, resource);
      resource?.start?.();
    }
    for (const definition of job.functions.values()) runtime.generator.setFunction({ ...definition });
    for (const [name, value] of job.hooks) runtime.sandbox.set(name, value);
    liveParameters.publish(job);
    transferTextures(job);
    suzanneAsset.publish(job, job.graphs);
    job.hooks.clear();
    if (job.capture) runtime.synth.screencap();
    if (job.record) {
      try {
        runtime.synth.vidRecorder[job.record]();
      } catch (cause) {
        onError(cueError(cause, 'Capture'));
      }
    }
    if (job.display) runtime.synth.render(job.display.output);
    if (job.replacesPreset) {
      for (const [output, switches] of disjointPresetSwitches) {
        if (!job.graphs.has(output)) switches.set(job.preset, Math.max(switches.get(job.preset) ?? 0, job.order));
      }
    }
    job.finished = true;
    job.resolve(job.reportOutputs ? {
      id, outputs: [...job.graphs.keys(), ...retired].map((output) => output.label),
    } : id);
    return true;
  }, { presentationOutput: () => inspectedOutput });

  function outputAvailable(output) {
    const scene = committed.get(output);
    return scene ? scene.tree != null : output.passes.length > 0;
  }

  function availableOutputs() {
    return runtime.o.filter(outputAvailable).map(output => output.label);
  }

  function setInspectedOutput(label) {
    if (label == null) {
      inspectedOutput = undefined;
      return true;
    }
    const output = runtime.o.find(output => output.label === label);
    if (!output || !outputAvailable(output)) return false;
    inspectedOutput = output;
    return true;
  }

  function outputProducer(label, source) {
    const producer = outputProducers.get(runtime.o.find(output => output.label === label));
    if (!producer || producer.source !== source) return null;
    return { range: [...producer.range], name: producer.name };
  }

  function resetOutputInspection() {
    inspectionEpoch++;
    outputProducers.clear();
    inspectedOutput = undefined;
  }

  function resetOutputs() {
    resetOutputInspection();
    for (const output of runtime.o) {
      if (output.passes.length) retireOutput(output);
    }
    releaseSources();
    feedbackSources.clear();
    historyEntries.clear();
    runtime.resetRuntime({ outputs: !runtime._lost });
    publication++;
    historyVersion++;
    mount();
  }

  function releaseSources() {
    for (const [slot, resource] of sourceOwners) {
      disposeMedia(resource);
      applyMedia(slot, null);
    }
    sourceOwners.clear();
  }

  function inspect(output) {
    const candidate = committed.get(output);
    const mesh = candidate?.mesh?.visible;
    const camera = cameras.get(output)?.camera;
    return {
      commit: candidate?.publication,
      mesh: mesh?.uuid,
      camera: camera?.uuid,
      pose: camera?.quaternion.toArray(),
      rotation: mesh?.rotation.y,
      refBound: mesh != null && candidate.mesh.ref?.current === mesh,
      callbacks: candidate?.callbacks.size,
      waterElapsed: candidate?.heightSurface?.elapsed,
      liveParams: liveParameters.inspect(output),
    };
  }

  function clear(output) {
    const { orthographic, cameraPosition, cameraZoom, fov, near, far } = committed.get(output)?.options ?? {};
    const preset = presetOwners.get(output);
    return run(admissions.admit([output.label]), ({ renderScene }) => (
      renderScene(null, output, { orthographic, cameraPosition, cameraZoom, fov, near, far })
    ), { preset, presetDestinations: [output.label], keepPreset: Boolean(preset) });
  }

  function retireOutput(output) {
    const previous = committed.get(output);
    if (previous) remove(previous);
    committed.delete(output);
    outputProducers.delete(output);
    if (inspectedOutput === output) inspectedOutput = undefined;
    const host = cameras.get(output);
    if (host) {
      host.controls?.dispose();
      host.controls = null;
      // A disjoint cue may already have prepared a scene for this slot.
      host.retired = true;
    }
    output.stop();
    presetOwners.delete(output);
    liveParameters.retire(output);
    replaceTextureOwners([output]);
    suzanneAsset.release(output);
  }

  function retirePreset(preset, slot, src) {
    if (drawingJob) {
      queueMicrotask(() => retirePreset(preset, slot, src));
      return;
    }
    const resource = sourceOwners.get(slot);
    let changed = false;
    if (resource && resource.src === src) {
      sourceOwners.delete(slot);
      disposeMedia(resource);
      applyMedia(slot, null);
      changed = true;
    }
    for (const [output, owner] of presetOwners) {
      if (owner !== preset) continue;
      feedbackSources.delete(output);
      retireOutput(output);
      changed = true;
    }
    if (changed) {
      // Prepared cues must validate against the current source and output state.
      publication++;
      historyVersion++;
    }
  }

  function resize(width, height) {
    if (disposed) return;
    if (drawingJob && (width !== runtime.width || height !== runtime.height)) {
      drawingJob.sizeChanged = true;
      queueMicrotask(() => resize(width, height));
      return;
    }
    if (width !== runtime.width || height !== runtime.height) {
      stageSizeVersion++;
      store.getState().setSize(width, height);
      runtime.setResolution(width, height);
    }
    const camerasToResize = new Set([
      ...[...cameras.values()].map(({ camera }) => camera),
      ...[...mounted.values()].map(({ camera }) => camera),
    ]);
    for (const camera of camerasToResize) {
      sizeCamera(camera, width, height);
    }
  }

  function shutdown() {
    if (disposed) return;
    if (drawingJob) {
      admissions.shutdown();
      return Promise.resolve().then(shutdown);
    }
    disposed = true;
    releaseOutputFrame();
    const cancellation = new Error('Scene host is shut down');
    admissions.shutdown();
    for (const candidate of mounted.values()) {
      setCandidateActive(candidate, false);
      if (candidate.mesh) {
        candidate.scene.remove(candidate.mesh.visible);
        candidate.scene.add(candidate.mesh.source);
      }
      candidate.components.clear();
      candidate.fail(cancellation);
    }
    for (const { controls } of cameras.values()) controls?.dispose();
    releaseSources();
    liveParameters.shutdown();
    disjointPresetSwitches.clear();
    historyEntries.clear();
    feedbackSources.clear();
    replaceTextureOwners([...textureOwners.keys()]);
    suzanneAsset.shutdown();
    mounted.clear();
    committed.clear();
    resetOutputInspection();
    cameras.clear();
    return new Promise((resolve) => {
      unmountComponentAtNode(runtime.canvas, () => {
        runtime.dispose();
        resolve();
      });
    });
  }

  return {
    admit: admissions.admit, run, clear, retirePreset, resize, shutdown, inspect,
    availableOutputs, setInspectedOutput, outputProducer, resetOutputInspection, resetOutputs,
    parameterStatus: liveParameters.status, updateLiveParam: liveParameters.update, componentControls: liveParameters.componentControls,
  };
}
