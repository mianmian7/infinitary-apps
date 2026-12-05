import { describe, expect, it } from "vitest";
import {
  elfMachine,
  linuxArm64Config,
  macConfig,
  upstreamConfig,
} from "../scripts/fork/build-config.mjs";

/** The fork's own build configs (FORK.md), written from upstream's current ones. */

describe("the Linux arm64 config", () => {
  const x64 = upstreamConfig("electron-builder.linux.yml");
  const arm64 = linuxArm64Config(x64);

  it("builds upstream's AppImage and Ubuntu package for arm64 alone", () => {
    expect(arm64.linux.target).toHaveLength(2);
    expect(arm64.linux.target).toEqual(
      expect.arrayContaining([
        { target: "AppImage", arch: ["arm64"] },
        { target: "deb", arch: ["arm64"] },
      ]),
    );
    expect(arm64.rpm).toBeUndefined();
  });

  it("keeps upstream's chip-aware native file filters intact for arm64", () => {
    expect(arm64.linux.files).toEqual(x64.linux.files);
    expect(arm64.linux.files.some((pattern: string) => pattern.includes("${arch}"))).toBe(true);
  });

  it("tells an AArch64 load supervisor from any other program", () => {
    const elf = (machine: number) => {
      const bytes = Buffer.alloc(20);
      bytes.write("\x7fELF", 0, "latin1");
      bytes.writeUInt16LE(machine, 18);
      return bytes;
    };
    expect(elfMachine(elf(183))).toBe(183);
    expect(elfMachine(elf(62))).toBe(62);
    expect(elfMachine(Buffer.from("#!/bin/sh\n"))).toBeUndefined();
  });
});

describe("the Mac config", () => {
  const base = upstreamConfig("electron-builder.yml");

  it("builds one unsigned arch under upstream's app id, its bundle carrying the numeric version", () => {
    const config = macConfig(base, { version: "0.8.15-fork.6", arch: "arm64" });
    expect(config.appId).toBe(base.appId);
    expect(config.mac).toMatchObject({
      target: [{ target: "dir", arch: ["arm64"] }],
      identity: null,
      notarize: false,
      bundleShortVersion: "0.8.15",
    });
    expect(config.extraMetadata.version).toBe("0.8.15-fork.6");
    expect(config.electronFuses.resetAdHocDarwinSignature).toBe(true);
  });

  it("refuses a version the app cannot carry, and one upstream's updates would replace", () => {
    expect(() => macConfig(base, { version: "fork" })).toThrow(/X\.Y\.Z-fork/);
    expect(() => macConfig(base, { version: "0.8.15" })).toThrow(/X\.Y\.Z-fork/);
  });
});
