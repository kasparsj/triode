const globalWarnings = new Set();

const getRuntimeWarnings = (runtime) => {
  if (runtime && runtime._deprecationWarnings instanceof Set) {
    return runtime._deprecationWarnings;
  }
  return globalWarnings;
};

const isLegacyRuntime = (runtime) =>
  !!(runtime && runtime.legacy === true);

const warnDeprecation = (runtime, code, message) => {
  if (isLegacyRuntime(runtime)) {
    return false;
  }
  const warnings = getRuntimeWarnings(runtime);
  if (warnings.has(code)) {
    return false;
  }
  warnings.add(code);
  try {
    console.warn(message);
  } catch (_error) {}
  return true;
};

const warnTransformDeprecation = (runtime, method) => {
  if (method === 'rotate') warnDeprecation(runtime, 'rotate-ambiguous',
    '[triode] rotate(...) uses degrees. Use rotateDeg(...) or rotateRad(...) for explicit units.');
};

export { warnDeprecation, warnTransformDeprecation };
