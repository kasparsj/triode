// handles code evaluation and attaching relevant objects to global and evaluation contexts
// SPDX-License-Identifier: AGPL-3.0-only
// Derived in part from hydra-synth/src/eval-sandbox.js (https://github.com/hydra-synth/hydra-synth).

import Sandbox from './lib/sandbox.js'
import ArrayUtils from './lib/array-utils.js'

const MISSING_GLOBAL = Symbol('triode-missing-global')
const globalBindings = new Map()

const setWindowGlobal = (name, value) => {
  if (value === MISSING_GLOBAL) {
    delete window[name]
  } else {
    window[name] = value
  }
}

const ensureGlobalBinding = (name) => {
  let binding = globalBindings.get(name)
  if (!binding) {
    binding = {
      base: Object.prototype.hasOwnProperty.call(window, name)
        ? window[name]
        : MISSING_GLOBAL,
      owners: [],
    }
    globalBindings.set(name, binding)
  }
  return binding
}

const syncGlobalOwner = (name, entry) => {
  if (entry?.owner.userProps.includes(name)) {
    entry.value = window[name]
    entry.owner.parent[name] = entry.value
  }
}

const registerGlobalOwner = (name, owner, value) => {
  const binding = ensureGlobalBinding(name)
  const current = binding.owners.at(-1)
  const ownerEntry = binding.owners.find((entry) => entry.owner === owner)
  if (ownerEntry) {
    ownerEntry.value = value
    if (ownerEntry !== current) return
  } else {
    // Capture edits made between ticks before another owner replaces the window value.
    syncGlobalOwner(name, current)
    binding.owners.push({ owner, value })
  }
  setWindowGlobal(name, value)
}

const unregisterGlobalOwner = (name, owner) => {
  const binding = globalBindings.get(name)
  if (!binding) return
  const index = binding.owners.findIndex((entry) => entry.owner === owner)
  if (index === -1) return
  const current = binding.owners.at(-1)
  const [removed] = binding.owners.splice(index, 1)
  if (removed !== current) return

  syncGlobalOwner(name, removed)
  const next = binding.owners.at(-1)
  if (next) {
    setWindowGlobal(name, next.value)
  } else {
    setWindowGlobal(name, binding.base)
    globalBindings.delete(name)
  }
}

class EvalSandbox {
  constructor(parent, makeGlobal, userProps = []) {
    this.makeGlobal = makeGlobal
    this.sandbox = Sandbox(parent)
    this.parent = parent
    this.userProps = userProps
    this.boundGlobalProps = new Set()
    var properties = Object.keys(parent)
    properties.forEach((property) => this.add(property))
  }

  _bindGlobal(name, value) {
    if (!this.makeGlobal) return
    try {
      registerGlobalOwner(name, this, value)
    } catch (error) {
      // Registration can fail when the host prevents writing to the property.
      // Drop the attempted owner without writing to that property again.
      const binding = globalBindings.get(name)
      if (binding && !this.boundGlobalProps.has(name)) {
        binding.owners = binding.owners.filter((entry) => entry.owner !== this)
        if (binding.owners.length === 0) globalBindings.delete(name)
      }
      throw error
    }
    this.boundGlobalProps.add(name)
  }

  add(name) {
    if (this.makeGlobal) {
      this._bindGlobal(name, this.parent[name])
    }
    // this.sandbox.addToContext(name, `parent.${name}`)
  }

// sets on window as well as synth object if global (not needed for objects, which can be set directly)

  set(property, value) {
    if(this.makeGlobal) {
      this._bindGlobal(property, value)
    }
    this.parent[property] = value
  }

  tick() {
    if (!this.makeGlobal) return
    this.userProps.forEach((property) => {
      const current = globalBindings.get(property)?.owners.at(-1)
      if (current?.owner === this) syncGlobalOwner(property, current)
    })
  }

  eval(code) {
    this.sandbox.eval(code)
  }

  destroy() {
    if (!this.makeGlobal) return
    this.boundGlobalProps.forEach((key) => {
      unregisterGlobalOwner(key, this)
    })
    this.boundGlobalProps.clear()
  }
}

export default EvalSandbox
