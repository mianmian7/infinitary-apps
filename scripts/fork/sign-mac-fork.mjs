#!/usr/bin/env node
// Signs a fork's Infinitary.app (FORK.md, "Mac") with this Mac's existing
// "Infinitary Local Dev" certificate under the app's own identifier, the
// signing keychain on the user search list only while codesign runs. It
// refuses when the local signing material is missing, never making new.
//
// Usage: node scripts/fork/sign-mac-fork.mjs <path/to/Infinitary.app>
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  assertSatisfiesRequirement,
  codesignBin,
  designatedRequirement,
  LOCAL_IDENTITY_NAME,
  localCodesignPaths,
  parseCertificateSha1,
  parseKeychainSearchList,
  readDesignatedRequirement,
  withLocalKeychainOnSearchList,
} from "../local-codesign.mjs";

const APP_IDENTIFIER = "com.getinfinitary.infinitary";
const run = (file, args) => execFileSync(file, args, { encoding: "utf8" });
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

if (process.platform !== "darwin") fail("sign-mac-fork.mjs runs on macOS only");
if (!process.argv[2]) fail("Usage: node scripts/fork/sign-mac-fork.mjs <path/to/Infinitary.app>");
const app = resolve(process.argv[2]);
if (!existsSync(app)) fail(`No app at ${app}`);
const paths = localCodesignPaths();
for (const required of [paths.keychain, paths.secret, paths.certificate])
  if (!existsSync(required)) fail(`Missing local signing material ${required}; not making new.`);

const sha1 = parseCertificateSha1(
  run("/usr/bin/openssl", ["x509", "-in", paths.certificate, "-noout", "-fingerprint", "-sha1"]),
);
const background = join(app, "Contents", "MacOS", "Infinitary Background");
withLocalKeychainOnSearchList(() => {
  // The helper first: signing the bundle seals what it holds.
  for (const target of [background, app].filter((path) => existsSync(path)))
    run(codesignBin(), [
      "--force",
      "--sign",
      LOCAL_IDENTITY_NAME,
      "--keychain",
      paths.keychain,
      "--timestamp=none",
      "--identifier",
      APP_IDENTIFIER,
      target,
    ]);
});
run(codesignBin(), ["--verify", "--deep", "--strict", app]);
assertSatisfiesRequirement(app, designatedRequirement(sha1, APP_IDENTIFIER));
const searchList = parseKeychainSearchList(run("/usr/bin/security", ["list-keychains", "-d", "user"]));
if (searchList.some((entry) => entry.includes("infinitary-local.keychain-db")))
  fail(`The local signing keychain stayed on the search list: ${searchList.join(", ")}`);
console.log(`Signed ${app}\nDesignated requirement: ${readDesignatedRequirement(app)}`);
