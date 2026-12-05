#!/usr/bin/env node
// The fork's own electron-builder configs (FORK.md), written from upstream's
// so they follow every upstream change and upstream's files stay untouched.
//
//   node scripts/fork/build-config.mjs linux-arm64 [out]
//     AppImage and deb for arm64 from electron-builder.linux.yml. Refuses
//     unless vendor/load-bin holds an AArch64 load supervisor, which
//     scripts/build-load-supervisor.ts compiles with the machine's own cc.
//   node scripts/fork/build-config.mjs mac [--version=X.Y.Z-fork.N] [--arch=arm64|x64|universal] [--target=dir|zip] [out]
//     An unsigned Mac build from electron-builder.yml, with no Developer ID
//     lookup; scripts/fork/sign-mac-fork.mjs signs it afterwards.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(resolve(root, "package.json"));
const yaml = createRequire(require.resolve("electron-builder/package.json"))("js-yaml");

/** Upstream's config at `file` in the repository root. */
export function upstreamConfig(file) {
  return yaml.load(readFileSync(resolve(root, file), "utf8"));
}

/**
 * The arm64 AppImage and deb config: each Linux target built for arm64
 * alone, rpm left out, keeping upstream's `${arch}`-aware native file filters.
 */
export function linuxArm64Config(x64) {
  const config = structuredClone(x64);
  const targets = (config.linux?.target ?? [])
    .map((entry) => (typeof entry === "string" ? entry : entry.target))
    .filter((name) => name === "AppImage" || name === "deb");
  if (targets.length !== 2) throw new Error("electron-builder.linux.yml no longer names AppImage and deb");
  config.linux.target = targets.map((target) => ({ target, arch: ["arm64"] }));
  delete config.rpm;
  return config;
}

/** A fork's version: upstream's update check leaves only a `-fork` one alone (src/core/update/updateChecker.ts). */
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+-fork(\.[0-9A-Za-z.-]+)?$/;

/**
 * An unsigned Mac config: one target and arch, no identity, notarization or
 * hardened runtime, a fresh ad-hoc signature after the fuses change, and the
 * version both in the app and, numeric, in its bundle.
 */
export function macConfig(base, { version, arch = "arm64", target = "dir" }) {
  if (!VERSION.test(version)) throw new Error(`"${version}" is not X.Y.Z-fork or X.Y.Z-fork.<label>`);
  if (!["arm64", "x64", "universal"].includes(arch)) throw new Error(`Unsupported Mac arch "${arch}"`);
  if (!["dir", "zip"].includes(target)) throw new Error(`Unsupported Mac target "${target}"`);
  const numeric = version.split("-")[0];
  const config = structuredClone(base);
  config.mac = {
    ...config.mac,
    target: [{ target, arch: [arch] }],
    identity: null,
    sign: null,
    notarize: false,
    hardenedRuntime: false,
    bundleShortVersion: numeric,
    bundleVersion: numeric,
  };
  config.electronFuses = { ...config.electronFuses, resetAdHocDarwinSignature: true };
  config.extraMetadata = { ...config.extraMetadata, version };
  delete config.dmg;
  return config;
}

/** The ELF machine of a file's bytes: 183 is AArch64; undefined when it is no ELF. */
export function elfMachine(bytes) {
  if (bytes.length < 20 || bytes.toString("latin1", 0, 4) !== "\x7fELF") return undefined;
  return bytes.readUInt16LE(18);
}

function write(out, config) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(config, null, 2)}\n`);
  console.log(out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, ...args] = process.argv.slice(2);
  const flags = Object.fromEntries(
    args.filter((arg) => arg.startsWith("--")).map((arg) => arg.slice(2).split("=", 2)),
  );
  const outArg = args.find((arg) => !arg.startsWith("--"));
  if (kind === "linux-arm64") {
    const supervisor = resolve(root, "vendor/load-bin/infinitary-load-supervisor");
    const machine = existsSync(supervisor) ? elfMachine(readFileSync(supervisor)) : undefined;
    if (machine !== 183) {
      console.error(`${supervisor} is not an AArch64 program; build on arm64.`);
      process.exit(1);
    }
    write(
      resolve(root, outArg ?? "packaging/generated/electron-builder.linux-arm64.json"),
      linuxArm64Config(upstreamConfig("electron-builder.linux.yml")),
    );
  } else if (kind === "mac") {
    const version =
      flags.version ?? process.env.INFINITARY_RELEASE_VERSION ?? `${require("./package.json").version}-fork.local`;
    write(
      resolve(root, outArg ?? "packaging/generated/electron-builder.mac-fork.json"),
      macConfig(upstreamConfig("electron-builder.yml"), {
        version,
        arch: flags.arch ?? (process.arch === "x64" ? "x64" : "arm64"),
        target: flags.target ?? "dir",
      }),
    );
  } else {
    console.error("Usage: node scripts/fork/build-config.mjs linux-arm64|mac [options] [out]");
    process.exit(1);
  }
}
