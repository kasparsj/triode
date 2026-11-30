if (typeof window === 'undefined' || typeof document === 'undefined') {
  throw new Error('triode is browser-only at runtime. Import it from a browser context or use triode/graph.');
}

const { default: Triode } = await import('./triode-synth.js');
export default Triode;
