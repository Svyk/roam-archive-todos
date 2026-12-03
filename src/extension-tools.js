export const EXTENSION_TOOLS_KEY = "roam-archive-todos";

const LEADING_TODO_RE = /^(\s*)\{\{\[\[TODO\]\]\}\}/;

function defaultRoamApi() {
  return typeof globalThis.window !== "undefined" ? globalThis.window.roamAlphaAPI : globalThis.roamAlphaAPI;
}

function clampLimit(raw, fallback = 50, max = 200) {
  if (!Number.isInteger(raw)) return fallback;
  return Math.max(1, Math.min(max, raw));
}

export function isArchivableTodoBlock(text) {
  if (typeof text !== "string") return false;
  if (text.trimStart().startsWith("BT_attr")) return false;
  return LEADING_TODO_RE.test(text);
}

export function convertLeadingTodoToDone(text) {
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
    // Fail closed if Better Tasks v2 classifier is present and throws.
    return true;
  }
}

export function createArchiveTodosExtensionTools({ runtime, roam = defaultRoamApi(), version = "1.0.0" } = {}) {
  const getRoam = () => roam || defaultRoamApi();

  return {
    name: "Archive TODOs",
    version,
    description: "Marks the open {{[[TODO]]}} tasks on one page as {{[[DONE]]}}, with a preview first. It does not hide, move or delete blocks.",
    group: "Tasks",
    guide: "Works on one page by exact title (page_title); for \"this page\", get the open page's title first. It changes only blocks whose text starts with {{[[TODO]]}}: that marker becomes {{[[DONE]]}} and the rest of the text stays. Existing DONE blocks, TODOs later in the text and BT_attr* blocks are left alone; nothing is hidden, moved or deleted. Always call at_preview_archive first and show the user the list, then call at_archive_page_todos once they agree. Archiving skips Better Tasks-managed tasks (returned as skipped), so the preview can list more blocks than get changed, and it refuses when the page has more than max_blocks open TODOs (default 50, up to 200). Do not mark a page's TODOs DONE by hand with block updates. Typing `[[Page]] #archive` in a block does the same thing from the UI.",
    keywords: [
      "archive", "todos", "open todos", "complete", "done", "sweep", "cleanup",
      "mark done", "close tasks", "bulk complete", "page todos", "#archive",
    ],
    examples: [
      "preview archiving open todos on this page",
      "archive open todos on this page",
      "mark every TODO on [[Project X]] as done",
      "close out all open tasks on yesterday's page",
      "how many open todos would be archived on this page",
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
            limit: { type: "integer", minimum: 1, maximum: 200, description: "Max blocks to include in preview (default 50)." },
          },
          additionalProperties: false,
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
            after: convertLeadingTodoToDone(string),
          }));
          return {
            ok: true,
            pageTitle: title,
            todos,
            count: todos.length,
            totalCount: rows.length,
            truncated: rows.length > todos.length,
          };
        },
      },
      {
        name: "at_archive_page_todos",
        description: "Mark ordinary open {{[[TODO]]}} task blocks on a named page as {{[[DONE]]}} with a batch cap. Skips code/queries and Better Tasks-managed tasks.",
        parameters: {
          type: "object",
          required: ["page_title"],
          properties: {
            page_title: { type: "string", minLength: 1, description: "Exact Roam page title." },
            max_blocks: { type: "integer", minimum: 1, maximum: 200, description: "Refuse if more than this many TODOs exist on the page (default 50)." },
          },
          additionalProperties: false,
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
              error: `Refused to archive ${rows.length} TODO blocks on "${title}" (limit ${cap}). Raise max_blocks up to 200 or preview first.`,
            };
          }
          const api = roamApi?.data?.block;
          if (typeof api?.update !== "function") {
            return { ok: false, error: "Roam block update API unavailable." };
          }
          const userUid = typeof context?.tokenUserUid === "string" && context.tokenUserUid.trim()
            ? context.tokenUserUid.trim()
            : undefined;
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
                block: { uid, string: updated, ...(userUid ? { "user-uid": userUid } : {}) },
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
            ...(skipped.length ? { skipped } : {}),
            ...(failed.length ? { failed } : {}),
          };
        },
      },
    ],
  };
}

export function installArchiveTodosExtensionTools(win, registration) {
  if (!win) return () => {};
  const registry = (win.RoamExtensionTools = win.RoamExtensionTools || {});
  registry[EXTENSION_TOOLS_KEY] = registration;
  return () => {
    if (win.RoamExtensionTools?.[EXTENSION_TOOLS_KEY] === registration) {
      delete win.RoamExtensionTools[EXTENSION_TOOLS_KEY];
    }
  };
}
