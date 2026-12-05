// SPDX-License-Identifier: AGPL-3.0-only
// Derived in part from hydra-synth/src/hydra-synth.js (https://github.com/hydra-synth/hydra-synth).
import MouseTools from './lib/mouse.js'
import ArrayUtils from './lib/array-utils.js'
import { loadScript as loadExternalScript } from './lib/load-script.js'
// import strudel from './lib/strudel.js'
import { createPresentation, rendererInfo } from "./tsl/renderer.js";
import tx from "./three/tx.js";
import * as rnd from "./three/rnd.js";
import * as nse from "./three/noise.js";
import * as math from "./three/math.js";
import * as arr from "./three/arr.js";
import * as gui from "./gui.js";
import * as el from "./el.js";
import * as threeGlobals from "./three/globals.js";
import { warnTransformDeprecation } from './lib/deprecations.js';
import { coerceClock } from "./lib/clock.js";
import {
  defaultRuntimeAdapters,
  resolveRuntimeAdapters,
} from "./lib/runtime-adapters.js";
import {
  bindRuntimeModule,
  clearRuntime,
  setRuntime,
} from "./three/runtime.js";
import { detachCanvasInput, initCanvas } from "./canvas.js";

const INITIALIZE = Symbol('triode-initialize');
const Mouse = MouseTools()
Mouse.enabled = false
const mouseOwners = new Set()
const MISSING_HELPER_GLOBAL = Symbol('triode-missing-helper-global')
const helperGlobalBindings = new Map()
const MISSING_MATH_HELPER = Symbol('triode-missing-math-helper')
const mathHelperBindings = new Map()
const isPlainObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value)

const toFiniteNumber = (value, fallback) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

const DEFAULT_RUNTIME_ERROR_POLICY = {
  maxPerSecond: 4,
  dedupeWindowMs: 1000,
  verbose: false,
  pauseOnError: false,
}

const normalizeErrorPolicy = (policy) => {
  const source = isPlainObject(policy) ? policy : {}
  return {
    maxPerSecond: Math.max(
      0,
      Math.floor(toFiniteNumber(source.maxPerSecond, DEFAULT_RUNTIME_ERROR_POLICY.maxPerSecond))
    ),
    dedupeWindowMs: Math.max(
      0,
      toFiniteNumber(source.dedupeWindowMs, DEFAULT_RUNTIME_ERROR_POLICY.dedupeWindowMs)
    ),
    verbose: source.verbose === true,
    pauseOnError: source.pauseOnError === true,
  }
}

const normalizeArgPolicy = (policy) => {
  const source = isPlainObject(policy) ? policy : {}
  const invalid = typeof source.invalid === 'string' ? source.invalid : 'warn'
  return {
    invalid: invalid === 'clamp' || invalid === 'throw' ? invalid : 'warn',
    nanFallback: toFiniteNumber(source.nanFallback, 0),
  }
}

const normalizeArrayHelpersMode = (value) =>
  value === 'module' ? 'module' : 'prototype'

const installHelperGlobal = (key, owner, value) => {
  if (typeof window === 'undefined') {
    return
  }
  let state = helperGlobalBindings.get(key)
  if (!state) {
    const hasOwn = Object.prototype.hasOwnProperty.call(window, key)
    state = {
      base: hasOwn ? window[key] : MISSING_HELPER_GLOBAL,
      owners: [],
    }
    helperGlobalBindings.set(key, state)
  }
  state.owners.push({ owner, value })
  window[key] = value
}

const restoreHelperGlobal = (key, owner) => {
  if (typeof window === 'undefined') {
    return
  }
  const state = helperGlobalBindings.get(key)
  if (!state) {
    return
  }
  state.owners = state.owners.filter((entry) => entry.owner !== owner)
  if (state.owners.length > 0) {
    window[key] = state.owners[state.owners.length - 1].value
    return
  }
  if (state.base === MISSING_HELPER_GLOBAL) {
    delete window[key]
  } else {
    window[key] = state.base
  }
  helperGlobalBindings.delete(key)
}

