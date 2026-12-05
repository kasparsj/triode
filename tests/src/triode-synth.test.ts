// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'

import TriodeRenderer from '../../src/triode-synth.js'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('triode-synth live coding behavior', () => {
  it('propagates evaluator errors during continuous live mode', () => {
    const runtime = {
      liveMode: 'continuous',
      sandbox: {
        eval: vi.fn(() => {
          throw new Error('user-code-failure')
        }),
      },
    }

    expect(() => TriodeRenderer.prototype.eval.call(runtime, 'osc().out()')).toThrow(
      'user-code-failure'
    )
  })

  it('resets by default in restart mode and supports explicit eval overrides', () => {
    const runtime = {
      liveMode: 'restart',
      hush: vi.fn(),
      resetRuntime: vi.fn(),
      sandbox: {
        eval: vi.fn(),
      },
    }

    TriodeRenderer.prototype.eval.call(runtime, 'osc().out()')
    TriodeRenderer.prototype.eval.call(runtime, 'osc().out()', {
      mode: 'continuous',
      reset: false,
      hush: true,
    })

    expect(runtime.resetRuntime).toHaveBeenCalledTimes(1)
    expect(runtime.hush).toHaveBeenCalledTimes(1)
  })

  it('onFrame wires callback to update() and keeps chain-safe sandbox state', () => {
    const callback = vi.fn()
    const runtime = {
      synth: {
        time: 42,
      },
      sandbox: {
        set: vi.fn(),
      },
    }

    TriodeRenderer.prototype.onFrame.call(runtime, callback)

    runtime.synth.update(16)

    expect(callback).toHaveBeenCalledWith(16, 42)
    expect(runtime.sandbox.set).toHaveBeenCalledWith('update', runtime.synth.update)
  })

})

