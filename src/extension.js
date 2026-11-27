import { createArchiveRuntime, DEFAULTS, STORAGE_KEY } from "./core.js";
import { createArchiveTodosExtensionTools, installArchiveTodosExtensionTools } from "./extension-tools.js";

export const VERSION = "1.0.0";
export const SETTINGS_KEY = "settings";
let activeRuntime = null;
let removeExtensionTools = null;

export async function migrateSettings(extensionAPI) {
  let legacy = {};
  try { legacy = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null") || {}; } catch {}
  const stored = extensionAPI.settings.get(SETTINGS_KEY);
  const effective = { ...DEFAULTS, ...legacy, ...(stored && typeof stored === "object" ? stored : {}) };
  if ((!stored || typeof stored !== "object") && extensionAPI.settings.canSet !== false) await extensionAPI.settings.set(SETTINGS_KEY, effective);
  return effective;
}

async function createPanel(extensionAPI, runtime) {
  const field = (id, name, type = "input") => ({
    id, name, description: "Archive TODOs automation",
    action: { type, onChange: async (event) => {
      const raw = type === "switch" ? Boolean(event.target.checked) : Number(event.target.value);
      runtime.settings[id] = raw;
      if (extensionAPI.settings.canSet !== false) await extensionAPI.settings.set(SETTINGS_KEY, runtime.settings);
    } },
  });
  await extensionAPI.settings.panel.create({ tabTitle: "Archive TODOs", settings: [
    field("enabled", "Enabled", "switch"), field("debounceMs", "Detection debounce (ms)"),
    field("betweenUpdateMs", "Delay between block updates (ms)"), field("betweenPageMs", "Delay between pages (ms)"),
  ] });
}

export async function onload({ extensionAPI, extension }) {
  removeExtensionTools?.();
  removeExtensionTools = null;
  activeRuntime?.stop();
  let aborted = false;
  let runtime = null;
  const loadToken = {};
  activeRuntime = loadToken;
  try {
    const settings = await migrateSettings(extensionAPI);
    if (aborted || activeRuntime !== loadToken) return () => {};
    runtime = createArchiveRuntime({ extensionAPI, settings });
    activeRuntime = runtime;
    await createPanel(extensionAPI, runtime);
    if (aborted || activeRuntime !== runtime) {
      runtime.stop();
      return () => {};
    }
    runtime.start();
    if (typeof globalThis.window !== "undefined") {
      removeExtensionTools = installArchiveTodosExtensionTools(
        globalThis.window,
        createArchiveTodosExtensionTools({ runtime, version: extension?.version || VERSION }),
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
export function onunload() {
  removeExtensionTools?.();
  removeExtensionTools = null;
  const runtime = activeRuntime;
  activeRuntime = null;
  runtime?.stop?.();
}
export default { onload, onunload };
