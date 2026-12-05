import { existsSync, lstatSync, mkdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Where the program keeps its sign-in as a file, below a Gemini folder. */
const SIGN_IN_FILE = join("antigravity-cli", "antigravity-oauth-token");

/**
 * Lets the program find the person's own sign-in in a folder the app owns
 * (`--gemini-dir`). With no system keyring, as on a Linux computer with no
 * desktop, the program keeps its sign-in as a file under `~/.gemini`, which
 * `--gemini-dir` hides, so it answers `auth_required` there. The folder gets
 * a link to that file, never a read or a copy of it. A sign-in in a system
 * keyring needs nothing, and the folder is left alone.
 */
export function linkFileSignIn(folder: string, env: NodeJS.ProcessEnv): void {
  if (!env.HOME) return;
  const own = join(env.HOME, ".gemini", SIGN_IN_FILE);
  const link = join(folder, SIGN_IN_FILE);
  if (resolve(own) === resolve(link)) return;
  const staged = `${link}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    if (!existsSync(own) || lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) return;
    mkdirSync(dirname(link), { recursive: true, mode: 0o700 });
    symlinkSync(own, staged);
    renameSync(staged, link);
  } catch {
    rmSync(staged, { force: true });
    // Without the link the program says it is signed out, as it did before.
  }
}
