import { Euler, MathUtils } from 'three/webgpu';

const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
]);

export function connectWalkCamera(canvas, camera) {
  const oldTabIndex = canvas.getAttribute('tabindex');
  const keys = new Set();
  const direction = new Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  const listeners = {
    keydown(event) {
      if (!movementKeys.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      keys.add(event.code);
    },
    keyup: event => keys.delete(event.code),
    blur: () => keys.clear(),
    pointerdown: () => canvas.focus({ preventScroll: true }),
    pointermove(event) {
      if (document.activeElement !== canvas || !(event.buttons & 1)) return;
      direction.y -= event.movementX * 0.003;
      direction.x = MathUtils.clamp(direction.x - event.movementY * 0.003, -1.3, 1.3);
    },
  };
  canvas.tabIndex = 0;
  for (const [type, listener] of Object.entries(listeners)) canvas.addEventListener(type, listener);

  return {
    move(dt, speed) {
      const forward = Number(keys.has('KeyW') || keys.has('ArrowUp'))
        - Number(keys.has('KeyS') || keys.has('ArrowDown'));
      const strafe = Number(keys.has('KeyD') || keys.has('ArrowRight'))
        - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
      const distance = dt * speed / (forward && strafe ? Math.SQRT2 : 1);
      camera.rotation.set(0, direction.y, 0);
      camera.translateX(strafe * distance);
      camera.translateZ(-forward * distance);
      camera.rotation.copy(direction);
    },
    dispose() {
      for (const [type, listener] of Object.entries(listeners)) canvas.removeEventListener(type, listener);
      if (oldTabIndex === null) canvas.removeAttribute('tabindex');
      else canvas.setAttribute('tabindex', oldTabIndex);
    },
  };
}