const installMathHelper = (key, owner, value) => {
  let state = mathHelperBindings.get(key)
  if (!state) {
    const hasOwn = Object.prototype.hasOwnProperty.call(Math, key)
    state = {
      base: hasOwn ? Math[key] : MISSING_MATH_HELPER,
      owners: [],
    }
    mathHelperBindings.set(key, state)
  }
  state.owners.push({ owner, value })
  Math[key] = value
}

const restoreMathHelper = (key, owner) => {
  const state = mathHelperBindings.get(key)
  if (!state) {
    return
  }
  state.owners = state.owners.filter((entry) => entry.owner !== owner)
  if (state.owners.length > 0) {
    Math[key] = state.owners[state.owners.length - 1].value
    return
  }
  if (state.base === MISSING_MATH_HELPER) {
    delete Math[key]
  } else {
    Math[key] = state.base
  }
  mathHelperBindings.delete(key)
}
// to do: add ability to pass in certain uniforms and transforms
class TriodeRenderer {

  static async create(options = {}) {
    const runtime = new TriodeRenderer(INITIALIZE, options);
    try {
      await runtime._initialize(options);
      return runtime;
    } catch (error) {
      try {
        runtime.dispose();
      } catch (cleanupError) {
        console.warn('[triode] Runtime cleanup failed', cleanupError);
      }
      if (runtime._ownsCanvas) runtime.canvas.remove();
      throw error;
    }
  }

