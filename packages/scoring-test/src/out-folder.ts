import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import path from "node:path";

/** Whether git ignores a path in the repo, or null when git couldn't say */
export type IgnoreCheck = (
  root: string,
  target: string,
) => Promise<boolean | null>;

export const gitIgnores: IgnoreCheck = (root, target) =>
  new Promise((resolve) => {
    execFile(
      "git",
      ["-C", root, "check-ignore", "-q", "--", target],
      { timeout: 10_000 },
      (error) => {
        if (!error) resolve(true);
        // Git exits with 1 for a path it doesn't ignore, and higher when it fails
        else resolve(error.code === 1 ? false : null);
      },
    );
  });

// Real paths, so a link can't hide where the folder is, even before it exists
async function realTarget(target: string): Promise<string> {
  let existing = path.resolve(target);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(await realpath(existing), ...rest);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = path.dirname(existing);
      if (parent === existing) return path.resolve(target);
      rest.unshift(path.basename(existing));
      existing = parent;
    }
  }
}

/**
 * Why results can't be written to this folder, or null when they can. Results
 * hold sample text and model replies, so inside the code repo they may only go
 * where git ignores them.
 */
export async function outFolderProblem(
  root: string,
  out: string,
  ignores: IgnoreCheck = gitIgnores,
): Promise<string | null> {
  const target = await realTarget(out);
  const relative = path.relative(await realpath(root), target);
  const inside =
    relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative);
  if (!inside) return null;
  const ignored = await ignores(root, path.join(target, "calls.json"));
  if (ignored) return null;
  return ignored === false
    ? `${out} is inside this repo and git doesn't ignore it. Results hold sample text, so choose a folder outside the repo`
    : `${out} is inside this repo, and git couldn't say whether it's ignored. Choose a folder outside the repo`;
}