describe('triode-synth deterministic tick and non-fatal errors', () => {
  it('scopes output hooks to a runtime and presents installed or published frames once', () => {
    const makeRuntime = () => Object.assign(Object.create(TriodeRenderer.prototype), {
      _disposed: false,
      detectAudio: false,
      sandbox: { tick: vi.fn(), set: vi.fn() },
      synth: { time: 0, speed: 1, stats: {} },
      timeSinceLastUpdate: 0,
      width: 8,
      height: 6,
      clock: { step: () => 1 },
      s: [{ tick: vi.fn() }],
      o: [{ tick: vi.fn() }, { tick: vi.fn() }],
      renderer: {},
      output: {},
      isRenderingAll: false,
      presentation: { draw: vi.fn() },
      _handleRuntimeError: vi.fn(),
    })
    const runtime = makeRuntime()
    const other = makeRuntime()
    const skipped = vi.fn(() => false)
    const old = runtime.setOutputFrameHook(skipped)
    runtime.tick(16)
    expect(skipped).toHaveBeenCalledWith({ delta: 16, drawRetained: expect.any(Function) })
    expect(runtime.o[0].tick).not.toHaveBeenCalled()
    expect(runtime.presentation.draw).not.toHaveBeenCalled()
    other.tick(16)
    expect(other.o[0].tick).toHaveBeenCalledTimes(1)
    expect(other.presentation.draw).toHaveBeenCalledTimes(1)

    let lateDraw
    const replacement = vi.fn(({ drawRetained }) => {
      lateDraw = drawRetained
      drawRetained()
      expect(() => drawRetained()).toThrow('once inside')
    })
    const remove = runtime.setOutputFrameHook(replacement)
    old()
    runtime.tick(20)
    expect(replacement).toHaveBeenCalledWith({ delta: 20, drawRetained: expect.any(Function) })
    expect(runtime.o[0].tick).toHaveBeenCalledTimes(1)
    expect(runtime.o[1].tick).toHaveBeenCalledTimes(1)
    expect(runtime.presentation.draw).toHaveBeenCalledTimes(1)
    expect(() => lateDraw()).toThrow('inside the current frame')

    const selected = {}
    const removePublished = runtime.setOutputFrameHook(() => {
      runtime.output = selected
      return true
    })
    remove()
    runtime.tick(20)
    expect(runtime.o[0].tick).toHaveBeenCalledTimes(1)
    expect(runtime.presentation.draw).toHaveBeenCalledTimes(2)
    expect(runtime.presentation.draw).toHaveBeenLastCalledWith(runtime.renderer, selected, runtime.o, false)
    removePublished()
    let inspected = runtime.o[1]
    runtime.isRenderingAll = true
    const removeInspection = runtime.setOutputFrameHook(({ drawRetained }) => {
      drawRetained()
    }, { presentationOutput: () => inspected })
    runtime.tick(20)
    expect(runtime.o[0].tick).toHaveBeenCalledTimes(2)
    expect(runtime.o[1].tick).toHaveBeenCalledTimes(2)
    expect(runtime.presentation.draw).toHaveBeenCalledTimes(3)
    expect(runtime.presentation.draw).toHaveBeenLastCalledWith(runtime.renderer, inspected, runtime.o, false)
    expect(runtime.isRenderingAll).toBe(true)
    expect(runtime.output).toBe(selected)
    inspected = undefined
    runtime.tick(20)
    expect(runtime.presentation.draw).toHaveBeenLastCalledWith(runtime.renderer, selected, runtime.o, true)
    removeInspection()
    expect(runtime._handleRuntimeError).not.toHaveBeenCalled()
  })

  it('tick() advances synth time from injected clock and reports callback failures', () => {
    const updateError = new Error('update-failed')
    const afterUpdateError = new Error('after-update-failed')

    const runtime = {
      _disposed: false,
      sandbox: {
        tick: vi.fn(),
        set: vi.fn(),
      },
      detectAudio: false,
      synth: {
        time: 0,
        speed: 2,
        fps: undefined,
        stats: { fps: 0 },
        update: vi.fn(() => {
          throw updateError
        }),
        afterUpdate: vi.fn(() => {
          throw afterUpdateError
        }),
      },
      timeSinceLastUpdate: 0,
      s: [{ tick: vi.fn() }],
      o: [{ tick: vi.fn() }],
      _drawOutputs: TriodeRenderer.prototype._drawOutputs,
      isRenderingAll: false,
      frameState: TriodeRenderer.prototype.frameState,
      presentation: { draw: vi.fn() },
      saveFrame: false,
      canvasToImage: vi.fn(),
      _handleRuntimeError: vi.fn(),
      clock: {
        step: vi.fn(() => 4.2),
      },
    }

    TriodeRenderer.prototype.tick.call(runtime, 500)

    expect(runtime.clock.step).toHaveBeenCalledWith(500, 2)
    expect(runtime.synth.time).toBe(4.2)
    expect(runtime.sandbox.set).toHaveBeenCalledWith('time', 4.2)
    expect(runtime.synth.stats.fps).toBe(2)
    expect(runtime.s[0].tick).toHaveBeenCalledWith(4.2)
    expect(runtime.o[0].tick).toHaveBeenCalledTimes(1)
    expect(runtime.presentation.draw).toHaveBeenCalledTimes(1)
    expect(runtime.presentation.draw).toHaveBeenCalledWith(undefined, undefined, runtime.o, false)
    expect(runtime._handleRuntimeError).toHaveBeenNthCalledWith(
      1,
      updateError,
      'update'
    )
    expect(runtime._handleRuntimeError).toHaveBeenNthCalledWith(
      2,
      afterUpdateError,
      'afterUpdate'
    )
  })

  it('tick() traps top-level runtime errors and keeps loop alive', () => {
    const runtimeError = new Error('tick-failed')
    const runtime = {
      _disposed: false,
      sandbox: {
        tick: vi.fn(() => {
          throw runtimeError
        }),
      },
      _handleRuntimeError: vi.fn(),
      detectAudio: false,
      synth: {
        time: 0,
        speed: 1,
        stats: { fps: 0 },
      },
      timeSinceLastUpdate: 0,
      s: [],
      o: [],
      renderAll: { enabled: false },
      renderFbo: { enabled: false },
      composer: { render: vi.fn() },
      saveFrame: false,
      clock: {
        step: vi.fn(() => 0),
      },
    }

    expect(() => TriodeRenderer.prototype.tick.call(runtime, 16)).not.toThrow()
    expect(runtime._handleRuntimeError).toHaveBeenCalledWith(runtimeError, 'tick')
  })

  it('_handleRuntimeError forwards actionable context and survives handler failures', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = new Error('boom')
    const onError = vi.fn(() => {
      throw new Error('handler-failure')
    })
    const runtime = {
      synth: {
        time: 7,
        onError,
      },
      _runtimeErrorHandler: null,
      _getRuntimeErrorHandler: TriodeRenderer.prototype._getRuntimeErrorHandler,
    }

    expect(() =>
      TriodeRenderer.prototype._handleRuntimeError.call(runtime, error, 'update')
    ).not.toThrow()

    expect(onError).toHaveBeenCalledWith(error, {
      context: 'update',
      time: 7,
    })
    expect(warnSpy).toHaveBeenCalled()
  })

  it('_handleRuntimeError applies dedupe/rate policy and optional pause-on-error', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const freezeSpy = vi.fn()
    const onError = vi.fn()
    const now = vi
      .fn()
      .mockReturnValueOnce(100)
      .mockReturnValueOnce(200)
      .mockReturnValueOnce(1200)

    const runtime = {
      synth: {
        time: 9,
        onError,
      },
      errorPolicy: {
        maxPerSecond: 1,
        dedupeWindowMs: 1000,
        verbose: false,
        pauseOnError: true,
      },
      freeze: freezeSpy,
      _runtimeErrorCache: new Map(),
      _runtimeErrorWindowStart: 0,
      _runtimeErrorCount: 0,
      _maxRuntimeErrorCacheSize: 200,
      _runtimeErrorHandler: null,
      _nowMs: now,
      _trimRuntimeErrorCache: TriodeRenderer.prototype._trimRuntimeErrorCache,
      _shouldReportRuntimeError: TriodeRenderer.prototype._shouldReportRuntimeError,
      _getRuntimeErrorHandler: TriodeRenderer.prototype._getRuntimeErrorHandler,
    }

    TriodeRenderer.prototype._handleRuntimeError.call(runtime, new Error('boom'), 'update')
    TriodeRenderer.prototype._handleRuntimeError.call(runtime, new Error('boom'), 'update')
    TriodeRenderer.prototype._handleRuntimeError.call(runtime, new Error('boom'), 'update')

    expect(onError).toHaveBeenCalledTimes(2)
    expect(warnSpy).toHaveBeenCalledTimes(2)
    expect(freezeSpy).toHaveBeenCalledTimes(2)
  })
})

