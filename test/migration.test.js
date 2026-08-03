import assert from "node:assert/strict";
import test from "node:test";
import { migrateSettings } from "../src/extension.js";
import { extensionApi, installBrowserMocks } from "./support.js";

test("legacy settings import once and extension snapshot wins", async () => {
  const browser = installBrowserMocks();
  browser.values.set("archive-todos:settings", JSON.stringify({ debounceMs: 2500 }));
  const api = extensionApi(browser.calls, { settings: { debounceMs: 900, enabled: false } });
  const settings = await migrateSettings(api);
  assert.equal(settings.debounceMs, 900);
  assert.equal(settings.enabled, false);
});
