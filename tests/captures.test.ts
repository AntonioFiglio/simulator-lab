import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  rm,
  writeFile,
  readFile,
  utimes,
  symlink,
} from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { saveScreenshot, readScreenshot } from "../services/agents/artifacts";
import { expireScreenshots } from "../services/agents/retention";

test("expire private screenshots without removing newer files or following symlinks", async () => {
  const root = await mkdtemp(join(tmpdir(), "simula-expiry-"));
  try {
    const id = randomUUID();
    const legacy = randomUUID();
    const now = Date.now();
    const yesterday = new Date(now - 2 * 86400000);
    const png = Buffer.from("test");
    for (const step of [1, 2]) await saveScreenshot(root, id, step, png);
    const old = join(root, id, id + "-1.png");
    const flat = join(root, legacy + "-1.png");
    await writeFile(flat, png);
    for (const f of [old, flat]) await utimes(f, yesterday, yesterday);
    const other = join(root, "preserve.txt");
    await writeFile(other, png);
    const link = join(root, id, id + "-3.png");
    await symlink(other, link);
    const cutoff = now - 86400000;
    assert.equal(await readScreenshot(root, id, 1, cutoff), undefined);
    assert.equal(await readScreenshot(root, legacy, 1, cutoff), undefined);
    assert.equal(await readScreenshot(root, id, 3, cutoff), undefined);
    assert.deepEqual(await readScreenshot(root, id, 2, cutoff), png);
    assert.equal(await expireScreenshots(root, cutoff), 2);
    await assert.rejects(readFile(old));
    await assert.rejects(readFile(flat));
    assert.equal(await expireScreenshots(root, cutoff), 0);
    assert.deepEqual(await readFile(other), png);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
