import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { scanSecrets } from "../scripts/scan-secrets.mjs";
test("root and Pages artifacts match", async () => assert.equal(await readFile(new URL("../extension.js", import.meta.url), "utf8"), await readFile(new URL("../deploy/extension.js", import.meta.url), "utf8")));
test("secret scanner passes", async () => assert.deepEqual((await scanSecrets(new URL("..", import.meta.url).pathname)).findings, []));
