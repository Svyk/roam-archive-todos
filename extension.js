/* Roam Archive TODOs v1.0.0 | MIT | generated from src/ */

// src/core.js
var DEFAULTS = { enabled: true, debounceMs: 1e3, betweenUpdateMs: 50, betweenPageMs: 200 };
var STORAGE_KEY = "archive-todos:settings";
var NAMESPACE = "archive-todos";
function extractArchivedPageReferences(text) {
  const pages = [];
  const source = String(text || "");
  const patterns = [
    /\[\[([^\]]+)\]\][ \t]*#archive\b/gi,
    /\[\[([^\]]+)\]\][^\r\n]*?#archive\b/gi
  ];
  for (const regex of patterns) {
    let match;
    while (match = regex.exec(source)) {
      const title = match[1].trim();
      if (title && !pages.includes(title)) pages.push(title);
    }
  }
  return pages;
}
var convertTodoToDone = (text) => String(text || "").replace(/\{\{\[\[TODO\]\]\}\}/g, "{{[[DONE]]}}");
function createArchiveRuntime({ extensionAPI, settings = { ...DEFAULTS } }) {
  const api = () => window.roamAlphaAPI;
  const commandPalette = extensionAPI?.ui?.commandPalette ?? api()?.ui?.commandPalette;
  const commandLabels = /* @__PURE__ */ new Set();
  const timers = /* @__PURE__ */ new Set();
  const waitResolvers = /* @__PURE__ */ new Map();
  let observer = null;
  let started = false;
  let generation = 0;
  const later = (fn, ms) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
    return timer;
  };
  const wait = (ms) => new Promise((resolve) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      waitResolvers.delete(timer);
      resolve();
    }, ms);
    timers.add(timer);
    waitResolvers.set(timer, resolve);
  });
  function getTodoBlocksOnPage(pageTitle) {
    if (!pageTitle) return [];
    try {
      return api().data.q(
        `[:find ?uid ?string
          :in $ ?pageTitle
          :where
          [?page :node/title ?pageTitle]
          [?page :block/children* ?block]
          [?block :block/uid ?uid]
          [?block :block/string ?string]
          [(clojure.string/includes? ?string "{{[[TODO]]}}")] ]`,
        pageTitle
      ) || [];
    } catch (error) {
      console.error("[archive-todos] scoped TODO query failed", error);
      return [];
    }
  }
  async function markAllTodosAsDoneOnPage(pageTitle, runGeneration = generation) {
    const todos = getTodoBlocksOnPage(pageTitle);
    for (const [uid, string] of todos) {
      if (!started || runGeneration !== generation) return;
      const updated = convertTodoToDone(string);
      if (updated === string) continue;
      try {
        await api().data.block.update({ block: { uid, string: updated } });
      } catch (error) {
        console.error(`[archive-todos] failed updating ${uid}`, error);
      }
      if (settings.betweenUpdateMs > 0) await wait(settings.betweenUpdateMs);
    }
  }
  async function processPages(pages) {
    const runGeneration = generation;
    for (const title of [...new Set(pages)]) {
      if (!started || runGeneration !== generation) return;
      await markAllTodosAsDoneOnPage(title, runGeneration);
      if (settings.betweenPageMs > 0) await wait(settings.betweenPageMs);
    }
  }
  function schedulePages(pages) {
    if (!settings.enabled || !pages.length) return;
    const prior = window.archivePageRefTimeout;
    if (prior) {
      clearTimeout(prior);
      timers.delete(prior);
    }
    const timer = later(() => {
      if (window.archivePageRefTimeout === timer) delete window.archivePageRefTimeout;
      processPages(pages);
    }, Math.max(0, Number(settings.debounceMs) || 0));
    window.archivePageRefTimeout = timer;
  }
  function pagesFromMutation(mutation) {
    const pages = [];
    if (mutation.type === "characterData") {
      const current = extractArchivedPageReferences(mutation.target?.textContent);
      const old = extractArchivedPageReferences(mutation.oldValue);
      pages.push(...current.filter((title) => !old.includes(title)));
    } else if (mutation.type === "childList") {
      for (const node of mutation.addedNodes || []) pages.push(...extractArchivedPageReferences(node.textContent));
    }
    return pages;
  }
  function registerCommand(label, callback) {
    try {
      commandPalette?.removeCommand?.({ label });
    } catch {
    }
    commandPalette?.addCommand?.({ label, callback });
    commandLabels.add(label);
  }
  function start() {
    if (started) return;
    started = true;
    generation += 1;
    const prior = window[`${NAMESPACE}_cleanup`];
    if (typeof prior === "function" && prior !== stop) try {
      prior();
    } catch {
    }
    window[`${NAMESPACE}_cleanup`] = stop;
    window[`${NAMESPACE}_state`] = { settings, processPages, getTodoBlocksOnPage };
    registerCommand("Archive TODOs: process focused block", () => {
      const focused = api().ui.getFocusedBlock?.();
      schedulePages(extractArchivedPageReferences(focused?.["block-string"] || focused?.string || ""));
    });
    if (!settings.enabled || !globalThis.MutationObserver || !document?.body) return;
    observer = new MutationObserver((mutations) => schedulePages(mutations.flatMap(pagesFromMutation)));
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, characterDataOldValue: true });
  }
  function stop() {
    if (!started) return;
    started = false;
    generation += 1;
    observer?.disconnect();
    observer = null;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    for (const resolve of waitResolvers.values()) resolve();
    waitResolvers.clear();
    if (window.archivePageRefTimeout) {
      clearTimeout(window.archivePageRefTimeout);
      delete window.archivePageRefTimeout;
    }
    for (const label of commandLabels) try {
      commandPalette?.removeCommand?.({ label });
    } catch {
    }
    commandLabels.clear();
    if (window[`${NAMESPACE}_cleanup`] === stop) delete window[`${NAMESPACE}_cleanup`];
    if (window[`${NAMESPACE}_state`]?.settings === settings) delete window[`${NAMESPACE}_state`];
  }
  return { start, stop, settings, getTodoBlocksOnPage, markAllTodosAsDoneOnPage, processPages };
}