  constructor (token, {
    pb = null,
    width = 1280,
    height = 720,
    makeGlobal,
    detectAudio,
    canvas,
    errorPolicy,
    argPolicy,
    arrayHelpers = 'prototype',
    onError,
    liveMode,
    adapters,
    clock,
    legacy = false,
    extendTransforms = []
  } = {}) {
    if (token !== INITIALIZE) throw new TypeError('Initialize with await Triode.create(options)');
    this._ownsCanvas = !canvas;
    this.arrayHelpers = normalizeArrayHelpersMode(arrayHelpers)
    if (this.arrayHelpers === 'prototype') {
      ArrayUtils.init()
    }

    this.pb = pb

    this.width = width
    this.height = height
    this.isRenderingAll = false
    this.legacy = legacy === true
    this.makeGlobal =
      typeof makeGlobal === 'boolean' ? makeGlobal : this.legacy
    this.detectAudio =
      typeof detectAudio === 'boolean' ? detectAudio : this.makeGlobal
    const resolvedLiveMode =
      typeof liveMode === 'string'
        ? liveMode
        : this.legacy
          ? 'restart'
          : 'continuous'
    this.liveMode = resolvedLiveMode === 'continuous' ? 'continuous' : 'restart'
    this.errorPolicy = normalizeErrorPolicy(errorPolicy)
    this.argPolicy = normalizeArgPolicy(argPolicy)
    this._disposed = false
    this._loop = null
    this._frozen = false
    this._frozenTime = null
    this._globalHelpersInstalled = false
    this._mathHelpersInstalled = false
    this._deprecationWarnings = new Set()
    this._runtimeErrorCache = new Map()
    this._runtimeErrorWindowStart = 0
    this._runtimeErrorCount = 0
    this._maxRuntimeErrorCacheSize = 200
    this._runtimeErrorHandler = typeof onError === 'function' ? onError : null
    this.clock = coerceClock(clock)
    this.adapters = resolveRuntimeAdapters(adapters)

    this.canvas = initCanvas(canvas, this);
    this.width = this.canvas.width
    this.height = this.canvas.height

    //global.window.test = 'hi'
    // object that contains all properties that will be made available on the global context and during local evaluation
    this.synth = {
      time: 0,
      bpm: 30,
      canvas: this.canvas,
      width: this.width,
      height: this.height,
      fps: undefined,
      stats: {
        fps: 0
      },
      speed: 1,
      mouse: Mouse,
      render: this._render.bind(this),
      setResolution: this.setResolution.bind(this),
      update: (dt) => {},// user defined update function
      onFrame: this.onFrame.bind(this),
      click: (event) => {},
      mousedown: (event) => {},
      mouseup: (event) => {},
      mousemove: (event) => {},
      keydown: (event) => {},
      keyup: (event) => {},
      afterUpdate: (dt) => {},// user defined function run after update
      onError: this._runtimeErrorHandler,
      liveMode: this.liveMode,
      legacy: this.legacy,
      hush: this.hush.bind(this),
      resetRuntime: this.resetRuntime.bind(this),
      reset: this.reset.bind(this),
      freeze: this.freeze.bind(this),
      resume: this.resume.bind(this),
      step: this.step.bind(this),
      tick: this.tick.bind(this),
      liveGlobals: this.liveGlobals.bind(this),
      errorPolicy: this.errorPolicy,
      argPolicy: this.argPolicy,
    }
    this.synth.time = this.clock.now()

    nse.init();
    this.synth.math = math

    this.modules = {
      tx: bindRuntimeModule(tx, this),
      rnd: bindRuntimeModule(rnd, this),
      nse: bindRuntimeModule(nse, this),
      gui: bindRuntimeModule(gui, this),
      arr: bindRuntimeModule(arr, this),
      el: bindRuntimeModule(el, this),
    }
    this.synth.tx = this.modules.tx
    this.synth.rnd = this.modules.rnd
    this.synth.nse = this.modules.nse
    this.synth.gui = this.modules.gui
    this.synth.arr = this.modules.arr
    this.synth.el = this.modules.el

    // Friendly long-form aliases for discoverability.
    this.synth.tex = this.modules.tx
    this.synth.random = this.modules.rnd
    // `noise` remains the shader generator function; expose module utilities under noiseUtil.
    this.synth.noiseUtil = this.modules.nse

    if (this.makeGlobal) {
      this._installGlobalHelpers()
      this._installMathHelpers()
    }


    this.timeSinceLastUpdate = 0
    this._time = 0 // for internal use, only to use for deciding when to render frames

    this.extendTransforms = extendTransforms

    // boolean to store when to save screenshot
    this.saveFrame = false

    // if stream capture is enabled, this object contains the capture stream
    this.captureStream = null

    this.generator = undefined

  }

  async _initialize({
    forceWebGL = false,
    numOutputs = 4,
    numSources = 4,
    autoLoop = true,
    enableStreamCapture = true,
  }) {
    this.renderer = await this.adapters.createRenderer(this.canvas, {
      forceWebGL,
      onDeviceLost: info => {
        if (this._disposed) return;
        this._lost = true;
        this._loop?.stop();
        const error = new Error(info.message || 'Rendering device lost');
        error.stage = 'Device';
        this._handleRuntimeError(error, 'device');
      },
    });
    this.renderer.setSize(this.width, this.height, false);
    this.presentation = this.adapters.createPresentation();
    this._initOutputs(numOutputs);
    this._initSources(numSources);
    Object.assign(this.synth, threeGlobals);
    this._generateTransforms();
    setRuntime(this, { active: true });

    this.synth.screencap = () => {
      this.saveFrame = true
    }

    if (enableStreamCapture) {
      try {
        this.captureStream = this.adapters.captureCanvasStream(this.canvas, 25)
        // to do: enable capture stream of specific sources and outputs
        this.synth.vidRecorder = this.adapters.createVideoRecorder(this.captureStream)
      } catch (e) {
        console.warn('[triode warning]\nnew MediaSource() is not currently supported on iOS.')
        console.error(e)
      }
    }

    if(this.detectAudio) this._initAudio()

    // final argument is properties that the user can set, all others are treated as read-only
    this.sandbox = this.adapters.createSandbox(this.synth, this.makeGlobal, ['speed', 'update', 'afterUpdate', 'click', 'mousedown', 'mouseup', 'mousemove', 'keydown', 'keyup', 'bpm', 'fps'])
    if (mouseOwners.size === 0) Mouse.enabled = true
    mouseOwners.add(this)
    if(autoLoop) {
      this._loop = this.adapters.createLoop(this.tick.bind(this), this.renderer)
      this._loop.start()
    }
  }

