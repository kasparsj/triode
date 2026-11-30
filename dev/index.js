import Triode from "../src/triode-synth.js";

async function init() {
  const triode = await Triode.create({ detectAudio: false, makeGlobal: true });
  window.triodeSynth = triode;
  window.hydraSynth = triode;

  const { osc, noise, o0, render } = triode.synth;
  osc(8, 0.1, 0.8).rotateDeg(noise(1).mult(45)).out(o0);
  render(o0);
}

window.onload = init;
