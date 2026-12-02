function sample(value, time) {
  const result = typeof value === 'function' ? value(time) : value;
  if (!Number.isFinite(result)) throw new TypeError('Motion values must be finite numbers');
  return result;
}

export function applyMotion(group, phase, { spinX = 0, spinY = 0, rotationX = 0, scale = 1 }, time, dt) {
  const x = phase.x + dt * sample(spinX, time);
  const y = phase.y + dt * sample(spinY, time);
  const offset = sample(rotationX, time);
  const size = sample(scale, time);
  group.rotation.set(x + offset, y, 0);
  group.scale.setScalar(size);
  phase.x = x;
  phase.y = y;
}
