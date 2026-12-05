import { componentParameterDefaults } from '../cue-parameters.js';
import {
  legacyWaveControls, legacyWaveSceneState, normalizeWaveControls, stockWaveName, usesLegacyWaveControls, wavesControls,
} from '../waves-controls.js';

export const pointsWaves = {
  id: "points-waves-jsx",
  label: "Points Waves",
  reference: "webgl_points_waves.html",
  gallery: {
    order: 35, technique: "Points",
    description: "Drive the height and size of round points with two crossing waves.",
  },
  params: [
    { name: "cameraHeight", label: "View height", min: 0, max: 16, step: 0.1, value: 0 },
  ],
  componentDefaults: componentParameterDefaults({ label: "o0" }, wavesControls, stockWaveName),
  legacyParams: legacyWaveControls,
  usesLegacyControls: usesLegacyWaveControls,
  normalizeSavedControls: normalizeWaveControls,
  legacySceneState: legacyWaveSceneState,
  code: `
// Three.js r157 · webgl_points_waves
renderScene(<>
  <Waves name="${stockWaveName}" />
  <PointerFollow height={liveParam("cameraHeight", o0)} />
</>, o0, {
  cameraPosition: [0, 0, 10], fov: 75, near: 0.01, far: 100, clearAlpha: 1,
});

render(o0);
`,
};