  eval(code, options = {}) {
    const evalOptions = isPlainObject(options) ? options : {}
    const modeOption =
      typeof evalOptions.mode === 'string' && evalOptions.mode !== 'auto'
        ? evalOptions.mode
        : this.liveMode
    const mode = modeOption === 'continuous' ? 'continuous' : 'restart'
    const shouldReset =
      evalOptions.reset === true ||
      (evalOptions.reset !== false && mode === 'restart')
    if (evalOptions.hush === true) {
      this.hush()
    }
    if (shouldReset) {
      this.resetRuntime()
    }
    this.sandbox.eval(code)
  }

  getScreenImage(callback) {
    this.imageCallback = callback
    this.saveFrame = true
  }

  hush(options = {}) {
    const hushOptions = isPlainObject(options) ? options : {}
    const clearSources = hushOptions.sources !== false
    const clearOutputs = hushOptions.outputs !== false
    const clearHooks = hushOptions.hooks !== false

    if (clearSources) {
      this.s.forEach((source) => {
        source.clear()
      })
    }
    if (clearOutputs) {
      this.o.forEach((output) => {
        output.stop()
        output.clearNow()
      })
      this.synth.render(this.o[0])
    }
    if (clearHooks) {
      this.sandbox.set('update', (dt) => {})
      this.sandbox.set('click', (event) => {})
      this.sandbox.set('mousedown', (event) => {})
      this.sandbox.set('mouseup', (event) => {})
      this.sandbox.set('mousemove', (event) => {})
      this.sandbox.set('keydown', (event) => {})
      this.sandbox.set('keyup', (event) => {})
      this.sandbox.set('afterUpdate', (dt) => {})
    }
  }

  resetRuntime(options = {}) {
    if (this._disposed) {
      return
    }
    const resetOptions = Object.assign(
      {
        time: true,
        hooks: true,
        outputs: true,
        sources: true,
      },
      isPlainObject(options) ? options : {},
    )
    if (resetOptions.outputs || resetOptions.hooks || resetOptions.sources) {
      this.hush({
        outputs: resetOptions.outputs,
        hooks: resetOptions.hooks,
        sources: resetOptions.sources,
      })
    }
    if (resetOptions.time) {
      const nextTime = this.clock.reset(0)
      this.synth.time = nextTime
      this._frozenTime = nextTime
      this.sandbox.set('time', nextTime)
      this.timeSinceLastUpdate = 0
      this._time = 0
      if (this.synth.stats && typeof this.synth.stats === 'object') {
        this.synth.stats.fps = 0
      }
    }
  }

  reset(options = {}) {
    this.resetRuntime(options)
  }

  freeze(time = this.synth.time) {
    const nextTime = toFiniteNumber(time, this.synth.time)
    this._frozen = true
    this._frozenTime = nextTime
    const resetTime = this.clock.reset(nextTime)
    this.synth.time = resetTime
    if (this.sandbox && typeof this.sandbox.set === 'function') {
      this.sandbox.set('time', resetTime)
    }
  }

  resume() {
    this._frozen = false
    this._frozenTime = null
  }

  step(dtMs = 16.6667) {
    const dt = toFiniteNumber(dtMs, 16.6667)
    const wasFrozen = this._frozen === true
    if (wasFrozen) {
      this._frozen = false
    }
    this.tick(dt)
    if (wasFrozen) {
      this._frozen = true
      this._frozenTime = this.synth.time
      this.clock.reset(this.synth.time)
    }
  }

