const bands = [
  { low: 40, high: 160, color: '#ff9575' },
  { low: 160, high: 500, color: '#f5cb6b' },
  { low: 500, high: 1500, color: '#8ce3a2' },
  { low: 1500, high: 4000, color: '#6ed9f3' },
  { low: 4000, high: 8000, color: '#c4a8ff' },
];
const notes = [110, 82.4, 220, 330, 659.25, 987.77, 1760, 2637, 4434, 5274, 659.25, 110];
const stepSeconds = 0.4;
export const sampleMilliseconds = 40;
export const historyLength = 160;

export const audioBandHistory = {
  id: 'audio-band-history',
  label: 'Audio Band History',
  retireOnPresetSwitch: true,
  gallery: {
    order: 2.6, technique: 'Feedback', kind: 'Hydra',
    source: 'site/playground-r3f/audio-band-history.js',
    description: 'Play an original loop and watch five frequency bands scroll through a feedback trail.',
  },
  params: [],
  code: `// Inspired by kasparsj/hy's FFT example:
// https://github.com/kasparsj/hy/blob/a9f40c7af4563f07f337dada044c599a543d7c89/examples/fft/fft-wav-scope-live.js
s0.init({ src: audioBandCanvas });

// Edit this block to change the trail. The five histories are in s0.
src(o0).scale(1.014).rotate(0.007).mult(solid(0.53, 0.57, 0.64, 1))
  .add(src(s0)).out(o0);
render(o0);`,
};

export function createLoopBuffer(context) {
  const step = Math.round(context.sampleRate * stepSeconds);
  const buffer = context.createBuffer(1, step * notes.length, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (const [index, frequency] of notes.entries()) {
    const gain = frequency >= 4000 ? 0.072 : 0.16;
    for (let frame = 0; frame < step; frame++) {
      const time = frame / context.sampleRate;
      // Fade to zero before the next note to leave a gap and avoid clicks at the loop seam.
      const envelope = Math.max(0, Math.min(1, time / 0.018, (0.32 - time) / 0.07));
      samples[index * step + frame] = gain * envelope * Math.sin(2 * Math.PI * frequency * time);
    }
  }
  return buffer;
}

export function createBandAnalyser(context) {
  const analyser = context.createAnalyser();
  analyser.fftSize = 4096;
  analyser.smoothingTimeConstant = 0;
  const spectrum = new Float32Array(analyser.frequencyBinCount);
  const binHz = context.sampleRate / analyser.fftSize;
  const ranges = bands.map(({ low, high }) => [
    Math.ceil(low / binHz), Math.min(spectrum.length, Math.ceil(high / binHz)),
  ]);

  function readLevels(levels) {
    analyser.getFloatFrequencyData(spectrum);
    for (const [band, [start, end]] of ranges.entries()) {
      let power = 0;
      for (let bin = start; bin < end; bin++) power += 10 ** (spectrum[bin] / 10);
      levels[band] = Math.min(1, Math.sqrt(power) * 13);
    }
  }

  return { analyser, readLevels };
}

export function createHistoryCanvas() {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: 640, height: 480 });
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Audio Band History needs a 2D canvas.');

  const rows = bands.map(() => new Float32Array(historyLength));
  const left = 32;
  const right = canvas.width - 30;
  let next = 0;

  function draw() {
    ctx.fillStyle = '#090f1a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = '14px system-ui, sans-serif';
    ctx.lineJoin = 'round';
    for (const [band, { low, high, color }] of bands.entries()) {
      const base = 93 + band * 89;
      ctx.fillStyle = '#8291a7';
      ctx.fillText(`${low}–${high} Hz`, left, base - 52);
      ctx.strokeStyle = '#202d42';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, base + 5);
      ctx.lineTo(right, base + 5);
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      const row = rows[band];
      for (let i = 0; i < row.length; i++) {
        const x = left + (right - left) * i / (row.length - 1);
        const y = base - 45 * row[(next + i) % row.length];
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  function push(levels) {
    for (const [band, row] of rows.entries()) row[next] = levels[band];
    next = (next + 1) % historyLength;
    draw();
  }

  draw();
  return { canvas, push };
}

export function createAudioBandControls(buttonClass) {
  const { canvas, push } = createHistoryCanvas();
  const levels = new Float32Array(bands.length);
  const controls = document.createElement('div');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Audio Band History');
  controls.dataset.audioBandHistory = '';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = buttonClass;
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  controls.append(button, ' ', status);

  let available = false;
  let graph;
  let timer;

  function show(message, busy = false) {
    const playing = timer !== undefined;
    button.textContent = playing ? 'Pause audio' : 'Play audio';
    button.disabled = !available;
    button.ariaDisabled = busy ? 'true' : null;
    status.textContent = message;
  }

  function clearSampling() {
    clearInterval(timer);
    timer = undefined;
  }

  function release() {
    clearSampling();
    if (!graph) return;
    const { context, source, analyser } = graph;
    graph = undefined;
    source?.stop();
    source?.disconnect();
    analyser?.disconnect();
    if (context.state !== 'closed') {
      void context.close().catch((error) => {
        // A departing document can reject close after its audio graph has been disconnected.
        if (error.name !== 'InvalidStateError') console.error('Audio Band History context could not close.', error);
      });
    }
  }

  function setAvailable(enabled) {
    if (available === enabled) return;
    available = enabled;
    if (!enabled) release();
    show(enabled ? 'Ready to play.' : 'Run the source cue to enable audio.');
  }

  function stop() {
    if (!graph) return;
    release();
    show('Paused.');
  }

  button.onclick = async (event) => {
    if (!event.isTrusted || button.disabled || button.ariaDisabled === 'true') return;
    let session = graph;
    try {
      if (timer !== undefined) {
        clearSampling();
        show('Pausing audio…', true);
        await session.context.suspend();
        if (graph === session) show('Paused.');
        return;
      }

      show('Starting audio…', true);
      graph ??= { context: new AudioContext() };
      session = graph;
      await session.context.resume(); // Invoke resume inside the Play gesture.
      if (graph !== session) return;

      if (!session.source) {
        const { context } = session;
        Object.assign(session, createBandAnalyser(context));
        const source = context.createBufferSource();
        source.buffer = createLoopBuffer(context);
        source.loop = true;
        source.connect(session.analyser).connect(context.destination);
        source.start();
        session.source = source;
      }

      timer = setInterval(() => {
        if (session.context.state !== 'running') return;
        session.readLevels(levels);
        push(levels);
      }, sampleMilliseconds);
      show('Playing.');
    } catch {
      if (graph === session) {
        release();
        show('Audio could not start or pause. Try Play again.');
      }
    }
  };

  function dispose() {
    available = false;
    release();
    button.onclick = null;
    controls.remove();
  }

  show('Run the source cue to enable audio.');
  return { canvas, controls, setAvailable, stop, dispose };
}