// src/extension.js
var VERSION = "1.0.0";
var SETTINGS_KEY = "settings";
var activeRuntime = null;
async function migrateSettings(extensionAPI) {
  let legacy = {};
  try {
    legacy = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null") || {};
  } catch {
  }
  const stored = extensionAPI.settings.get(SETTINGS_KEY);
  const effective = { ...DEFAULTS, ...legacy, ...stored && typeof stored === "object" ? stored : {} };
  if ((!stored || typeof stored !== "object") && extensionAPI.settings.canSet !== false) await extensionAPI.settings.set(SETTINGS_KEY, effective);
  return effective;
}
async function createPanel(extensionAPI, runtime) {
  const field = (id, name, type = "input") => ({
    id,
    name,
    description: "Archive TODOs automation",
    action: { type, onChange: async (event) => {
      const raw = type === "switch" ? Boolean(event.target.checked) : Number(event.target.value);
      runtime.settings[id] = raw;
      if (extensionAPI.settings.canSet !== false) await extensionAPI.settings.set(SETTINGS_KEY, runtime.settings);
    } }
  });
  await extensionAPI.settings.panel.create({ tabTitle: "Archive TODOs", settings: [
    field("enabled", "Enabled", "switch"),
    field("debounceMs", "Detection debounce (ms)"),
    field("betweenUpdateMs", "Delay between block updates (ms)"),
    field("betweenPageMs", "Delay between pages (ms)")
  ] });
}
async function onload({ extensionAPI }) {
  activeRuntime?.stop();
  const settings = await migrateSettings(extensionAPI);
  const runtime = createArchiveRuntime({ extensionAPI, settings });
  activeRuntime = runtime;
  await createPanel(extensionAPI, runtime);
  runtime.start();
  return () => {
    if (activeRuntime === runtime) activeRuntime = null;
    runtime.stop();
  };
}
function onunload() {
  const runtime = activeRuntime;
  activeRuntime = null;
  runtime?.stop();
}
var extension_default = { onload, onunload };
export {
  SETTINGS_KEY,
  VERSION,
  extension_default as default,
  migrateSettings,
  onload,
  onunload
};
