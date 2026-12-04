import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import fs from "node:fs/promises";
import { audioBandHistory } from "../../site/playground-r3f/audio-band-history.js";

function observeAudio() {
  const NativeAudioContext = window.AudioContext;
  const sessions = [];
  const backends = new WeakMap();
  const nativeGetContext = window.HTMLCanvasElement.prototype.getContext;
  window.HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    const context = nativeGetContext.call(this, kind, ...args);
    if (context && (kind === "webgpu" || kind === "webgl2"))
      backends.set(this, kind);
    return context;
  };

  window.AudioContext = class extends NativeAudioContext {
    constructor() {
      super();
      this.sample = {
        context: this,
        reads: 0,
        starts: 0,
        stops: 0,
        peak: -Infinity,
      };
      sessions.push(this.sample);
    }

    createAnalyser() {
      const analyser = super.createAnalyser();
      const read = analyser.getFloatFrequencyData.bind(analyser);
      analyser.getFloatFrequencyData = (bins) => {
        read(bins);
        this.sample.reads++;
        this.sample.peak = Math.max(this.sample.peak, ...bins);
      };
      return analyser;
    }

    createBufferSource() {
      const source = super.createBufferSource();
      const start = source.start.bind(source);
      const stop = source.stop.bind(source);
      source.start = (...args) => {
        this.sample.starts++;
        this.sample.loop = source.loop;
        start(...args);
      };
      source.stop = (...args) => {
        this.sample.stops++;
        stop(...args);
      };
      return source;
    }
  };

  window.bandHistoryProbe = {
    backend: (canvas) => backends.get(canvas),
    sessions: () =>
      sessions.map(({ context, ...sample }) => ({
        ...sample,
        state: context.state,
        time: context.currentTime,
      })),
  };
  window.observeTriodePlayground = (runtime) => {
    window.bandHistoryProbe.source = () => {
      const slot = runtime.s[0];
      if (!slot.src || slot.tex?.image !== slot.src) return null;
      const canvas = slot.src;
      return canvas instanceof window.HTMLCanvasElement
        ? canvas.toDataURL()
        : null;
    };
    window.bandHistoryProbe.rendering = runtime.rendering;
    window.bandHistoryProbe.resources = () => ({
      sourceTextures: runtime.s
        .slice(0, 2)
        .map((slot) => slot.tex?.uuid ?? null),
      feedbackPasses: runtime.o[0].passes.length,
    });
  };
}

