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
          [?block :block/page ?page]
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

// src/extension-tools.js
var EXTENSION_TOOLS_KEY = "roam-archive-todos";
var LEADING_TODO_RE = /^(\s*)\{\{\[\[TODO\]\]\}\}/;
function defaultRoamApi() {
  return typeof globalThis.window !== "undefined" ? globalThis.window.roamAlphaAPI : globalThis.roamAlphaAPI;
}
function clampLimit(raw, fallback = 50, max = 200) {
  if (!Number.isInteger(raw)) return fallback;
  return Math.max(1, Math.min(max, raw));
}
function isArchivableTodoBlock(text) {
  if (typeof text !== "string") return false;
  if (text.trimStart().startsWith("BT_attr")) return false;
  return LEADING_TODO_RE.test(text);
}
function convertLeadingTodoToDone(text) {
  if (!isArchivableTodoBlock(text)) return text;
  return text.replace(LEADING_TODO_RE, "$1{{[[DONE]]}}");
}
function checkPageExists(roam, title) {
  const pull = roam?.data?.pull || roam?.pull;
  if (typeof pull !== "function") return true;
  try {
    const page = pull.call(roam.data || roam, "[:block/uid]", [":node/title", title]);
    return Boolean(page?.[":block/uid"]);
  } catch {
    return false;
  }
}
async function isBetterTasksManaged(uid) {
  const classify = globalThis.window?.betterTasks?.v2?.classifyBlock;
  if (typeof classify !== "function") return false;
  try {
    const res = await classify(uid, { includeDescendants: false });
    return res?.kind === "task" || res?.kind === "task-owned";
  } catch {
    return true;
  }
}
function createArchiveTodosExtensionTools({ runtime, roam = defaultRoamApi(), version = "1.0.0" } = {}) {
  const getRoam = () => roam || defaultRoamApi();
  return {
    name: "Archive TODOs",
    version,
    description: "Marks the open {{[[TODO]]}} tasks on one page as {{[[DONE]]}}, with a preview first. It does not hide, move or delete blocks.",
    group: "Tasks",
    guide: "Works on one page by exact title (page_title); for \"this page\", get the open page's title first. It changes only blocks whose text starts with {{[[TODO]]}}: that marker becomes {{[[DONE]]}} and the rest of the text stays. Existing DONE blocks, TODOs later in the text and BT_attr* blocks are left alone; nothing is hidden, moved or deleted. Always call at_preview_archive first and show the user the list, then call at_archive_page_todos once they agree. Archiving skips Better Tasks-managed tasks (returned as skipped), so the preview can list more blocks than get changed, and it refuses when the page has more than max_blocks open TODOs (default 50, up to 200). Do not mark a page's TODOs DONE by hand with block updates. Typing `[[Page]] #archive` in a block does the same thing from the UI.",
    keywords: [
      "archive",
      "todos",
      "open todos",
      "complete",
      "done",
      "sweep",
      "cleanup",
      "mark done",
      "close tasks",
      "bulk complete",
      "page todos",
      "#archive"
    ],
    examples: [
      "preview archiving open todos on this page",
      "archive open todos on this page",
      "mark every TODO on [[Project X]] as done",
      "close out all open tasks on yesterday's page",
      "how many open todos would be archived on this page"
    ],
    tools: [
      {
        name: "at_preview_archive",
        readOnly: true,
        description: "Dry-run preview of open {{[[TODO]]}} task blocks on a page that would be marked DONE.",
        parameters: {
          type: "object",
          required: ["page_title"],
          properties: {
            page_title: { type: "string", minLength: 1, description: "Exact Roam page title." },
            limit: { type: "integer", minimum: 1, maximum: 200, description: "Max blocks to include in preview (default 50)." }
          },
          additionalProperties: false
        },
        execute({ page_title, limit } = {}) {
          const title = String(page_title ?? "").trim();
          if (!title) return { ok: false, error: "page_title is required." };
          if (!checkPageExists(getRoam(), title)) {
            return { ok: false, error: `Page "${title}" not found.` };
          }
          const cap = clampLimit(limit, 50, 200);
          const rows = (runtime.getTodoBlocksOnPage(title) || []).filter(([, s]) => isArchivableTodoBlock(s));
          const todos = rows.slice(0, cap).map(([uid, string]) => ({
            uid,
            string,
            after: convertLeadingTodoToDone(string)
          }));
          return {
            ok: true,
            pageTitle: title,
            todos,
            count: todos.length,
            totalCount: rows.length,
            truncated: rows.length > todos.length
          };
        }
      },
      {
        name: "at_archive_page_todos",
        description: "Mark ordinary open {{[[TODO]]}} task blocks on a named page as {{[[DONE]]}} with a batch cap. Skips code/queries and Better Tasks-managed tasks.",
        parameters: {
          type: "object",
          required: ["page_title"],
          properties: {
            page_title: { type: "string", minLength: 1, description: "Exact Roam page title." },
            max_blocks: { type: "integer", minimum: 1, maximum: 200, description: "Refuse if more than this many TODOs exist on the page (default 50)." }
          },
          additionalProperties: false
        },
        async execute({ page_title, max_blocks } = {}, context) {
          if (runtime?.settings?.enabled === false) {
            return { ok: false, code: "extension-disabled", error: "Archive TODOs is disabled in settings." };
          }
          const title = String(page_title ?? "").trim();
          if (!title) return { ok: false, error: "page_title is required." };
          const roamApi = getRoam();
          if (!checkPageExists(roamApi, title)) {
            return { ok: false, error: `Page "${title}" not found.` };
          }
          const cap = clampLimit(max_blocks, 50, 200);
          const rows = (runtime.getTodoBlocksOnPage(title) || []).filter(([, s]) => isArchivableTodoBlock(s));
          if (rows.length > cap) {
            return {
              ok: false,
              code: "batch-limit-exceeded",
              pageTitle: title,
              totalCount: rows.length,
              maxBlocks: cap,
              error: `Refused to archive ${rows.length} TODO blocks on "${title}" (limit ${cap}). Raise max_blocks up to 200 or preview first.`
            };
          }
          const api = roamApi?.data?.block;
          if (typeof api?.update !== "function") {
            return { ok: false, error: "Roam block update API unavailable." };
          }
          const userUid = typeof context?.tokenUserUid === "string" && context.tokenUserUid.trim() ? context.tokenUserUid.trim() : void 0;
          const updatedUids = [];
          const skipped = [];
          const failed = [];
          for (const [uid, string] of rows) {
            if (await isBetterTasksManaged(uid)) {
              skipped.push({ uid, reason: "better-tasks-managed" });
              continue;
            }
            const updated = convertLeadingTodoToDone(string);
            if (updated === string) continue;
            try {
              await api.update({
                block: { uid, string: updated, ...userUid ? { "user-uid": userUid } : {} }
              });
              updatedUids.push(uid);
            } catch (error) {
              failed.push({ uid, error: error?.message || String(error) });
            }
          }
          return {
            ok: failed.length === 0,
            pageTitle: title,
            updatedCount: updatedUids.length,
            updatedUids,
            ...skipped.length ? { skipped } : {},
            ...failed.length ? { failed } : {}
          };
        }
      }
    ]
  };
}
function installArchiveTodosExtensionTools(win, registration) {
  if (!win) return () => {
  };
  const registry = win.RoamExtensionTools = win.RoamExtensionTools || {};
  registry[EXTENSION_TOOLS_KEY] = registration;
  return () => {
    if (win.RoamExtensionTools?.[EXTENSION_TOOLS_KEY] === registration) {
      delete win.RoamExtensionTools[EXTENSION_TOOLS_KEY];
    }
  };
}