describe('triode-synth reset/dispose/hot-reload controls', () => {
  it('resetRuntime() clears frame state and resets deterministic clock', () => {
    const runtime = {
      _disposed: false,
      hush: vi.fn(),
      synth: {
        time: 22,
        stats: { fps: 120 },
      },
      sandbox: {
        set: vi.fn(),
      },
      timeSinceLastUpdate: 40,
      _time: 99,
      clock: {
        reset: vi.fn(() => 0),
      },
    }

    TriodeRenderer.prototype.resetRuntime.call(runtime)

    expect(runtime.hush).toHaveBeenCalledTimes(1)
    expect(runtime.clock.reset).toHaveBeenCalledWith(0)
    expect(runtime.synth.time).toBe(0)
    expect(runtime.timeSinceLastUpdate).toBe(0)
    expect(runtime._time).toBe(0)
    expect(runtime.synth.stats.fps).toBe(0)
    expect(runtime.sandbox.set).toHaveBeenCalledWith('time', 0)
  })

  it('resetRuntime() supports granular options', () => {
    const runtime = {
      _disposed: false,
      hush: vi.fn(),
      synth: {
        time: 22,
        stats: { fps: 120 },
      },
      sandbox: {
        set: vi.fn(),
      },
      timeSinceLastUpdate: 40,
      _time: 99,
      clock: {
        reset: vi.fn(() => 0),
      },
    }

    TriodeRenderer.prototype.resetRuntime.call(runtime, {
      time: false,
      hooks: false,
      outputs: false,
      sources: false,
    })

    expect(runtime.hush).not.toHaveBeenCalled()
    expect(runtime.clock.reset).not.toHaveBeenCalled()
    expect(runtime.sandbox.set).not.toHaveBeenCalled()
  })

  it('liveGlobals() toggles makeGlobal state and helper installation', () => {
    const runtime = {
      makeGlobal: false,
      synth: {
        foo: 1,
        bar: 2,
      },
      sandbox: {
        makeGlobal: false,
        add: vi.fn(),
        destroy: vi.fn(),
      },
      _installGlobalHelpers: vi.fn(),
      _installMathHelpers: vi.fn(),
      _restoreGlobalHelpers: vi.fn(),
      _restoreMathHelpers: vi.fn(),
    }

    const enabled = TriodeRenderer.prototype.liveGlobals.call(runtime, true)
    expect(enabled).toBe(true)
    expect(runtime.makeGlobal).toBe(true)
    expect(runtime.sandbox.makeGlobal).toBe(true)
    expect(runtime.sandbox.add).toHaveBeenCalledTimes(2)
    expect(runtime._installGlobalHelpers).toHaveBeenCalledTimes(1)
    expect(runtime._installMathHelpers).toHaveBeenCalledTimes(1)

    const disabled = TriodeRenderer.prototype.liveGlobals.call(runtime, false)
    expect(disabled).toBe(false)
    expect(runtime.makeGlobal).toBe(false)
    expect(runtime.sandbox.makeGlobal).toBe(false)
    expect(runtime.sandbox.destroy).toHaveBeenCalledTimes(1)
    expect(runtime._restoreGlobalHelpers).toHaveBeenCalledTimes(1)
    expect(runtime._restoreMathHelpers).toHaveBeenCalledTimes(1)
  })

  it('dispose() is idempotent and clears stream/renderer/runtime references', () => {

    const trackStop = vi.fn()
    const recorderStop = vi.fn()

    const loopStop = vi.fn()
    const runtime = {
      _disposed: false,
      _loop: { stop: loopStop },
      synth: {
        vidRecorder: {
          mediaRecorder: {
            state: 'recording',
            stop: recorderStop,
          },
        },
      },
      captureStream: {
        getTracks: () => [{ stop: trackStop }],
      },
      s: [{ clear: vi.fn() }],
      o: [{ dispose: vi.fn() }],
      presentation: { dispose: vi.fn() },
      renderer: { dispose: vi.fn() },
      sandbox: { destroy: vi.fn() },
      _restoreGlobalHelpers: vi.fn(),
      _restoreMathHelpers: vi.fn(),
      canvas: {
        _triodeInputRuntime: null,
        _hydraInputRuntime: null,
      },
    }
    runtime.canvas._triodeInputRuntime = runtime
    runtime.canvas._hydraInputRuntime = runtime

    TriodeRenderer.prototype.dispose.call(runtime)
    TriodeRenderer.prototype.dispose.call(runtime)

    expect(runtime._disposed).toBe(true)
    expect(loopStop).toHaveBeenCalledTimes(1)
    expect(recorderStop).toHaveBeenCalledTimes(1)
    expect(trackStop).toHaveBeenCalledTimes(1)
    expect(runtime.s[0].clear).toHaveBeenCalledTimes(1)
    expect(runtime.o[0].dispose).toHaveBeenCalledTimes(1)
    expect(runtime.presentation.dispose).toHaveBeenCalledTimes(1)
    expect(runtime.renderer.dispose).toHaveBeenCalledTimes(1)
    expect(runtime.sandbox.destroy).toHaveBeenCalledTimes(1)
    expect(runtime.canvas._triodeInputRuntime).toBeNull()
    expect(runtime.canvas._hydraInputRuntime).toBeNull()
  })
})
