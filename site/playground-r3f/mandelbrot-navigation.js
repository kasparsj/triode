// The hosted sketch uses a 640 × 480 texture and zoom is its complex-plane half-width.
const frameAspect = 4 / 3;

const landmarks = [
  { label: "Full set", zoom: 2, centerX: -1, centerY: 0, iterations: 100 },
  { label: "Seahorse Valley", zoom: 0.001, centerX: -0.743643887037151, centerY: 0.13182590420533, iterations: 300 },
  { label: "Miniature Mandelbrot", zoom: 0.027, centerX: -1.754877666, centerY: 0, iterations: 300 },
];

export function createMandelbrotLandmarks(writeView, buttonClass) {
  const group = document.createElement("div");
  group.className = "mandelbrot-landmarks";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Mandelbrot landmarks");
  for (const { label, ...view } of landmarks) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = buttonClass;
    button.textContent = label;
    button.addEventListener("click", () => writeView(view));
    group.append(button);
  }
  return group;
}

export function configureMandelbrotZoom(input, { min, max }) {
  const steps = 1000;
  const span = Math.log(max / min);
  input.type = "range";
  input.min = "0";
  input.max = String(steps);
  input.step = "1";
  return {
    read() {
      const position = input.valueAsNumber;
      if (position === 0) return max;
      if (position === steps) return min;
      return max * Math.exp(-span * position / steps);
    },
    sync(zoom) {
      input.valueAsNumber = Math.round(steps * Math.log(max / zoom) / span);
      input.setAttribute("aria-valuetext", `Half-width ${Number(zoom.toPrecision(3))}`);
    },
  };
}

export function connectMandelbrotNavigation(canvas, params, readView, writeView) {
  const limits = Object.fromEntries(params.map(param => [param.name, param]));
  const listeners = new AbortController();
  const { signal } = listeners;
  const previousCursor = canvas.style.cursor;
  let drag;

  function limit(name, value) {
    const { min, max } = limits[name];
    return Math.min(max, Math.max(min, value));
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