// src/extension.js
var VERSION = "1.0.0";
var SETTINGS_KEY = "settings";
var activeRuntime = null;
var removeExtensionTools = null;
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
async function onload({ extensionAPI, extension }) {
  removeExtensionTools?.();
  removeExtensionTools = null;
  activeRuntime?.stop();
  let aborted = false;
  let runtime = null;
  const loadToken = {};
  activeRuntime = loadToken;
  try {
    const settings = await migrateSettings(extensionAPI);
    if (aborted || activeRuntime !== loadToken) return () => {
    };
    runtime = createArchiveRuntime({ extensionAPI, settings });
    activeRuntime = runtime;
    await createPanel(extensionAPI, runtime);
    if (aborted || activeRuntime !== runtime) {
      runtime.stop();
      return () => {
      };
    }
    runtime.start();
    if (typeof globalThis.window !== "undefined") {
      removeExtensionTools = installArchiveTodosExtensionTools(
        globalThis.window,
        createArchiveTodosExtensionTools({ runtime, version: extension?.version || VERSION })
      );
    }
  } catch (error) {
    removeExtensionTools?.();
    removeExtensionTools = null;
    runtime?.stop();
    if (activeRuntime === loadToken || activeRuntime === runtime) activeRuntime = null;
    throw error;
  }
  return () => {
    aborted = true;
    if (activeRuntime === runtime || activeRuntime === loadToken) {
      activeRuntime = null;
      removeExtensionTools?.();
      removeExtensionTools = null;
    }
    runtime?.stop();
  };
}
function onunload() {
  removeExtensionTools?.();
  removeExtensionTools = null;
  const runtime = activeRuntime;
  activeRuntime = null;
  runtime?.stop?.();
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
