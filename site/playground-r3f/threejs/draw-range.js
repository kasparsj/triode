// Shared links can contain this exact stock cue from before the component moved.
const previousCode = `
// Three.js r157 · webgl_buffergeometry_drawrange
const linkDistance = liveParam("distance", o0);
const limitLinks = liveParam("limit", o0);
const neighborLimit = liveParam("maxConnections", o0);
const showDots = liveParam("dots", o0);
const showLines = liveParam("lines", o0);
// See site/playground-r3f/particle-links.jsx for the setDrawRange() update.
renderScene(
  <ParticleLinks count={Math.floor(params.count)} linkDistance={linkDistance}
    limitLinks={limitLinks} neighborLimit={neighborLimit} showDots={showDots} showLines={showLines} />,
  o0, { cameraPosition: [0, 0, 17.5], fov: 45, far: 40, controls: true, clearAlpha: 1 },
);

render(o0);
`;

export const drawRange = {
  id: "draw-range-jsx",
  label: "BufferGeometry Draw Range",
  gallery: {
    order: 38, technique: "Lines",
    description: "Change link distance and neighbor limits while the particles move.",
    componentGuide: {
      source: "particle-links.jsx",
      section: "particlelinks",
      step: "Set Link distance to zero in the Playground, then raise it again. The links disappear and return while the particles keep moving.",
    },
  },
  reference: "webgl_buffergeometry_drawrange.html",
  referenceCredit: "fernandojsg",
  params: [
    { name: "count", label: "Particles", min: 0, max: 1000, step: 1, value: 500 },
    { name: "distance", label: "Link distance", min: 0, max: 3, step: 0.1, value: 1.5 },
    { name: "limit", label: "Limit connections", min: 0, max: 1, step: 1, value: 0 },
    { name: "maxConnections", label: "Connections per particle", min: 0, max: 30, step: 1, value: 20 },
    { name: "dots", label: "Show dots", min: 0, max: 1, step: 1, value: 1 },
    { name: "lines", label: "Show links", min: 0, max: 1, step: 1, value: 1 },
  ],
  code: previousCode.replace(
    "site/playground-r3f/particle-links.jsx",
    "site/playground-r3f/components/particle-links.jsx",
  ),
  previousCode,
};
