export function installBrowserMocks({ query = () => [] } = {}) {
  const calls = [];
  class Observer { constructor(callback) { this.callback = callback; calls.push(["observer:new", this]); } observe(...args) { calls.push(["observer:observe", ...args]); } disconnect() { calls.push(["observer:disconnect", this]); } }
  const target = new EventTarget();
  const commandPalette = { addCommand: ({ label, callback }) => calls.push(["command:add", label, callback]), removeCommand: ({ label }) => calls.push(["command:remove", label]) };
  Object.assign(target, { roamAlphaAPI: { data: { q: query, block: { update: async (...args) => calls.push(["block:update", ...args]) } }, ui: { commandPalette, getFocusedBlock: () => null } } });
  globalThis.window = target;
  globalThis.document = { body: {} };
  globalThis.MutationObserver = Observer;
  const values = new Map();
  globalThis.localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
  return { calls, values };
}
export function extensionApi(calls, initial = {}, canSet = true) {
  const values = new Map(Object.entries(initial));
  return { values, settings: { canSet, get: (key) => values.get(key) ?? null, set: async (key, value) => { calls.push(["setting:set", key, value]); values.set(key, structuredClone(value)); }, panel: { create: async (config) => calls.push(["panel:create", config]) } }, ui: { commandPalette: { addCommand: ({ label, callback }) => calls.push(["command:add", label, callback]), removeCommand: ({ label }) => calls.push(["command:remove", label]) } } };
}
