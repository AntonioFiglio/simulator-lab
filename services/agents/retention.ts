import { readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { artifactRoot, captureCutoff, metadata } from "./artifacts";

export async function expireScreenshots(
  root = artifactRoot(),
  cutoff = captureCutoff(),
) {
  if (!(await metadata(root))?.isDirectory()) return 0;
  let removed = 0;
  const expire = async (path: string) => {
    const info = await metadata(path);
    if (!info?.isFile() || info.mtimeMs > cutoff) return;
    await rm(path, { force: true });
    removed++;
  };
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    if (
      entry.isDirectory() &&
      z.string().uuid().safeParse(entry.name).success
    ) {
      for (const file of await readdir(path, { withFileTypes: true })) {
        if (
          file.isFile() &&
          file.name.startsWith(entry.name + "-") &&
          /^(?:[1-9]|1\d|20)\.png$/.test(file.name.slice(37))
        )
          await expire(resolve(path, file.name));
      }
    } else if (
      entry.isFile() &&
      z.string().uuid().safeParse(entry.name.slice(0, 36)).success &&
      /^-(?:[1-9]|1\d|20)\.png$/.test(entry.name.slice(36))
    ) {
      await expire(path);
    }
  }
  return removed;
}
