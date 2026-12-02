// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import Meyda from 'meyda'

import TriodeRenderer from '../../src/triode-synth.js'
import Audio from '../../src/lib/audio.js'
import { createClock } from '../../src/lib/clock.js'
import { defaultRuntimeAdapters } from '../../src/lib/runtime-adapters.js'

const createOutputStub = (index: number) => ({
  id: index,
  uniforms: {},
  _camera: { userData: {} },
  tick: vi.fn(),
  resize: vi.fn(),
  dispose: vi.fn(),
  stop: vi.fn(),
  clearNow: vi.fn(),
  getTexture: vi.fn(() => ({ id: `o${index}-texture` })),
  ortho: vi.fn(),
  perspective: vi.fn(),
  screenCoords: vi.fn(),
  normalizedCoords: vi.fn(),
  cartesianCoords: vi.fn(),
})

const createAdapters = () => {
  const outputs: ReturnType<typeof createOutputStub>[] = []
  const sources: Array<{
    clear: ReturnType<typeof vi.fn>
    resize: ReturnType<typeof vi.fn>
    tick: ReturnType<typeof vi.fn>
  }> = []

  const renderer = {
    clear: vi.fn(),
    autoClear: false,
    shadowMap: { enabled: false },
    dispose: vi.fn(),
    setSize: vi.fn(),
    getPixelRatio: vi.fn(() => 1),
    getSize: vi.fn(() => ({ width: 320, height: 180 })),
  }

  const presentation = { draw: vi.fn(), dispose: vi.fn() }

  const sandbox = {
    eval: vi.fn(),
    set: vi.fn(),
    tick: vi.fn(),
    destroy: vi.fn(),
    add: vi.fn(),
    makeGlobal: false,
  }

  const loop = {
    start: vi.fn(),
    stop: vi.fn(),
  }

  const streamTracks = [{ stop: vi.fn() }]
  const captureStream = {
    getTracks: vi.fn(() => streamTracks),
  }

  const audio = {
    tick: vi.fn(),
  }

  const mediaRecorder = {
    state: 'inactive',
    stop: vi.fn(),
  }

  const solidOut = vi.fn(() => undefined)
  const solid = vi.fn(() => ({ out: solidOut }))
  const generatorFactory = {
    generators: { solid },
    defaultOutput: null,
    defaultUniforms: {},
    utils: {},
    setFunction: vi.fn(),
  }

  const adapters = {
    createLoop: vi.fn(() => loop),
    createAudio: vi.fn(() => audio),
    createVideoRecorder: vi.fn(() => ({ mediaRecorder })),
    captureCanvasStream: vi.fn(() => captureStream),
    createOutput: vi.fn((index) => {
      const output = createOutputStub(index)
      outputs.push(output)
      return output
    }),
    createSource: vi.fn(() => {
      const source = {
        clear: vi.fn(),
        resize: vi.fn(),
        tick: vi.fn(),
      }
      sources.push(source)
      return source
    }),
    createGeneratorFactory: vi.fn((options) => {
      generatorFactory.defaultOutput = options.defaultOutput
      generatorFactory.defaultUniforms = options.defaultUniforms
      options.changeListener({
        type: 'add',
        method: 'solid',
        synth: generatorFactory,
      })
      return generatorFactory
    }),
    createSandbox: vi.fn(() => sandbox),
    createRenderer: vi.fn(() => renderer),
    createPresentation: vi.fn(() => presentation),
  }

  return {
    adapters,
    outputs,
    sources,
    renderer,
    presentation,
    sandbox,
    loop,
    streamTracks,
    captureStream,
    audio,
    mediaRecorder,
    solid,
    solidOut,
  }
}

