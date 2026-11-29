// SPDX-License-Identifier: AGPL-3.0-only
// Derived in part from hydra-synth/src/output.js (https://github.com/hydra-synth/hydra-synth).
import * as THREE from "three";
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { ClearPass } from "three/examples/jsm/postprocessing/ClearPass.js";
import {TriodeUniform} from "./three/TriodeUniform.js";
import { TriodeMaterialPass, TriodeFadePass } from "./three/TriodePass.js";
import {autoClearMixin} from "./lib/mixins.js";
import * as fx from "./three/fx.js";
import * as tx from "./three/tx.js";

var Output = function (index, synth) {
  this.id = index;
  this.synth = synth;
  this.width = synth.width
  this.height = synth.height
  this.precision = synth.precision
  this.label = `o${index}`

  this.init()
}

Output.prototype = {
  get pixelRatio() {
    return this._pixelRatio || this.synth.renderer.getPixelRatio();
  },
  set pixelRatio(value) {
    if (this.pixelRatio !== value) {
      this._pixelRatio = value;
      this.initFbos();
    }
  }
};

Object.assign(Output.prototype, autoClearMixin);

Output.prototype.init = function () {
  this.composer = new EffectComposer(this.synth.renderer);
  this.composer.renderToScreen = false;

  this.uniforms = {
    time: TriodeUniform.get('time', 'triode'),
    resolution: TriodeUniform.get('resolution', 'triode'),
  }

  this.initTempFbos(this.composer.renderTarget2);
  this.stop();

  return this
}

Output.prototype.createFbo = function(options = {}) {
  const renderer = this.synth.renderer;
  const size = renderer.getSize( new THREE.Vector2() );
  options = Object.assign({
    width: size.width * this.pixelRatio,
    height: size.height * this.pixelRatio,
  }, options);
  return tx.fbo(options);
}

Output.prototype.initFbos = function(renderTarget) {
  if (!renderTarget.isRenderTarget) {
    const options = renderTarget;
    if (options.pixelRatio) {
      this._pixelRatio = options.pixelRatio;
    }
    renderTarget = this.createFbo(options);
  }
  this.composer.renderTarget1 = renderTarget;
  this.composer.renderTarget1.name = 'EffectComposer.rt1';
  this.composer.renderTarget2 = renderTarget.clone();
  this.composer.renderTarget2.name = 'EffectComposer.rt2';
  this.composer.writeBuffer = this.composer.renderTarget1;
  this.composer.readBuffer = this.composer.renderTarget2;
  this.initTempFbos(renderTarget);
}

Output.prototype.initTempFbos = function(renderTarget) {
  this.temp0 = renderTarget.clone();
  this.temp0.texture.name = this.label + '.temp0';
  this.temp1 = renderTarget.clone();
  this.temp1.texture.name = this.label + '.temp1';
}

Output.prototype.resize = function(width, height) {
  this.width = width;
  this.height = height;
  this.composer.setSize(width, height);
  this.temp0.setSize(width, height);
  this.temp1.setSize(width, height);
}


Output.prototype.getTexture = function () {
   return this.composer.readBuffer.texture;
}

Output.prototype.stop = function() {
  for (let i=0; i<this.composer.passes.length; i++) {
    this.composer.passes[i].dispose();
  }
  this.composer.passes = [];
}

Output.prototype.dispose = function() {
  this.stop();
  if (this.composer && typeof this.composer.dispose === 'function') {
    this.composer.dispose();
  }
  if (this.temp0 && typeof this.temp0.dispose === 'function') {
    this.temp0.dispose();
  }
  if (this.temp1 && typeof this.temp1.dispose === 'function') {
    this.temp1.dispose();
  }
}

Output.prototype._preparePasses = function (passes) {
  const prepared = { passes: [] };
  const composer = {
    passes: prepared.passes,
    addPass: (pass) => {
      prepared.passes.push(pass);
      const { _width, _height, _pixelRatio } = this.composer;
      pass.setSize(_width * _pixelRatio, _height * _pixelRatio);
    },
  };
  try {
    if (passes.length > 0) {
      if (this._autoClear && this._autoClear.amount > 0) {
        if (this._autoClear.amount >= 1) {
          composer.addPass(new ClearPass());
        }
        else {
          composer.addPass(new TriodeFadePass(this._autoClear, this.uniforms));
        }
      }
      for (let i=0; i<passes.length; i++) {
        const options = Object.assign({}, passes[i]);
        const explicitRenderTarget = options.renderTarget || null;
        if (explicitRenderTarget) {
          delete options.renderTarget;
        }
        const pass = new TriodeMaterialPass(options);
        if (options.autoClear && options.autoClear.amount > 0) {
          const pass = new TriodeMaterialPass(options);
        if (options.autoClear.amount >= 1) {
            pass.clear = true;
          }
          else {
            composer.addPass(new TriodeFadePass(options.autoClear, this.uniforms));
          }
        }
        composer.addPass(pass);
        let terminalPass = pass;
        if (options.fx) {
          const preFxPassCount = composer.passes.length;
          fx.add(Object.assign({}, options.fx, {
            composer,
          }));
          if (composer.passes.length > preFxPassCount) {
            terminalPass = composer.passes[composer.passes.length - 1];
          }
        }
        if (explicitRenderTarget) {
          if (terminalPass !== pass) {
            pass.renderTarget = null;
          }
          terminalPass.renderTarget = explicitRenderTarget;
        }
      }
    }
  } catch (error) {
    for (const pass of prepared.passes) pass.dispose();
    throw error;
  }
  return prepared;
}

Output.prototype._installPasses = function (prepared) {
  this.stop();
  this.composer.passes = prepared.passes;

}

Output.prototype._set = function (passes, options) {
  this._installPasses(this._preparePasses(passes, options));
}

Output.prototype.clearNow = function() {
  const clear = new ClearPass();
  clear.render(this.composer.renderer, this.composer.writeBuffer, this.composer.readBuffer);
  clear.render(this.composer.renderer, this.composer.readBuffer, this.composer.writeBuffer);
  return this;
}

Output.prototype.tick = function () {
  this.render();
}

Output.prototype.render = function() {
  this.composer.render();
}

Output.prototype.renderTexture = function(options = {}) {
  options = Object.assign({
    render: true,
    stop: true,
    disposePrev: true,
  }, options);
  const {render, stop, disposePrev, ...fboOptions} = options;
  const renderTarget = this.createFbo(fboOptions);
  const texComposer = new EffectComposer(this.synth.renderer, renderTarget);
  texComposer.renderToScreen = false;
  for (let i=0; i<this.composer.passes.length; i++) {
    texComposer.addPass(this.composer.passes[i]);
  }
  texComposer.render();
  if (render) {
    this.render();
  }
  if (stop) {
    this.stop();
  }
  if (disposePrev && this.texComposer) {
    this.texComposer.dispose();
    this.texComposer = texComposer;
  }
  return texComposer.readBuffer.texture;
}

export default Output