  loadScript(url = "", once = true) {
   const browserWindow = typeof window !== 'undefined' ? window : null
   const scope = this && browserWindow && this !== browserWindow ? this : browserWindow
   return loadExternalScript(url, once, scope).then(() => {
     console.log(`loaded script ${url}`)
   })
 }

  _installGlobalHelpers() {
    if (this._globalHelpersInstalled || typeof window === 'undefined') {
      return
    }
    const loadScriptHelper = (url = "", once = true) =>
      loadExternalScript(url, once, window).then(() => {
        console.log(`loaded script ${url}`)
      })
    const getCodeHelper = () => {
      const urlParams = new URLSearchParams(window.location.search)
      console.log(decodeURIComponent(urlParams.get('code')))
    }
    installHelperGlobal('loadScript', this, loadScriptHelper)
    installHelperGlobal('getCode', this, getCodeHelper)
    this._globalHelpersInstalled = true
  }

  _restoreGlobalHelpers() {
    if (!this._globalHelpersInstalled || typeof window === 'undefined') {
      return
    }
    restoreHelperGlobal('loadScript', this)
    restoreHelperGlobal('getCode', this)
    this._globalHelpersInstalled = false
  }

  _installMathHelpers() {
    if (this._mathHelpersInstalled) {
      return
    }
    Object.keys(math).forEach((key) => {
      installMathHelper(key, this, math[key])
    })
    this._mathHelpersInstalled = true
  }

  _restoreMathHelpers() {
    if (!this._mathHelpersInstalled) {
      return
    }
    Object.keys(math).forEach((key) => {
      restoreMathHelper(key, this)
    })
    this._mathHelpersInstalled = false
  }

  _getRuntimeErrorHandler() {
    if (this.synth && typeof this.synth.onError === 'function') {
      return this.synth.onError
    }
    if (typeof this._runtimeErrorHandler === 'function') {
      return this._runtimeErrorHandler
    }
    return null
  }

  _nowMs() {
    const perf =
      typeof globalThis !== 'undefined' ? globalThis.performance : undefined
    if (perf && typeof perf.now === 'function') {
      return perf.now()
    }
    return Date.now()
  }

  _trimRuntimeErrorCache(nowMs) {
    if (this._runtimeErrorCache.size <= this._maxRuntimeErrorCacheSize) {
      return
    }
    const dedupeWindowMs =
      this.errorPolicy && typeof this.errorPolicy.dedupeWindowMs === 'number'
        ? this.errorPolicy.dedupeWindowMs
        : DEFAULT_RUNTIME_ERROR_POLICY.dedupeWindowMs
    const minAge = Math.max(1000, dedupeWindowMs * 2)
    for (const [key, seenAt] of this._runtimeErrorCache.entries()) {
      if (nowMs - seenAt > minAge) {
        this._runtimeErrorCache.delete(key)
      }
      if (this._runtimeErrorCache.size <= this._maxRuntimeErrorCacheSize) {
        break
      }
    }
  }

  _shouldReportRuntimeError(error, context = 'tick') {
    const policy = this.errorPolicy || DEFAULT_RUNTIME_ERROR_POLICY
    if (policy.verbose === true) {
      return true
    }
    const nowMs = this._nowMs()
    if (
      this._runtimeErrorWindowStart === 0 ||
      nowMs - this._runtimeErrorWindowStart >= 1000
    ) {
      this._runtimeErrorWindowStart = nowMs
      this._runtimeErrorCount = 0
    }
    if (this._runtimeErrorCount >= policy.maxPerSecond) {
      return false
    }
    const message =
      error && typeof error === 'object' && 'message' in error
        ? error.message
        : String(error)
    const key = `${context}:${message}`
    const lastSeen = this._runtimeErrorCache.get(key)
    if (
      typeof lastSeen === 'number' &&
      nowMs - lastSeen < policy.dedupeWindowMs
    ) {
      return false
    }
    this._runtimeErrorCache.set(key, nowMs)
    this._runtimeErrorCount += 1
    this._trimRuntimeErrorCache(nowMs)
    return true
  }

