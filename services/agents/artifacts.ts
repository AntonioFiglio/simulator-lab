import {
  lstat,
  readdir,
  readFile,
  mkdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";

export function artifactRoot() {
  const root = process.env.SIMULA_AGENT_ARTIFACTS_DIR;
  if (root) {
    if (!isAbsolute(root))
      throw Error("Use um diretório absoluto e privado para capturas.");
    return resolve(root);
  }
  return resolve(
    process.cwd().endsWith("/apps/web") ? "../.." : ".",
    ".simula/agents",
  );
}

export async function saveScreenshot(
  root: string,
  id: string,
  step: number,
  image: Buffer,
) {
  const dir = resolve(root, z.string().uuid().parse(id));
  const file = id + "-" + step + ".png";
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(resolve(dir, file), image, { mode: 0o600, flag: "wx" });
  return file;
}

export async function removeTrialArtifacts(runs: { id: string }[]) {
  const root = artifactRoot();
  for (const { id } of runs) {
    if (!z.string().uuid().safeParse(id).success) continue;
    await rm(resolve(root, id), { recursive: true, force: true });
    // Pre-v2 screenshots were stored flat.
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        rm(resolve(root, id + "-" + (i + 1) + ".png"), { force: true }),
      ),
    );
  }
}

export function captureCutoff() {
  const days = Number(process.env.SIMULA_CAPTURE_DAYS ?? 7);
  if (!Number.isSafeInteger(days) || days < 1 || days > 365)
    throw Error("Prazo de capturas inválido.");
  return Date.now() - days * 86400000;
}

async function metadata(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

export async function readScreenshot(
  root: string,
  id: string,
  step: number,
  cutoff = captureCutoff(),
) {
  if (
    !z.string().uuid().safeParse(id).success ||
    !Number.isInteger(step) ||
    step < 1 ||
    step > 20
  )
    return;
  const name = id + "-" + step + ".png";
  const directory = resolve(root, id);
  const path = (await metadata(directory))?.isDirectory()
    ? resolve(directory, name)
    : resolve(root, name);
  const info = await metadata(path);
  if (!info?.isFile() || info.mtimeMs <= cutoff) return;
  return readFile(path);
}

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
