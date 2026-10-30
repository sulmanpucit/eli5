import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The CLI runs with cwd apps/pipeline (pnpm --filter exec), so every relative path is resolved
 * against the repo root (the directory holding pnpm-workspace.yaml), never against the cwd.
 */
export function findRepoRoot(start: string = path.dirname(fileURLToPath(import.meta.url))): string {
  let dir = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`could not find pnpm-workspace.yaml above ${start}`);
    dir = parent;
  }
}