  _handleRuntimeError(error, context = 'tick') {
    const shouldReport =
      typeof this._shouldReportRuntimeError === 'function'
        ? this._shouldReportRuntimeError(error, context)
        : true
    if (!shouldReport) {
      return
    }
    const policy = this.errorPolicy || DEFAULT_RUNTIME_ERROR_POLICY
    const handler = this._getRuntimeErrorHandler()
    if (handler) {
      try {
        handler(error, {
          context,
          time: this.synth ? this.synth.time : 0,
        })
      } catch (handlerError) {
        console.warn('Error in onError handler:', handlerError)
      }
    }
    const message =
      error && typeof error === 'object' && 'message' in error
        ? error.message
        : String(error)
    if (policy.verbose) {
      console.warn(`[triode:${context}] ${message}`, error)
    } else {
      console.warn(`[triode:${context}] ${message}`)
    }
    if (policy.pauseOnError) {
      this.freeze()
    }
  }

  setResolution(width, height) {
    console.log("setResolution", width, height)
    this.renderer?.setSize(width, height, false)
    this.width = width
    this.height = height
    this.sandbox?.set('width', width)
    this.sandbox?.set('height', height)
    this.o?.forEach((output) => {
      output.resize(width, height)
    })
    this.s?.forEach((source) => {
      source.resize(width, height)
    })

  }

  canvasToImage (callback) {
    const a = document.createElement('a')
    a.style.display = 'none'

    let d = new Date()
    a.download = `triode-${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}-${d.getHours()}.${d.getMinutes()}.${d.getSeconds()}.png`
    document.body.appendChild(a)
    var self = this
    this.canvas.toBlob( (blob) => {
        if(self.imageCallback){
          self.imageCallback(blob)
          delete self.imageCallback
        } else {
          a.href = URL.createObjectURL(blob)
          console.log(a.href)
          a.click()
        }
    }, 'image/png')
    setTimeout(() => {
      document.body.removeChild(a);
      window.URL.revokeObjectURL(a.href);
    }, 300);
  }

  _initAudio () {
    const adapters = this.adapters || defaultRuntimeAdapters
    this._audio = adapters.createAudio({
      numBins: 4,
      parentEl: this.canvas.parentNode,
      makeGlobal: this.makeGlobal,
    })
    this.synth.a = this._audio
    if (this.synth.a && typeof this.synth.a.bin !== 'function') {
      this.synth.a.bin = (index = 0, scale = 1, offset = 0) => () => {
        const safeIndex = Number.isInteger(index) ? index : 0
        const bins = this.synth.a && Array.isArray(this.synth.a.fft) ? this.synth.a.fft : []
        const value = typeof bins[safeIndex] === 'number' ? bins[safeIndex] : 0
        return value * scale + offset
      }
    }
  }

  get rendering() {
    return rendererInfo(this.renderer);
  }

  frameState() {
    const { time, bpm, mouse } = this.synth;
    return { time, bpm, mouse, width: this.width, height: this.height };
  }

  _initOutputs (numOutputs) {
    const adapters = this.adapters || defaultRuntimeAdapters
    this.o = []
    for (const index of Array(numOutputs).keys()) {
      const output = adapters.createOutput(index, this)
      this.o.push(output)
      this.synth['o' + index] = output
    }

    // set default output
    this.output = this.o[0]
  }

  _initSources (numSources) {
    this.s = []
    for(var i = 0; i < numSources; i++) {
      this.createSource(i)
    }
  }