async function checkLoop(page, thumbnail) {
  // Load the example module directly for deterministic tests with the browser's real FFT.
  const source = await fs.readFile(
    new URL("../../site/playground-r3f/audio-band-history.js", import.meta.url),
  );
  await page.route("**/audio-band-history-test.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: source }),
  );
  const results = await page.evaluate(async (capture) => {
    const {
      createLoopBuffer,
      createBandAnalyser,
      createHistoryCanvas,
      historyLength,
      sampleMilliseconds,
    } = await import("/audio-band-history-test.js");

    async function readLoop(rate, times, push) {
      const context = new window.OfflineAudioContext(
        1,
        Math.ceil((times.at(-1) + 0.1) * rate),
        rate,
      );
      const { analyser, readLevels } = createBandAnalyser(context);
      const source = context.createBufferSource();
      source.buffer = createLoopBuffer(context);
      source.loop = Boolean(push);
      source.connect(analyser).connect(context.destination);
      source.start();
      const levels = new Float32Array(5);
      const reads = times.map((time) =>
        context.suspend(time).then(() => {
          readLevels(levels);
          push?.(levels);
          const result = Array.from(levels);
          void context.resume();
          return result;
        }),
      );
      await context.startRendering();
      return Promise.all(reads);
    }

    const { canvas, push } = createHistoryCanvas();
    const empty = canvas.toDataURL();
    push([0.9, 0.7, 0.5, 0.3, 0.1]);
    const rightEdge = canvas.toDataURL();
    push([0, 0, 0, 0, 0]);
    const shifted = canvas.toDataURL();
    for (let i = 1; i < historyLength; i++) push([0, 0, 0, 0, 0]);
    const bounded = canvas.toDataURL() === empty;
    const rates = [44100, 48000];
    const tones = await Promise.all(
      rates.map((rate) => readLoop(rate, [0.18, 0.98, 1.78, 2.58, 3.38, 4.97])),
    );
    let webp;
    if (capture) {
      const times = Array.from(
        { length: historyLength },
        (_, i) => ((i + 1) * sampleMilliseconds) / 1000,
      );
      await readLoop(48000, times, push);
      webp = canvas.toDataURL("image/webp", 0.93).split(",")[1];
    }
    return {
      tones,
      scrolled: empty !== rightEdge && shifted !== rightEdge,
      bounded,
      webp,
    };
  }, thumbnail);

  for (const [rate, readings] of [44100, 48000].map((rate, i) => [
    rate,
    results.tones[i],
  ])) {
    for (const [index, levels] of readings.slice(0, 5).entries()) {
      const other = Math.max(...levels.filter((_, band) => band !== index));
      assert.ok(
        levels[index] > 0.2 && other < levels[index] * 0.07,
        `${rate} Hz, band ${index}: ${levels}`,
      );
    }
    assert.deepEqual(readings.at(-1), [0, 0, 0, 0, 0], `${rate} Hz silence`);
  }
  assert.ok(results.scrolled, "The next sample scrolls the source history");
  assert.ok(
    results.bounded,
    "A tone fully leaves the canvas after one history window",
  );
  if (thumbnail) {
    await fs.writeFile(
      new URL(
        "../../site/static/examples/audio-band-history.webp",
        import.meta.url,
      ),
      Buffer.from(results.webp, "base64"),
    );
  }
  console.log(
    "Audio Band History FFT, silence and bounded canvas history passed at 44.1 and 48 kHz",
  );
}

