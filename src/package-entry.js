if (typeof window === 'undefined' || typeof document === 'undefined') {
  throw new Error('triode is browser-only at runtime. Import it from a browser context or use triode/graph.');
}

await import('../dist/triode.js');
export default globalThis.Triode ?? window.Triode;
