import { describe, expect, it, vi } from 'vitest'

import { autoClearMixin, sourceMixin } from '../../../src/lib/mixins.js'

describe('lib/mixins source chaining', () => {
  it('out() compiles and writes passes to default output when output is omitted', () => {
    const defaultOutput = {
      _set: vi.fn(),
    }
    const source = {
      defaultOutput,
      output: null,
      compile: vi.fn(() => ['pass']),
    }

    const result = sourceMixin.out.call(source)

    expect(result).toBe(source)
    expect(source.output).toBe(defaultOutput)
    expect(source.compile).toHaveBeenCalledTimes(1)
    expect(defaultOutput._set).toHaveBeenCalledWith(['pass'], {})
  })

  it.each(['out', 'render'] as const)('%s() accepts a positional output with layers', (method) => {
    const defaultOutput = { _set: vi.fn() }
    const targetOutput = { _set: vi.fn(), layers: [], cssRenderer: null }
    const source = {
      defaultOutput,
      output: null,
      compile: vi.fn(() => ['pass']),
      out: sourceMixin.out,
    }
    const options = { cssRenderer: '2d' }

    expect(sourceMixin[method].call(source, targetOutput, options)).toBe(source)
    expect(source.output).toBe(targetOutput)
    expect(targetOutput._set).toHaveBeenCalledExactlyOnceWith(['pass'], options)
    expect(defaultOutput._set).not.toHaveBeenCalled()
  })

  it.each(['to', 'output'])('routes an options object using %s', (destination) => {
    const defaultOutput = { _set: vi.fn() }
    const targetOutput = { _set: vi.fn(), layers: [] }
    const source = {
      defaultOutput,
      output: null,
      compile: vi.fn(() => ['pass']),
      out: sourceMixin.out,
    }

    sourceMixin.render.call(
      source,
      {
        [destination]: targetOutput,
        target: 'rt',
        autoClear: 0.5,
      },
      { fx: { bloom: true } }
    )

    expect(source.output).toBe(targetOutput)
    expect(defaultOutput._set).not.toHaveBeenCalled()
    expect(targetOutput._set).toHaveBeenCalledExactlyOnceWith(['pass'], {
      renderTarget: 'rt',
      autoClear: 0.5,
      fx: { bloom: true },
    })
  })

  it('routes options without a destination to the default output', () => {
    const defaultOutput = { _set: vi.fn() }
    const source = {
      defaultOutput,
      output: null,
      compile: vi.fn(() => ['pass']),
    }

    sourceMixin.out.call(source, { autoClear: 0.5 })

    expect(source.output).toBe(defaultOutput)
    expect(defaultOutput._set).toHaveBeenCalledExactlyOnceWith(['pass'], {
      autoClear: 0.5,
    })
  })

  it('tex() lazily renders once and returns render texture output', () => {
    const output = {
      renderTexture: vi.fn(() => 'texture-result'),
    }
    const source = {
      output: null,
      out: vi.fn((_output, options) => {
        source.output = output
        return source
      }),
    }

    const texture = sourceMixin.tex.call(source, undefined, { stop: false })

    expect(source.out).toHaveBeenCalledTimes(1)
    expect(output.renderTexture).toHaveBeenCalledWith({ stop: false })
    expect(texture).toBe('texture-result')
  })

  it('routes compile failures through runtime error handling when available', () => {
    const output = {
      _set: vi.fn(() => {
        throw new Error('shader failed to link')
      }),
    }
    const runtime = {
      _handleRuntimeError: vi.fn(),
    }
    const source = {
      defaultOutput: output,
      output: null,
      compile: vi.fn(() => ['pass']),
      synth: {
        _getRuntime: () => runtime,
      },
      transforms: [{ name: 'osc' }, { name: 'rotateDeg' }],
    }

    sourceMixin.out.call(source)

    expect(runtime._handleRuntimeError).toHaveBeenCalledWith(
      expect.any(Error),
      'compile'
    )
  })
})

describe('lib/mixins auto clear defaults', () => {
  it('autoClear() and clear() keep chain semantics and defaults', () => {
    const value = {
      autoClear: autoClearMixin.autoClear,
    }

    const autoResult = autoClearMixin.autoClear.call(value)
    expect(autoResult).toBe(value)
    expect(value._autoClear).toEqual({ amount: 1, color: 0 })

    const clearResult = autoClearMixin.clear.call(value, 0.25, 0x101010, {
      premultiplyAlpha: true,
    })
    expect(clearResult).toBe(value)
    expect(value._autoClear).toEqual({
      amount: 0.25,
      color: 0x101010,
      premultiplyAlpha: true,
    })
  })
})