export async function checkAudioBandHistory(
  browser,
  baseUrl,
  {
    selectedBackend,
    checkRenderer,
    waitForCueStatus,
    attachErrorCollectors,
    thumbnail,
  },
) {
  const { id, label } = audioBandHistory;
  const context = await browser.newContext({
    viewport: { width: 1200, height: 900 },
  });
  await context.addInitScript(observeAudio);
  try {
    const gallery = await context.newPage();
    const galleryErrors = attachErrorCollectors(gallery, baseUrl);
    const galleryURL = selectedBackend(
      new URL("/examples/index.html", baseUrl),
    );
    await gallery.goto(galleryURL.href);
    await checkLoop(gallery, thumbnail);
    if (thumbnail) return;

    const audio = (page) => page.getByRole("group", { name: label });
    const readSessions = (page) =>
      page.evaluate(() => window.bandHistoryProbe.sessions());
    const playButton = (page) =>
      audio(page).getByRole("button", { name: "Play audio", exact: true });
    const play = async (page, sessionIndex) => {
      const before = (await readSessions(page))[sessionIndex]?.reads ?? 0;
      await playButton(page).click();
      await page.waitForFunction(
        ([index, previousReads]) => {
          const session = window.bandHistoryProbe.sessions()[index];
          return (
            session?.state === "running" &&
            session.reads > previousReads + 2 &&
            session.peak > -50
          );
        },
        [sessionIndex, before],
      );
      const sessions = await readSessions(page);
      assert.equal(
        sessions.length,
        sessionIndex + 1,
        "Only one context per playback session",
      );
      assert.equal(
        sessions[sessionIndex].starts,
        1,
        "Play and resume share a single source",
      );
      assert.equal(sessions[sessionIndex].loop, true);
    };
    const pause = async (page, sessionIndex) => {
      await audio(page)
        .getByRole("button", { name: "Pause audio", exact: true })
        .click();
      await audio(page).getByText("Paused.", { exact: true }).waitFor();
      const paused = (await readSessions(page))[sessionIndex];
      assert.equal(paused.state, "suspended");
      await page.waitForTimeout(160);
      assert.deepEqual(
        (await readSessions(page))[sessionIndex],
        paused,
        "Pause freezes samples and audio time",
      );
    };
    const closed = async (page, sessionIndex) => {
      await page.waitForFunction(
        (index) =>
          window.bandHistoryProbe.sessions()[index]?.state === "closed",
        sessionIndex,
      );
      const retired = (await readSessions(page))[sessionIndex];
      assert.equal(retired.stops, 1);
      await page.waitForTimeout(160);
      assert.deepEqual(
        (await readSessions(page))[sessionIndex],
        retired,
        "Retirement stops the source and sampling",
      );
    };

    const openGalleryPreset = () =>
      gallery.getByRole("link", { name: label, exact: true }).click();
    await openGalleryPreset();
    const preview = gallery
      .locator('.sketch-stage[data-preview-state="playing"]')
      .getByLabel(`${label} live preview`);
    await preview.waitFor();
    await playButton(gallery).evaluate((button) => button.click());
    assert.deepEqual(
      await readSessions(gallery),
      [],
      "The gallery opens silently and ignores scripted Play clicks",
    );
    const backend = await preview.evaluate((canvas) =>
      window.bandHistoryProbe.backend(canvas),
    );
    const still = await preview.screenshot();
    await play(gallery, 0);
    assert.ok(
      !(await preview.screenshot()).equals(still),
      "The gallery feedback displays the live texture",
    );
    await gallery
      .getByRole("button", { name: "Fullscreen", exact: true })
      .click();
    const presentation = gallery.getByRole("dialog");
    await presentation
      .getByRole("button", { name: "Pause audio", exact: true })
      .waitFor();
    await pause(gallery, 0);
    await play(gallery, 0);
    await presentation
      .getByRole("button", { name: "Exit fullscreen", exact: true })
      .click();
    await presentation.waitFor({ state: "hidden" });
    const editorHref = await gallery
      .getByRole("link", { name: "Open in Playground" })
      .getAttribute("href");
    await gallery.getByRole("link", { name: "Back to Examples" }).click();
    await closed(gallery, 0);
    await openGalleryPreset();
    await preview.waitFor();
    await playButton(gallery).waitFor();
    assert.equal(
      (await readSessions(gallery)).length,
      1,
      "Returning to the gallery preset needs a new gesture",
    );
    assert.deepEqual(galleryErrors, []);
    await gallery.close();

    const editor = await context.newPage();
    const editorErrors = attachErrorCollectors(editor, baseUrl);
    editor.on("dialog", (dialog) => dialog.accept());
    await editor.goto(new URL(editorHref, galleryURL).href);
    await waitForCueStatus(editor, "");
    const rendering = await editor.evaluate(
      () => window.bandHistoryProbe.rendering,
    );
    checkRenderer(rendering);
    assert.equal(backend, rendering.backend);
    assert.deepEqual(
      await readSessions(editor),
      [],
      "The Playground opens silently",
    );

    const canvas = editor.getByLabel("Triode stage", { exact: true });
    const sourceTexture = () =>
      editor.evaluate(() => window.bandHistoryProbe.source());
    const flat = await sourceTexture();
    assert.match(flat, /^data:image\/png/);
    const ready = await canvas.screenshot();
    await play(editor, 0);
    assert.notEqual(
      await sourceTexture(),
      flat,
      "The installed canvas texture updates",
    );
    assert.ok(
      !(await canvas.screenshot()).equals(ready),
      "The Playground displays the live feedback",
    );
    await pause(editor, 0);
    const held = await sourceTexture();
    await editor.waitForTimeout(160);
    assert.equal(
      await sourceTexture(),
      held,
      "Pause holds the history texture",
    );
    await play(editor, 0);

    const draft = editor.getByRole("textbox", { name: "Scene cue" });
    const stock = await draft.inputValue();
    const status = editor.locator("#status");
    const submit = async (source, block) => {
      await draft.fill(source);
      if (block) {
        await draft.evaluate((field, marker) => {
          const position = field.value.indexOf(marker);
          field.setSelectionRange(position, position);
        }, block);
      }
      await draft.press(block ? "Alt+Enter" : "Control+Shift+Enter");
    };
    const run = async (source, block) => {
      const previous = await status.textContent();
      await submit(source, block);
      await waitForCueStatus(editor, previous);
    };
    const holdCue = async (body) => {
      await submit(
        `await new Promise(resolve => { window.finishBandHistoryCue = resolve; });\n${body}`,
      );
      await editor.waitForFunction(
        () => typeof window.finishBandHistoryCue === "function",
      );
    };
    const finishCue = () =>
      editor.evaluate(() => {
        const finish = window.finishBandHistoryCue;
        delete window.finishBandHistoryCue;
        finish();
      });

    await holdCue("src(s0).out(o0);");
    await run(stock.replace(".scale(1.014)", ".scale(1.04)"), "src(o0)");
    await finishCue();
    assert.equal(
      (await readSessions(editor))[0].state,
      "running",
      "A downstream block edit and a superseded cue keep the live loop",
    );
    assert.equal((await readSessions(editor)).length, 1);
    await holdCue("s0.clear();");
    await run("src(s0).out(o0); render(o0);");
    await finishCue();
    await closed(editor, 0);
    assert.equal(
      await sourceTexture(),
      null,
      "A late source publication clears the texture and audio",
    );
    await run(stock);
    await play(editor, 1);

    await holdCue(
      's0.clear();\nthrow new Error("Audio Band History test cue failed");',
    );
    await run("src(s0).out(o0); render(o0);");
    await finishCue();
    await closed(editor, 1);
    await editor
      .locator("#error")
      .filter({ hasText: "Audio Band History test cue failed" })
      .waitFor();
    assert.match(await status.textContent(), /^Scene committed/);
    assert.ok(
      await playButton(editor).isDisabled(),
      "A genuine disjoint cue failure disables Play until a later cue commits",
    );
    assert.match(await sourceTexture(), /^data:image\/png/);
    await run(stock);
    await play(editor, 2);

    const picker = editor.getByRole("combobox", {
      name: "Example",
      exact: true,
    });
    const select = async (preset, prefix) => {
      const previous = await status.textContent();
      await picker.selectOption(preset);
      await waitForCueStatus(editor, previous, prefix);
    };
    const resources = () =>
      editor.evaluate(() => window.bandHistoryProbe.resources());
    await run("s1.initCanvas(16, 16);");
    const installed = await resources();
    assert.ok(
      installed.sourceTextures.every(Boolean) && installed.feedbackPasses > 0,
    );
    await holdCue("s0.init({ src: audioBandCanvas }); src(s0).out(o0);");
    await select("scene-texture-bridge-jsx");
    await finishCue();
    await closed(editor, 2);
    assert.deepEqual(
      await resources(),
      {
        sourceTextures: [null, installed.sourceTextures[1]],
        feedbackPasses: 0,
      },
      "The switch retires the example canvas and feedback without removing s1",
    );
    await select(id);
    assert.equal(
      (await readSessions(editor)).length,
      3,
      "Returning to the Playground preset needs a new gesture",
    );
    await play(editor, 3);
    await run("s0.initCanvas(16, 16);");
    await closed(editor, 3);
    const replacement = (await resources()).sourceTextures[0];
    assert.ok(replacement);
    await select("scene-texture-bridge-jsx");
    assert.equal(
      (await resources()).sourceTextures[0],
      replacement,
      "A user replacement of s0 survives the switch",
    );
    await select(id);
    await play(editor, 4);
    await select("textured-box", "Original sketch loaded");
    await closed(editor, 4);
    assert.deepEqual(
      await resources(),
      {
        sourceTextures: [null, installed.sourceTextures[1]],
        feedbackPasses: 0,
      },
      "An archived selection still retires the audio preset",
    );
    await select(id);
    await play(editor, 5);
    await editor.getByRole("button", { name: "Shutdown", exact: true }).click();
    await editor.getByText("Shut down", { exact: true }).waitFor();
    await closed(editor, 5);
    assert.deepEqual(editorErrors, []);
    console.log(
      `Audio Band History passed in Examples and Playground (${rendering.backend})`,
    );
  } finally {
    await context.close();
  }
}
