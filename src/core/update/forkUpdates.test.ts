import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createInstalledUpdateChecker } from "./updateChecker";

describe("a fork build's updates", () => {
  it.each([
    ["darwin", "0.8.15-fork.2"],
    ["linux", "0.8.15-fork"],
    ["win32", "0.8.15-fork.local"],
  ] as const)(
    "on %s, %s never reads upstream's feeds or installs over itself",
    async (platform, version) => {
      const check = vi.fn();
      const fetchImpl = vi.fn();
      const checker = createInstalledUpdateChecker({
        app: { version, packaged: true, platform, userDataDir: scratchDir("inf-fork-update-") },
        ...(platform === "darwin"
          ? {
              macDriver: {
                installation: { kind: "direct" as const },
                check,
                download: vi.fn(),
                install: vi.fn(),
              },
            }
          : {}),
        fetchImpl: fetchImpl as unknown as typeof fetch,
        openExternal: vi.fn(),
      });

      const status = await checker.checkNow();
      expect(status).toMatchObject({
        currentVersion: version,
        updateAvailable: false,
        latestVersion: null,
      });
      expect(status.problem).toBeUndefined();
      expect((await checker.install()).ok).toBe(false);
      expect(await checker.follow?.("9.9.9")).toEqual({ ok: false, reason: "installation" });
      expect(check).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );
});