  createSource (i) {
    const adapters = this.adapters || defaultRuntimeAdapters
    let s = adapters.createSource({regl: this.regl, pb: this.pb, width: this.width, height: this.height, label: `s${i}`})
    this.synth['s' + this.s.length] = s
    this.s.push(s)
    return s
  }

  _generateTransforms () {
    const adapters = this.adapters || defaultRuntimeAdapters
    var self = this
    this.generator = adapters.createGeneratorFactory({
      defaultOutput: this.o[0],
      onTransform: method => warnTransformDeprecation(this, method),
      changeListener: ({type, method, synth}) => {
          if (type === 'add') {
            self.synth[method] = synth.generators[method]
            if(self.sandbox) self.sandbox.add(method)
          } else if (type === 'remove') {
            // what to do here? dangerously deleting window methods
            //delete window[method]
          }
      //  }
      }
    })
    this.synth.setFunction = definition => {
      if (typeof definition.node !== 'function') {
        throw new TypeError('setFunction requires a TSL node callback. Open GLSL sketches in the archive.');
      }
      return this.generator.setFunction(definition);
    };
    const extensions = Array.isArray(this.extendTransforms) ? this.extendTransforms : [this.extendTransforms];
    for (const extension of extensions) this.synth.setFunction(extension);
  }

  _render (output) {
    if (output) {
      this.output = output
      this.isRenderingAll = false
    } else {
      this.isRenderingAll = true
    }
  }

  // The host can keep drawing installed outputs, defer display, or present a published frame.
  setOutputFrameHook(hook, { presentationOutput } = {}) {
    if (typeof hook !== 'function') throw new TypeError('Expected an output frame hook');
    if (this._disposed) throw new Error('The renderer is disposed');
    const registration = { hook, presentationOutput };
    this._outputFrameHook = registration;
    return () => {
      if (this._outputFrameHook === registration) this._outputFrameHook = undefined;
    };
  }

  _drawOutputs(delta) {
    const draw = () => {
      const frame = this.frameState();
      for (const output of this.o) output.tick(frame);
    };
    const hook = this._outputFrameHook?.hook;
    if (!hook) return draw();
    let active = true;
    let drawn = false;
    try {
      return hook({ delta, drawRetained() {
        if (!active || drawn) throw new Error('Draw retained outputs once inside the current frame hook');
        drawn = true;
        draw();
      } });
    } finally {
      active = false;
    }
  }

  // dt in ms
  tick (dt, uniforms) {
    if (this._disposed || this._lost) {
      return
    }
    try {
    this.sandbox.tick()
    if(this.detectAudio === true) this.synth.a.tick()
  //  let updateInterval = 1000/this.synth.fps // ms
    const frameDt = toFiniteNumber(dt, 0)
    const effectiveDt = this._frozen ? 0 : frameDt
    const speed = this._frozen ? 0 : this.synth.speed
    const nextTime = this.clock.step(frameDt, speed)
    if (this._frozen) {
      this._frozenTime = nextTime
    }
    this.sandbox.set('time', this.synth.time = nextTime)
    this.timeSinceLastUpdate += effectiveDt
    if(!this.synth.fps || this.timeSinceLastUpdate >= 1000/this.synth.fps) {
    //  console.log(1000/this.timeSinceLastUpdate)
      this.synth.stats.fps = Math.ceil(1000/this.timeSinceLastUpdate)
      if(this.synth.update) {
        try { this.synth.update(this.timeSinceLastUpdate) } catch (e) { this._handleRuntimeError(e, 'update') }
      }
      for (let i = 0; i < this.s.length; i++) {
        this.s[i].tick(this.synth.time)
      }
      const shouldPresent = this._drawOutputs(this.timeSinceLastUpdate)
      if (shouldPresent !== false) {
        const inspection = this._outputFrameHook?.presentationOutput?.();
        this.presentation.draw(this.renderer, inspection ?? this.output, this.o, inspection == null && this.isRenderingAll);
      }
      if(this.synth.afterUpdate) {
        try { this.synth.afterUpdate(this.timeSinceLastUpdate) } catch (e) { this._handleRuntimeError(e, 'afterUpdate') }
      }
      this.timeSinceLastUpdate = 0
    }
    if(this.saveFrame === true) {
      this.canvasToImage()
      this.saveFrame = false
    }
  } catch(e) {
    this._handleRuntimeError(e, 'tick')
  //  this.regl.poll()
  }
  }

