import assert from "node:assert/strict";
import test from "node:test";
import extension from "../src/extension.js";
import { createArchiveRuntime, convertTodoToDone, extractArchivedPageReferences } from "../src/core.js";
import { extensionApi, installBrowserMocks } from "./support.js";

test("import is inert and double load/unload disconnects observers and commands", async () => {
  assert.equal(globalThis.window?.["archive-todos_state"], undefined);
  const browser = installBrowserMocks();
  const first = await extension.onload({ extensionAPI: extensionApi(browser.calls) });
  const second = await extension.onload({ extensionAPI: extensionApi(browser.calls) });
  first(); second(); extension.onunload(); extension.onunload();
  assert.equal(globalThis.window["archive-todos_state"], undefined);
  assert.ok(browser.calls.some(([name]) => name === "observer:disconnect"));
  assert.ok(browser.calls.some(([name]) => name === "command:remove"));
});

test("archive extraction and DONE conversion retain legacy semantics", () => {
  assert.deepEqual(extractArchivedPageReferences("[[Alpha]] #archive and [[Alpha]] #archive"), ["Alpha"]);
  assert.deepEqual(extractArchivedPageReferences("[[Alpha]] context [[Beta]] #archive"), ["Beta", "Alpha"]);
  assert.deepEqual(extractArchivedPageReferences("[[Alpha]] #archive\n[[Beta]] context #archive"), ["Alpha", "Beta"]);
  assert.deepEqual(extractArchivedPageReferences("[[Alpha]]\n#archive"), []);
  assert.deepEqual(extractArchivedPageReferences("[[Alpha]] context\n#archive"), []);
  assert.equal(convertTodoToDone("{{[[TODO]]}} A {{[[TODO]]}} B"), "{{[[DONE]]}} A {{[[DONE]]}} B");
});

test("TODO query is descendant-scoped and updates only returned blocks", async () => {
  let captured;
  const browser = installBrowserMocks({ query: (query, title) => { captured = { query, title }; return [["todo-1", "{{[[TODO]]}} Work"]]; } });
  const runtime = createArchiveRuntime({ extensionAPI: extensionApi(browser.calls), settings: { enabled: true, debounceMs: 0, betweenUpdateMs: 0, betweenPageMs: 0 } });
  runtime.start();
  await runtime.markAllTodosAsDoneOnPage("Scoped Page");
  assert.match(captured.query, /:block\/page \?page/);
  assert.match(captured.query, /:in \$ \?pageTitle/);
  assert.equal(captured.title, "Scoped Page");
  assert.doesNotMatch(captured.query, /Scoped Page/);
  assert.equal(browser.calls.find(([name]) => name === "block:update")?.[1].block.string, "{{[[DONE]]}} Work");
  runtime.stop();
});
