import assert from "node:assert/strict";
import test from "node:test";

import {
  createArchiveTodosExtensionTools,
  EXTENSION_TOOLS_KEY,
  installArchiveTodosExtensionTools,
} from "../src/extension-tools.js";

test("Archive TODOs extension tools check page existence, skip non-task/BT-managed blocks, and archive with attribution", async () => {
  const updates = [];
  const runtime = {
    settings: { enabled: true },
    getTodoBlocksOnPage: (title) => (
      title === "Old Project"
        ? [
          ["u1", "{{[[TODO]]}} Ordinary task"],
          ["u2", "{{[[TODO]]}} Managed BT task"],
          ["u3", "```js\n{{[[TODO]]}} code sample\n```"],
        ]
        : []
    ),
  };
  const roam = {
    data: {
      pull: (_pat, entity) => (entity[1] === "Old Project" ? { ":block/uid": "pg-old" } : null),
      block: {
        update: async (arg) => { updates.push(arg); },
      },
    },
  };

  const prevWin = globalThis.window;
  globalThis.window = {
    betterTasks: {
      v2: {
        classifyBlock: async (uid) => ({ kind: uid === "u2" ? "task" : "ordinary" }),
      },
    },
  };
  try {
    const reg = createArchiveTodosExtensionTools({ runtime, roam });
    const tools = Object.fromEntries(reg.tools.map((t) => [t.name, t]));
    assert.equal(tools.at_preview_archive.readOnly, true);
    assert.equal(Boolean(tools.at_archive_page_todos.readOnly), false);

    // Missing page returns ok: false
    assert.equal(tools.at_preview_archive.execute({ page_title: "No Such Page" }).ok, false);

    // Preview excludes code block containing {{[[TODO]]}}
    const preview = tools.at_preview_archive.execute({ page_title: "Old Project" });
    assert.equal(preview.ok, true);
    assert.equal(preview.totalCount, 2);
    assert.equal(preview.todos[0].after, "{{[[DONE]]}} Ordinary task");

    // Batch cap enforced
    const capped = await tools.at_archive_page_todos.execute({ page_title: "Old Project", max_blocks: 1 });
    assert.equal(capped.ok, false);
    assert.equal(capped.code, "batch-limit-exceeded");
    assert.equal(updates.length, 0);

    // Archives ordinary task with user-uid attribution, skips Better Tasks managed task
    const archived = await tools.at_archive_page_todos.execute(
      { page_title: "Old Project", max_blocks: 10 },
      { tokenUserUid: "ai-u9" },
    );
    assert.equal(archived.ok, true);
    assert.equal(archived.updatedCount, 1);
    assert.deepEqual(archived.updatedUids, ["u1"]);
    assert.deepEqual(archived.skipped, [{ uid: "u2", reason: "better-tasks-managed" }]);
    assert.equal(updates[0].block["user-uid"], "ai-u9");
    assert.equal(updates[0].block.string, "{{[[DONE]]}} Ordinary task");

    // Respects settings.enabled === false
    runtime.settings.enabled = false;
    const disabled = await tools.at_archive_page_todos.execute({ page_title: "Old Project" });
    assert.equal(disabled.ok, false);
    assert.equal(disabled.code, "extension-disabled");

    const win = {};
    const remove = installArchiveTodosExtensionTools(win, reg);
    assert.equal(win.RoamExtensionTools[EXTENSION_TOOLS_KEY], reg);
    remove();
    assert.equal(win.RoamExtensionTools[EXTENSION_TOOLS_KEY], undefined);
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

test("registration carries Tool Hub v0.5.0 metadata within limits", () => {
  const reg = createArchiveTodosExtensionTools({ runtime: {}, roam: {} });
  assert.equal(typeof reg.description, "string");
  assert.ok(reg.description.length > 0 && reg.description.length <= 220, `description is ${reg.description.length} chars`);
  assert.equal(typeof reg.guide, "string");
  assert.ok(reg.guide.length > 0 && reg.guide.length <= 900, `guide is ${reg.guide.length} chars`);
  assert.ok(Array.isArray(reg.keywords) && reg.keywords.length > 0 && reg.keywords.length <= 24);
  for (const k of reg.keywords) {
    assert.equal(typeof k, "string");
    assert.ok(k.length > 0 && k.length <= 48, k);
    assert.equal(k, k.toLowerCase(), k);
  }
  assert.equal(new Set(reg.keywords).size, reg.keywords.length);
  assert.ok(Array.isArray(reg.examples) && reg.examples.length > 0 && reg.examples.length <= 12);
  for (const e of reg.examples) {
    assert.equal(typeof e, "string");
    assert.ok(e.length > 0 && e.length <= 120, e);
  }
  for (const tool of reg.tools) assert.ok(reg.guide.includes(tool.name), `guide names ${tool.name}`);
});
