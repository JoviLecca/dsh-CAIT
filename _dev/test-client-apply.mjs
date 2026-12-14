// The client half is a `window.__ModuleLoader__` bundle: DSH loads it with a
// `require` that only knows what the runtime exposes. Run that contract here so
// a runtime change (a renamed service, a dropped slot, a moved require target)
// fails in CI instead of showing up as an empty sidebar in the running app.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { buildClientSource } from '../scripts/lib/client-source.mjs'

const require = createRequire(import.meta.url)
const React = require('react')

const registrations = []
const window = {
  __ModuleLoader__: {
    load(registration) {
      registrations.push(registration)
    },
  },
}
window.window = window

const sandbox = {
  window,
  console,
  setTimeout,
  clearTimeout,
  document: undefined,
  navigator: undefined,
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(await buildClientSource(), sandbox, { filename: 'client.js' })

assert.equal(registrations.length, 1, 'the bundle must register exactly one module')
const registration = registrations[0]
assert.equal(registration.id, 'dsh-cait')

const plugin = registration.factory((specifier) => {
  if (specifier === 'react') return React
  throw new Error(`unexpected require from the client runtime: ${specifier}`)
})

// Copied out of the sandbox realm so the comparison uses this realm's Array.
assert.deepEqual([...plugin.inject], ['slots', 'locale'])
assert.equal(typeof plugin.apply, 'function')

const calls = []
const registered = []
const ctx = {
  effect(factory) {
    calls.push('effect')
    return factory()
  },
  slots: {
    inject(name, callback) {
      calls.push(`slots.inject ${name}`)
      return callback()
    },
    register(options, component) {
      calls.push(`slots.register ${options.name}`)
      registered.push({ options, component })
      return () => {}
    },
  },
  locale: {
    register(namespace, lang) {
      calls.push(`locale.register ${namespace} ${lang}`)
    },
    bind(namespace) {
      calls.push(`locale.bind ${namespace}`)
      return (key) => key
    },
    subscribe() {
      calls.push('locale.subscribe')
      return () => {}
    },
    getSnapshot: () => ({ active: 'zh' }),
  },
}

plugin.apply(ctx)

// Both surfaces CAIT owns must be claimed, and the components must be
// renderable functions rather than something the slot contract cannot mount.
assert.deepEqual(
  registered.map((entry) => entry.options.name),
  ['sidebar.panellist', 'main'],
)
assert.equal(registered[0].options.id, 'dsh-cait')
assert.equal(registered[1].options.key, 'dsh-cait')
for (const entry of registered) assert.equal(typeof entry.component, 'function')

// Three dictionaries registered and bound once: the workbench translates itself
// through `locale`, and a missing dictionary leaves 'auto' stuck in English.
assert.equal(calls.filter((call) => call.startsWith('locale.register dsh-cait')).length, 3)
assert.equal(calls.includes('locale.bind dsh-cait'), true)

console.log('client bundle applies:', calls.join(', '))
