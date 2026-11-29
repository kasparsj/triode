// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'

const {
  MockEffectComposer,
  MockClearPass,
  MockTriodeFadePass,
  MockTriodeMaterialPass,
  fxAdd,
} = vi.hoisted(() => {
  const fxAdd = vi.fn((options) => {
    if (options && options.composer) {
      options.composer.addPass({
        dispose: vi.fn(),
        marker: 'fx-pass',
        setSize: vi.fn(),
      })
    }
  })


  class MockClearPass {
    setSize = vi.fn()
    render = vi.fn()
    dispose = vi.fn()
  }

  class MockTriodeFadePass {
    setSize = vi.fn()
    dispose = vi.fn()
    constructor(autoClear, uniforms) {
      this.autoClear = autoClear
      this.uniforms = uniforms
    }
  }

  class MockTriodeMaterialPass {
    static allocations: MockTriodeMaterialPass[] = []
    clear = false
    setSize = vi.fn()
    dispose = vi.fn()
    constructor(options) {
      Object.assign(this, options)
      MockTriodeMaterialPass.allocations.push(this)
    }
  }

  const createRenderTarget = (name = 'rt') => ({
    isRenderTarget: true,
    name,
    texture: { name: `${name}.texture` },
    clone() {
      return createRenderTarget(`${name}.clone`)
    },
    setSize: vi.fn(),
    dispose: vi.fn(),
  })

  class MockEffectComposer {
    constructor(renderer, renderTarget = createRenderTarget('composer')) {
      this.renderer = renderer
      this.renderTarget1 = renderTarget
      this.renderTarget2 = renderTarget.clone()
      this.writeBuffer = this.renderTarget1
      this.readBuffer = this.renderTarget2
      this.passes = []
      this.renderToScreen = false
      this.setSize = vi.fn()
      this.render = vi.fn()
      this.dispose = vi.fn()
    }

    addPass(pass) {
      this.passes.push(pass)
    }
  }

  return {
    MockEffectComposer,
    MockClearPass,
    MockTriodeFadePass,
    MockTriodeMaterialPass,
    fxAdd,
  }
})

vi.mock('three/examples/jsm/postprocessing/EffectComposer.js', () => ({
  EffectComposer: MockEffectComposer,
}))

vi.mock('three/examples/jsm/postprocessing/ClearPass.js', () => ({
  ClearPass: MockClearPass,
}))

vi.mock('../../src/three/TriodePass.js', () => ({
  TriodeFadePass: MockTriodeFadePass,
  TriodeMaterialPass: MockTriodeMaterialPass,
}))

vi.mock('../../src/three/fx.js', () => ({
  add: fxAdd,
}))

import Output from '../../src/output.js'

describe('output adapter interactions', () => {
  it.each([1, 0.25])('installs and disposes one material pass for clear(%s)', (amount) => {
    const output = Object.assign(Object.create(Output.prototype), {
      composer: new MockEffectComposer({}),
      uniforms: {},
    })
    const start = MockTriodeMaterialPass.allocations.length

    output._set([{ autoClear: { amount } }])

    const passes = output.composer.passes
    const materialPass = passes.at(-1)
    expect(materialPass).toBeInstanceOf(MockTriodeMaterialPass)
    expect(materialPass.clear).toBe(amount === 1)
    expect(MockTriodeMaterialPass.allocations.slice(start)).toEqual([materialPass])
    expect(passes).toHaveLength(amount === 1 ? 1 : 2)
    if (amount < 1) expect(passes[0]).toBeInstanceOf(MockTriodeFadePass)
    output.stop()
    for (const pass of passes) expect(pass.dispose).toHaveBeenCalledTimes(1)
    expect(output.composer.passes).toEqual([])
  })

  it('builds render passes via _set() and preserves explicit renderTarget at terminal pass', () => {
    const output = {
      stop: vi.fn(),
      _preparePasses: Output.prototype._preparePasses,
      _installPasses: Output.prototype._installPasses,
      composer: new MockEffectComposer({}),
      uniforms: { time: { value: 0 } },
      _autoClear: { amount: 0.5, color: 0 },
    }

    Output.prototype._set.call(
      output,
      [
        {
          fx: { bloom: true },
          autoClear: { amount: 0.5 },
          renderTarget: { id: 'manual-target' },
        },
      ]
    )

    expect(output.stop).toHaveBeenCalledTimes(1)
    expect(fxAdd).toHaveBeenCalledTimes(1)

    const passes = output.composer.passes
    expect(passes.some((pass) => pass instanceof MockTriodeFadePass)).toBe(true)
    const terminalPass = passes[passes.length - 1]

    const materialPass = passes.find((pass) => pass instanceof MockTriodeMaterialPass)
    expect(materialPass.renderTarget).toBeNull()
    expect(terminalPass.renderTarget).toEqual({ id: 'manual-target' })
  })

  it('ticks the composer and clears both targets', () => {
    const output = {
      composer: new MockEffectComposer({}),
      render: Output.prototype.render,
    }

    Output.prototype.tick.call(output)
    expect(output.composer.render).toHaveBeenCalledTimes(1)
    expect(Output.prototype.clearNow.call(output)).toBe(output)
  })

  it('creates offscreen textures in renderTexture() without real renderer resources', () => {
    const previousTexComposer = {
      dispose: vi.fn(),
    }

    const output = {
      composer: new MockEffectComposer({}),
      synth: { renderer: {} },
      createFbo: vi.fn(() => ({
        isRenderTarget: true,
        texture: { id: 'offscreen-texture' },
        clone: vi.fn(() => ({
          isRenderTarget: true,
          texture: { id: 'offscreen-clone' },
          clone: vi.fn(),
          setSize: vi.fn(),
          dispose: vi.fn(),
        })),
        setSize: vi.fn(),
        dispose: vi.fn(),
      })),
      render: vi.fn(),
      stop: vi.fn(),
      texComposer: previousTexComposer,
    }

    output.composer.passes.push({ dispose: vi.fn() }, { dispose: vi.fn() })

    const texture = Output.prototype.renderTexture.call(output, {
      render: true,
      stop: true,
      disposePrev: true,
      width: 512,
      height: 512,
    })

    expect(output.createFbo).toHaveBeenCalledWith({ width: 512, height: 512 })
    expect(output.render).toHaveBeenCalledTimes(1)
    expect(output.stop).toHaveBeenCalledTimes(1)
    expect(previousTexComposer.dispose).toHaveBeenCalledTimes(1)
    expect(texture).toEqual({ id: 'offscreen-clone' })
  })
})
