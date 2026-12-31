import { mkdir, rm, writeFile } from "node:fs/promises";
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
