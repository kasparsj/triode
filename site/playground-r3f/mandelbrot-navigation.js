// The hosted sketch uses a 640 × 480 texture and zoom is its complex-plane half-width.
const frameAspect = 4 / 3;

export function connectMandelbrotNavigation(canvas, params, readView, writeView) {
  const limits = Object.fromEntries(params.map(param => [param.name, param]));
  const listeners = new AbortController();
  const { signal } = listeners;
  const previousCursor = canvas.style.cursor;
  let drag;

  function limit(name, value) {
    const { min, max, step } = limits[name];
    const stepsPerUnit = 1 / step;
    return Math.min(max, Math.max(min, Math.round(value * stepsPerUnit) / stepsPerUnit));
  }

  function point(event) {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    return {
      x: 2 * ((event.clientX - left) / width - 0.5),
      y: 2 * (0.5 - (event.clientY - top) / height) / frameAspect,
    };
  }

  canvas.style.cursor = "grab";
  canvas.addEventListener("wheel", event => {
    const view = readView();
    if (!view || !event.deltaY || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (drag) return;
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
    const zoom = limit("zoom", view.zoom * Math.exp(delta * 0.002));
    if (zoom === view.zoom) return;
    const { x, y } = point(event);
    writeView({
      zoom,
      centerX: limit("centerX", view.centerX + x * (view.zoom - zoom)),
      centerY: limit("centerY", view.centerY + y * (view.zoom - zoom)),
    });
  }, { signal, passive: false });

  canvas.addEventListener("pointerdown", event => {
    if (drag || event.pointerType !== "mouse" || event.button !== 0) return;
    const view = readView();
    if (!view) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, view: { ...view }, start: point(event) };
    canvas.style.cursor = "grabbing";
    event.preventDefault();
  }, { signal });

  canvas.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.id || !readView()) return;
    const { view, start } = drag;
    const { x, y } = point(event);
    writeView({
      centerX: limit("centerX", view.centerX + (start.x - x) * view.zoom),
      centerY: limit("centerY", view.centerY + (start.y - y) * view.zoom),
    });
  }, { signal });

  canvas.addEventListener("lostpointercapture", event => {
    if (event.pointerId !== drag?.id) return;
    drag = undefined;
    canvas.style.cursor = "grab";
  }, { signal });

  return () => {
    listeners.abort();
    if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
    canvas.style.cursor = previousCursor;
  };
}
