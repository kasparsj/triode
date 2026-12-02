// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'

import EvalSandbox from '../../src/eval-sandbox.js'

afterEach(() => {
  delete window.foo
  delete window.speed
  delete window.update
})

describe('eval sandbox global ownership', () => {
  it('stacks global owners and restores prior values on destroy', () => {
    window.foo = 'base'

    const parentA = { foo: 'a' }
    const parentB = { foo: 'b' }

    const sandboxA = new EvalSandbox(parentA, true, ['foo'])
    const sandboxB = new EvalSandbox(parentB, true, ['foo'])

    expect(window.foo).toBe('b')

    sandboxB.destroy()
    expect(window.foo).toBe('a')

    sandboxA.destroy()
    expect(window.foo).toBe('base')
  })

  it.each(['covered', 'active'])('keeps edits on their owning sandbox when the %s owner leaves first', first => {
    const hostUpdate = () => 'host'
    const updateA = () => 'a'
    const updateB = () => 'b'
    const latestB = () => 'latest b'
    window.update = hostUpdate

    const parentA = { speed: 1, update: () => 'initial a' }
    const sandboxA = new EvalSandbox(parentA, true, ['speed', 'update'])
    let sandboxB: EvalSandbox | undefined
    try {
      window.speed = 2
      window.update = updateA
      const parentB = { speed: 1, update: () => 'initial b' }
      sandboxB = new EvalSandbox(parentB, true, ['speed', 'update'])

      window.speed = 3
      window.update = updateB
      sandboxA.tick()
      sandboxB.tick()
      expect(parentA).toEqual({ speed: 2, update: updateA })
      expect(parentB).toEqual({ speed: 3, update: updateB })

      window.speed = 5
      window.update = latestB
      sandboxA.set('speed', 4)
      expect(window.speed).toBe(5)
      expect(window.update).toBe(latestB)

      if (first === 'covered') {
        sandboxA.destroy()
        expect(window.speed).toBe(5)
        expect(window.update).toBe(latestB)
        sandboxB.tick()
      } else {
        sandboxB.destroy()
        expect(window.speed).toBe(4)
        expect(window.update).toBe(updateA)
        sandboxA.tick()
        expect(parentA).toEqual({ speed: 4, update: updateA })
      }
      expect(parentB).toEqual({ speed: 5, update: latestB })
    } finally {
      sandboxB?.destroy()
      sandboxA.destroy()
    }
    expect(window.update).toBe(hostUpdate)
    expect(Object.hasOwn(window, 'speed')).toBe(false)
  })

  it('tracks ownership per property and leaves non-global parents alone', () => {
    const parentA = { speed: 1, foo: 'a' }
    const parentB = { speed: 2 }
    const localParent = { speed: 3, foo: 'local' }
    const sandboxA = new EvalSandbox(parentA, true, ['speed', 'foo'])
    const sandboxB = new EvalSandbox(parentB, true, ['speed'])
    const local = new EvalSandbox(localParent, false, ['speed', 'foo'])
    try {
      window.speed = 4
      window.foo = 'edited a'
      sandboxA.tick()
      sandboxB.tick()
      local.tick()
      expect(parentA).toEqual({ speed: 1, foo: 'edited a' })
      expect(parentB.speed).toBe(4)
      expect(localParent).toEqual({ speed: 3, foo: 'local' })
    } finally {
      sandboxB.destroy()
      sandboxA.destroy()
      local.destroy()
    }
  })

  it('syncs user properties from window in tick() when global mode is enabled', () => {
    const parent = { speed: 1 }
    const sandbox = new EvalSandbox(parent, true, ['speed'])

    window.speed = 2.5
    sandbox.tick()

    expect(parent.speed).toBe(2.5)

    sandbox.destroy()
  })
})
