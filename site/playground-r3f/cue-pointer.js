export function createCuePointer(canvas) {
  const offset = { x: 0, y: 0 };
  let readers = 0;
  const move = (event) => {
    if (event.isPrimary === false) return;
    const bounds = canvas.getBoundingClientRect();
    offset.x = (event.clientX - bounds.left - bounds.width / 2) / 100;
    offset.y = (bounds.height / 2 - (event.clientY - bounds.top)) / 100;
  };
  const leave = () => { offset.x = offset.y = 0; };

  function acquire() {
    if (++readers === 1) {
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerleave', leave);
    }
  }

  function release() {
    if (--readers !== 0) return;
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerleave', leave);
    // Keep the offset across a synchronous replacement of the active scene.
    queueMicrotask(() => { if (!readers) leave(); });
  }

  return { offset, acquire, release };
}