  dispose() {
    if (this._disposed) {
      return
    }
    this._disposed = true
    this._outputFrameHook = undefined

    const errors = []
    const cleanup = (release) => {
      try {
        release()
      } catch (error) {
        errors.push(error)
      }
    }

    if (this._loop && typeof this._loop.stop === 'function') {
      cleanup(() => this._loop.stop())
      this._loop = null
    }

    if (typeof this._audio?.dispose === 'function') {
      cleanup(() => this._audio.dispose())
    }
    this._audio = null

    if (this.synth && this.synth.vidRecorder && this.synth.vidRecorder.mediaRecorder) {
      const recorder = this.synth.vidRecorder.mediaRecorder
      if (recorder.state && recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch (_error) {}
      }
    }

    if (this.captureStream && typeof this.captureStream.getTracks === 'function') {
      this.captureStream.getTracks().forEach((track) => {
        if (track && typeof track.stop === 'function') {
          cleanup(() => track.stop())
        }
      })
    }

    if (this.s) {
      this.s.forEach((source) => {
        if (source && typeof source.clear === 'function') {
          cleanup(() => source.clear())
        }
      })
    }

    if (this.o) {
      this.o.forEach((output) => {
        if (output && typeof output.dispose === 'function') {
          cleanup(() => output.dispose())
        } else if (output && typeof output.stop === 'function') {
          cleanup(() => output.stop())
        }
      })
    }

    cleanup(() => this.presentation?.dispose())

    if (this.renderer && typeof this.renderer.dispose === 'function') {
      cleanup(() => this.renderer.dispose())
    }

    if (this.sandbox && typeof this.sandbox.destroy === 'function') {
      cleanup(() => this.sandbox.destroy())
    }

    this._restoreGlobalHelpers()
    this._restoreMathHelpers()
    detachCanvasInput(this.canvas, this)
    if (mouseOwners.delete(this) && mouseOwners.size === 0) Mouse.enabled = false
    clearRuntime(this)
    if (errors.length) throw errors[0]
  }

  onFrame(callback) {
    if (typeof callback !== 'function') {
      return
    }
    const updateFn = (dt) => {
      callback(dt, this.synth.time)
    }
    this.synth.update = updateFn
    if (this.sandbox && typeof this.sandbox.set === 'function') {
      this.sandbox.set('update', updateFn)
    }
  }

  liveGlobals(enable = true) {
    const nextState = !!enable
    if (this.makeGlobal === nextState) {
      return this.makeGlobal
    }
    if (!this.sandbox) {
      this.makeGlobal = nextState
      return this.makeGlobal
    }
    if (nextState) {
      this.makeGlobal = true
      this.sandbox.makeGlobal = true
      Object.keys(this.synth).forEach((property) => {
        this.sandbox.add(property)
      })
      this._installGlobalHelpers()
      this._installMathHelpers()
    } else {
      this.makeGlobal = false
      this.sandbox.destroy()
      this.sandbox.makeGlobal = false
      this._restoreGlobalHelpers()
      this._restoreMathHelpers()
    }
    return this.makeGlobal
  }


}

if (typeof globalThis !== "undefined") {
  if (typeof globalThis.Triode === "undefined") {
    globalThis.Triode = TriodeRenderer
  }
  if (typeof globalThis.Hydra === "undefined") {
    globalThis.Hydra = TriodeRenderer
  }
}

export default TriodeRenderer
