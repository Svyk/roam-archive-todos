export const DEFAULTS = { enabled: true, debounceMs: 1000, betweenUpdateMs: 50, betweenPageMs: 200 };
export const STORAGE_KEY = "archive-todos:settings";
const NAMESPACE = "archive-todos";

export function extractArchivedPageReferences(text) {
  const pages = [];
  const source = String(text || "");
  // Preserve the legacy pass order: collect strict adjacent tags first, then
  // apply the broader same-line fallback. Neither pass crosses a newline.
  const patterns = [
    /\[\[([^\]]+)\]\][ \t]*#archive\b/gi,
    /\[\[([^\]]+)\]\][^\r\n]*?#archive\b/gi,
  ];
  for (const regex of patterns) {
    let match;
    while ((match = regex.exec(source))) {
      const title = match[1].trim();
      if (title && !pages.includes(title)) pages.push(title);
    }
  }
  return pages;
}

export const convertTodoToDone = (text) => String(text || "").replace(/\{\{\[\[TODO\]\]\}\}/g, "{{[[DONE]]}}");

export function createArchiveRuntime({ extensionAPI, settings = { ...DEFAULTS } }) {
  const api = () => window.roamAlphaAPI;
  const commandPalette = extensionAPI?.ui?.commandPalette ?? api()?.ui?.commandPalette;
  const commandLabels = new Set();
  const timers = new Set();
  const waitResolvers = new Map();
  let observer = null;
  let started = false;
  let generation = 0;

  const later = (fn, ms) => {
    const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms);
    timers.add(timer);
    return timer;
  };
  const wait = (ms) => new Promise((resolve) => {
    const timer = setTimeout(() => { timers.delete(timer); waitResolvers.delete(timer); resolve(); }, ms);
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
        pageTitle,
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
      try { await api().data.block.update({ block: { uid, string: updated } }); }
      catch (error) { console.error(`[archive-todos] failed updating ${uid}`, error); }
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
    if (prior) { clearTimeout(prior); timers.delete(prior); }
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
    try { commandPalette?.removeCommand?.({ label }); } catch {}
    commandPalette?.addCommand?.({ label, callback });
    commandLabels.add(label);
  }

  function start() {
    if (started) return;
    started = true;
    generation += 1;
    const prior = window[`${NAMESPACE}_cleanup`];
    if (typeof prior === "function" && prior !== stop) try { prior(); } catch {}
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
    if (window.archivePageRefTimeout) { clearTimeout(window.archivePageRefTimeout); delete window.archivePageRefTimeout; }
    for (const label of commandLabels) try { commandPalette?.removeCommand?.({ label }); } catch {}
    commandLabels.clear();
    if (window[`${NAMESPACE}_cleanup`] === stop) delete window[`${NAMESPACE}_cleanup`];
    if (window[`${NAMESPACE}_state`]?.settings === settings) delete window[`${NAMESPACE}_state`];
  }

  return { start, stop, settings, getTodoBlocksOnPage, markAllTodosAsDoneOnPage, processPages };
}
