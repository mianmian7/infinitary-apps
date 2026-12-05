import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { AgyScenario } from "../../../tests/helpers/agyStandIn";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { checkSignIn } from "./antigravitySignInCheck";
import { linkFileSignIn } from "./fileSignIn";

/**
 * On a Linux computer with no keyring the program keeps its sign-in as a
 * file under `~/.gemini`, and in a folder of the app's (`--gemini-dir`) it
 * answers `auth_required` (measured with the 1.5.25 program). The stand-in
 * plays that program (`auth: "file"`); no Google sign-in is used.
 */

const STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyStandIn.ts");

function computer(signedIn: boolean) {
  const root = scratchDir("infinitary-agy-file-sign-in-");
  const home = join(root, "home");
  const token = join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token");
  mkdirSync(join(home, ".gemini", "antigravity-cli"), { recursive: true });
  if (signedIn) writeFileSync(token, "the program's own sign-in");
  const scenario = join(root, "scenario.json");
  writeFileSync(scenario, JSON.stringify({ auth: "file", turns: [] } satisfies AgyScenario));
  const check = () =>
    checkSignIn({
      program: { command: process.execPath, args: [STAND_IN, scenario, join(root, "acp.jsonl")] },
      env: { ...process.env, HOME: home },
      folder: join(root, "check"),
      clientVersion: "0.0.0",
    });
  return { root, home, token, check };
}

it("finds a file-kept sign-in from the app's own folder, and leaves the person's file as it was", async () => {
  const there = computer(true);
  expect(await there.check()).toMatchObject({ signedIn: true });
  expect(readFileSync(there.token, "utf8")).toBe("the program's own sign-in");
  expect(existsSync(join(there.root, "check"))).toBe(false);
});

it("is still signed out where the program keeps no sign-in file", async () => {
  const there = computer(false);
  expect(await there.check()).toEqual({ signedIn: false, why: "signed-out" });
});

it("links a crewmate's folder to the sign-in once, whatever the folder held before", () => {
  const there = computer(true);
  const folder = join(there.root, "crew");
  const link = join(folder, "antigravity-cli", "antigravity-oauth-token");
  mkdirSync(join(folder, "antigravity-cli"), { recursive: true });
  writeFileSync(link, "an older copy");
  linkFileSignIn(folder, { HOME: there.home });
  linkFileSignIn(folder, { HOME: there.home });
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(readFileSync(link, "utf8")).toBe("the program's own sign-in");

  const elsewhere = join(there.root, "keyring");
  linkFileSignIn(elsewhere, { HOME: join(there.root, "no-home") });
  expect(existsSync(elsewhere)).toBe(false);
});