const mockMicrophone = () => {
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }]
  const stream = { getTracks: () => tracks }
  let grant: (stream: typeof stream) => void
  const pending = new Promise<typeof stream>(resolve => { grant = resolve })
  const getUserMedia = vi.fn(() => pending)
  const navigator = Object.create(window.navigator, { mediaDevices: { value: { getUserMedia } } })
  vi.spyOn(window, 'navigator', 'get').mockReturnValue(navigator)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as any)

  const context = {
    state: 'running',
    createMediaStreamSource: vi.fn(() => ({})),
    close: vi.fn(async () => {}),
  }
  const createContext = vi.fn(function () { return context })
  vi.stubGlobal('AudioContext', createContext)
  const analyzer = { get: vi.fn(), stop: vi.fn() }
  const createAnalyzer = vi.spyOn(Meyda, 'createMeydaAnalyzer').mockReturnValue(analyzer as any)
  return {
    tracks, stream, getUserMedia, context, createContext, analyzer, createAnalyzer,
    grant: async () => { grant(stream); await pending },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('triode-synth constructor adapters', () => {
  it('initializes runtime through adapters without real WebGL/audio', async () => {
    const setup = createAdapters()
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const clock = createClock({ initialTime: 12 })

    const triode = await TriodeRenderer.create({
      canvas,
      adapters: setup.adapters,
      clock,
      autoLoop: true,
      detectAudio: true,
      enableStreamCapture: true,
      makeGlobal: false,
      numSources: 2,
      numOutputs: 2,
    })

    expect(setup.adapters.createRenderer).toHaveBeenCalledTimes(1)
    expect(setup.adapters.createPresentation).toHaveBeenCalledTimes(1)
    expect(setup.adapters.createOutput).toHaveBeenCalledTimes(2)
    expect(setup.adapters.createSource).toHaveBeenCalledTimes(2)
    expect(setup.adapters.createGeneratorFactory).toHaveBeenCalledTimes(1)
    expect(setup.adapters.createSandbox).toHaveBeenCalledTimes(1)
    expect(setup.adapters.createAudio).toHaveBeenCalledTimes(1)
    expect(setup.adapters.captureCanvasStream).toHaveBeenCalledWith(canvas, 25)
    expect(setup.adapters.createVideoRecorder).toHaveBeenCalledTimes(1)
    expect(setup.adapters.createLoop).toHaveBeenCalledTimes(1)
    expect(setup.loop.start).toHaveBeenCalledTimes(1)

    expect(triode.synth.time).toBe(12)
    expect(triode.synth.a).toBe(setup.audio)
    expect(triode.captureStream).toBe(setup.captureStream)

    triode.dispose()
  })

  it('supports deterministic tick/reset/hush on a real adapter-backed instance', async () => {
    const setup = createAdapters()
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 180

    const triode = await TriodeRenderer.create({
      canvas,
      adapters: setup.adapters,
      autoLoop: false,
      detectAudio: true,
      enableStreamCapture: false,
      makeGlobal: false,
      numSources: 1,
      numOutputs: 1,
      clock: createClock({ initialTime: 1 }),
    })

    triode.synth.update = vi.fn()
    triode.synth.afterUpdate = vi.fn()
    triode.tick(500)

    expect(setup.sandbox.set).toHaveBeenCalledWith('time', 1.5)
    expect(triode.synth.time).toBe(1.5)
    expect(triode.synth.update).toHaveBeenCalledTimes(1)
    expect(triode.synth.afterUpdate).toHaveBeenCalledTimes(1)
    expect(setup.outputs[0].tick).toHaveBeenCalledTimes(1)
    expect(setup.sources[0].tick).toHaveBeenCalledWith(1.5)

    triode.setResolution(800, 600)
    expect(setup.outputs[0].resize).toHaveBeenCalledWith(800, 600)
    expect(setup.sources[0].resize).toHaveBeenCalledWith(800, 600)

    triode.hush()
    expect(setup.sources[0].clear).toHaveBeenCalledTimes(1)
    expect(setup.outputs[0].stop).toHaveBeenCalled()
    expect(setup.outputs[0].clearNow).toHaveBeenCalled()

    const imageCallback = vi.fn()
    triode.getScreenImage(imageCallback)
    expect(triode.saveFrame).toBe(true)
    expect(triode.imageCallback).toBe(imageCallback)

    triode._render(setup.outputs[0] as any)
    expect(triode.output).toBe(setup.outputs[0])
    expect(triode.isRenderingAll).toBe(false)

    triode._render()
    expect(triode.isRenderingAll).toBe(true)

    triode.resetRuntime()
    expect(triode.synth.time).toBe(0)
    expect(setup.sandbox.set).toHaveBeenCalledWith('time', 0)

    triode.dispose()
    expect(setup.loop.stop).not.toHaveBeenCalled()
  })

  it('defaults detectAudio based on global mode and keeps audio globals opt-in', async () => {
    const nonGlobalSetup = createAdapters()
    const nonGlobalCanvas = document.createElement('canvas')
    nonGlobalCanvas.width = 320
    nonGlobalCanvas.height = 180

    const nonGlobalRuntime = await TriodeRenderer.create({
      canvas: nonGlobalCanvas,
      adapters: nonGlobalSetup.adapters,
      autoLoop: false,
      enableStreamCapture: false,
      makeGlobal: false,
      numSources: 1,
      numOutputs: 1,
    })

    expect(nonGlobalSetup.adapters.createAudio).not.toHaveBeenCalled()
    nonGlobalRuntime.dispose()

    const globalSetup = createAdapters()
    const globalCanvas = document.createElement('canvas')
    globalCanvas.width = 320
    globalCanvas.height = 180

    const globalRuntime = await TriodeRenderer.create({
      canvas: globalCanvas,
      adapters: globalSetup.adapters,
      autoLoop: false,
      enableStreamCapture: false,
      makeGlobal: true,
      numSources: 1,
      numOutputs: 1,
    })

    expect(globalSetup.adapters.createAudio).toHaveBeenCalledTimes(1)
    globalRuntime.dispose()
  })

  it('supports deterministic freeze/step/resume', async () => {
    const setup = createAdapters()
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 180

    const triode = await TriodeRenderer.create({
      canvas,
      adapters: setup.adapters,
      autoLoop: false,
      detectAudio: false,
      enableStreamCapture: false,
      makeGlobal: false,
      numSources: 1,
      numOutputs: 1,
      clock: createClock({ initialTime: 3 }),
    })




    triode.freeze()
    triode.tick(16.67)
    expect(triode.synth.time).toBe(3)

    triode.step(16.67)
    expect(triode.synth.time).toBeCloseTo(3.01667, 5)

    triode.resume()
    triode.tick(16.67)
    expect(triode.synth.time).toBeCloseTo(3.03334, 5)

    triode.dispose()
  })

  it('disposes adapter resources idempotently without leaking dom nodes', async () => {
    const setup = createAdapters()
    const audio = { ...setup.audio, dispose: vi.fn() }
    setup.adapters.createAudio.mockReturnValue(audio)
    const canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 225

    const triode = await TriodeRenderer.create({
      canvas,
      adapters: setup.adapters,
      autoLoop: true,
      detectAudio: true,
      enableStreamCapture: true,
      makeGlobal: false,
      numSources: 1,
      numOutputs: 1,
    })

    const replacement = { dispose: vi.fn() }
    triode.synth.a = replacement
    triode.dispose()
    triode.dispose()

    expect(setup.loop.stop).toHaveBeenCalledTimes(1)
    expect(setup.outputs[0].dispose).toHaveBeenCalledTimes(1)
    expect(setup.sources[0].clear).toHaveBeenCalledTimes(1)
    expect(setup.presentation.dispose).toHaveBeenCalledTimes(1)
    expect(setup.renderer.dispose).toHaveBeenCalledTimes(1)
    expect(setup.sandbox.destroy).toHaveBeenCalledTimes(1)
    expect(setup.streamTracks[0].stop).toHaveBeenCalledTimes(1)
    expect(audio.dispose).toHaveBeenCalledTimes(1)
    expect(replacement.dispose).not.toHaveBeenCalled()
  })

  it.each([false, true])('disposes a partially allocated output set (cleanup throws: %s)', async cleanupThrows => {
    const setup = createAdapters()
    const startupError = new Error('Second output failed')
    const cleanupError = new Error('First output cleanup failed')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let failedRuntime
    setup.adapters.createOutput.mockImplementationOnce(index => {
      const output = createOutputStub(index)
      if (cleanupThrows) output.dispose.mockImplementation(() => { throw cleanupError })
      setup.outputs.push(output)
      return output
    }).mockImplementationOnce((index, runtime) => {
      expect(index).toBe(1)
      expect(runtime.o).toEqual(setup.outputs)
      expect(runtime.synth.o0).toBe(setup.outputs[0])
      failedRuntime = runtime
      throw startupError
    })

    await expect(TriodeRenderer.create({
      canvas: document.createElement('canvas'), adapters: setup.adapters,
      makeGlobal: false, numOutputs: 2,
    })).rejects.toBe(startupError)
    failedRuntime.dispose()
    expect(setup.outputs[0].dispose).toHaveBeenCalledTimes(1)
    expect(setup.presentation.dispose).toHaveBeenCalledTimes(1)
    expect(setup.renderer.dispose).toHaveBeenCalledTimes(1)
    if (cleanupThrows) expect(warn).toHaveBeenCalledWith('[triode] Runtime cleanup failed', cleanupError)
  })

  it('disposes the adapter override if startup fails after audio creation', async () => {
    const setup = createAdapters()
    const audio = { ...setup.audio, dispose: vi.fn() }
    const startupError = new Error('Sandbox failed')
    setup.adapters.createAudio.mockReturnValue(audio)
    setup.adapters.createSandbox.mockImplementationOnce(() => { throw startupError })

    await expect(TriodeRenderer.create({
      canvas: document.createElement('canvas'), adapters: setup.adapters, detectAudio: true,
      makeGlobal: false, enableStreamCapture: false, numOutputs: 1, numSources: 0,
    })).rejects.toBe(startupError)
    expect(audio.dispose).toHaveBeenCalledTimes(1)
    expect(setup.outputs[0].dispose).toHaveBeenCalledTimes(1)
  })

  it.each(['before', 'after'])('stops a microphone granted %s runtime disposal', async timing => {
    const mic = mockMicrophone()
    const setup = createAdapters()
    setup.adapters.createAudio.mockImplementation(defaultRuntimeAdapters.createAudio)
    const parent = document.createElement('div')
    const canvas = parent.appendChild(document.createElement('canvas'))
    const runtime = await TriodeRenderer.create({
      canvas, adapters: setup.adapters, detectAudio: true, makeGlobal: false,
      autoLoop: false, enableStreamCapture: false, numOutputs: 1, numSources: 0,
    })
    expect(parent.querySelectorAll('canvas')).toHaveLength(2)
    expect(mic.getUserMedia).toHaveBeenCalledWith({ video: false, audio: true })

    if (timing === 'before') {
      await mic.grant()
      expect(mic.context.createMediaStreamSource).toHaveBeenCalledWith(mic.stream)
      expect(mic.createAnalyzer).toHaveBeenCalledTimes(1)
      expect(mic.analyzer.stop).not.toHaveBeenCalled()
    }

    runtime.dispose()
    runtime.dispose()
    if (timing === 'after') await mic.grant()

    for (const track of mic.tracks) expect(track.stop).toHaveBeenCalledTimes(1)
    expect(parent.querySelectorAll('canvas')).toHaveLength(1)
    expect(parent.firstChild).toBe(canvas)
    const expectedSetupCount = timing === 'before' ? 1 : 0
    expect(mic.createContext).toHaveBeenCalledTimes(expectedSetupCount)
    expect(mic.createAnalyzer).toHaveBeenCalledTimes(expectedSetupCount)
    expect(mic.analyzer.stop).toHaveBeenCalledTimes(expectedSetupCount)
    expect(mic.context.close).toHaveBeenCalledTimes(expectedSetupCount)
  })

  it('initializes global audio with a custom runtime sandbox and eval blocked', async () => {
    mockMicrophone()
    const setup = createAdapters()
    setup.adapters.createAudio.mockImplementation(defaultRuntimeAdapters.createAudio)
    const hostBin = vi.fn()
    vi.stubGlobal('a0', hostBin)
    const blockedEval = vi.fn(() => { throw new EvalError('eval blocked') })
    vi.stubGlobal('eval', blockedEval)

    const runtime = await TriodeRenderer.create({
      canvas: document.createElement('canvas'), adapters: setup.adapters, detectAudio: true,
      makeGlobal: true, autoLoop: false, enableStreamCapture: false, numOutputs: 1, numSources: 0,
    })
    try {
      expect(setup.adapters.createSandbox).toHaveBeenCalledTimes(1)
      expect(window.a0).not.toBe(hostBin)
      expect(window.a0()()).toBe(0)
    } finally {
      runtime.dispose()
    }
    expect(window.a0).toBe(hostBin)
    expect(blockedEval).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'a0', keepHost: true },
    { name: 'a1', keepHost: false },
  ])('releases failed audio binding $name before retrying startup', async ({ name, keepHost }) => {
    const mic = mockMicrophone()
    const setup = createAdapters()
    setup.adapters.createAudio.mockImplementation(defaultRuntimeAdapters.createAudio)
    const parent = document.createElement('div')
    const canvas = parent.appendChild(document.createElement('canvas'))
    const options = {
      canvas, adapters: setup.adapters, detectAudio: true, makeGlobal: true,
      autoLoop: false, enableStreamCapture: false, numOutputs: 1, numSources: 0,
    }
    const original = Object.getOwnPropertyDescriptor(window, name)
    const firstBin = Object.getOwnPropertyDescriptor(window, 'a0')
    const blocked = { value: vi.fn(), configurable: true, writable: false, enumerable: true }
    Object.defineProperty(window, name, blocked)

    try {
      await expect(TriodeRenderer.create(options)).rejects.toThrow(TypeError)
      expect(Object.getOwnPropertyDescriptor(window, name)).toEqual(blocked)
      if (name === 'a1') expect(Object.getOwnPropertyDescriptor(window, 'a0')).toEqual(firstBin)
      expect(Array.from(parent.children)).toEqual([canvas])
      expect(mic.getUserMedia).not.toHaveBeenCalled()
      expect(setup.outputs[0].dispose).toHaveBeenCalledTimes(1)
      expect(setup.presentation.dispose).toHaveBeenCalledTimes(1)
      expect(setup.renderer.dispose).toHaveBeenCalledTimes(1)

      const replacement = keepHost ? { ...blocked, value: vi.fn(), writable: true } : undefined
      if (replacement) Object.defineProperty(window, name, replacement)
      else delete window[name]

      const runtime = await TriodeRenderer.create(options)
      runtime.dispose()
      expect(Object.getOwnPropertyDescriptor(window, name)).toEqual(replacement)
      expect(Array.from(parent.children)).toEqual([canvas])
    } finally {
      if (original) Object.defineProperty(window, name, original)
      else delete window[name]
    }
  })

  it.each([false, true])('restores audio bin globals in either disposal order (latest first: %s)', latestFirst => {
    mockMicrophone()
    const hostBin = vi.fn()
    vi.stubGlobal('a0', hostBin)
    const first = new Audio({ parentEl: document.createElement('div'), numBins: 1 })
    const firstBinding = window.a0
    const second = new Audio({ parentEl: document.createElement('div'), numBins: 1 })
    const secondBinding = window.a0

    first.setBins(1)
    expect(window.a0).toBe(secondBinding)
    expect(firstBinding).not.toBe(secondBinding)
    const [early, late] = latestFirst ? [second, first] : [first, second]
    early.dispose()
    if (latestFirst) {
      first.fft[0] = 3
      expect(window.a0(2)()).toBe(6)
    } else {
      expect(window.a0).toBe(secondBinding)
    }
    late.dispose()
    first.setBins(1)
    expect(window.a0).toBe(hostBin)
  })
})
