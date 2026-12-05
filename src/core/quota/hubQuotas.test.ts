import type { QuotaWindowView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { parseAllowanceReading } from "./allowanceReader";
import { buildModelsCatalog, windowsForModels } from "./catalog";

/**
 * A gateway's account list read as an allowance reading (docs/quota.md, "A
 * gateway's account list"), in the shape `magpie quota --json` prints, with
 * synthetic accounts.
 */

const NOW = Date.parse("2026-12-05T05:30:00Z");
const CUSTOM = "fm-custom-0123456789abcdef";

const HUB = [
  {
    provider: "grok",
    windows: [{ name: "7 days", used: 50, remaining: 50, resetsAt: "2026-12-08T23:37:43.181Z" }],
  },
  {
    provider: "codex",
    windows: [
      { name: "5 hours", used: 0, remaining: 100, resetsAt: "2026-12-05T09:57:21Z" },
      { name: "7 days", used: 28, remaining: 72, resetsAt: "2026-12-10T07:41:28Z" },
    ],
  },
  {
    provider: "codex",
    windows: [
      // A reset already passed says nothing of the next.
      { name: "5 hours", used: 10, resetsAt: "2026-12-05T01:00:00Z" },
      { name: "7 days", used: 16, remaining: 84, resetsAt: "2026-12-10T07:37:58Z" },
    ],
  },
  {
    provider: "devin",
    windows: [{ name: "7 days", used: 51, remaining: 49, resetsAt: "2026-12-06T08:00:00Z" }],
  },
  {
    provider: "agy-cli",
    windows: [
      { name: "Gemini · 7 days", remaining: 64, pool: "Gemini" },
      { name: "Claude & GPT · 7 days", remaining: 10, pool: "Claude & GPT" },
    ],
  },
  { provider: "claude", on: false, windows: [{ name: "7 days", remaining: 5 }] },
  { provider: "anthropic", windows: [{ name: "7 days", remaining: 5, aside: true }] },
  { provider: "kimi", windows: [{ name: "7 days", remaining: 5 }] },
];

const summary = (windows: QuotaWindowView[] | undefined) =>
  windows?.map(({ id, label, percentRemaining, resetsAtMs, windowSeconds }) => ({
    id,
    label,
    percentRemaining,
    resetsAtMs,
    windowSeconds,
  }));

describe("a gateway's account list", () => {
  it("scopes each provider's windows to its model family, as the pool's mean share left and soonest reset ahead", () => {
    expect(summary(parseAllowanceReading(JSON.stringify(HUB), NOW)?.windows)).toEqual([
      {
        id: "model:devin:7d",
        label: "Devin · 7 days",
        percentRemaining: 49,
        resetsAtMs: Date.parse("2026-12-06T08:00:00Z"),
        windowSeconds: 604_800,
      },
      {
        id: "model:gemini:7d",
        label: "Gemini · 7 days",
        percentRemaining: 64,
        resetsAtMs: undefined,
        windowSeconds: 604_800,
      },
      {
        id: "model:gpt:5h",
        label: "Codex · 5 hours",
        percentRemaining: 95,
        resetsAtMs: Date.parse("2026-12-05T09:57:21Z"),
        windowSeconds: 18_000,
      },
      {
        id: "model:gpt:7d",
        label: "Codex · 7 days",
        percentRemaining: 78,
        resetsAtMs: Date.parse("2026-12-10T07:37:58Z"),
        windowSeconds: 604_800,
      },
      {
        id: "model:grok:7d",
        label: "Grok · 7 days",
        percentRemaining: 50,
        resetsAtMs: Date.parse("2026-12-08T23:37:43.181Z"),
        windowSeconds: 604_800,
      },
    ]);
  });

  it("reads the list object a gateway answers over HTTP as the bare list", () => {
    expect(parseAllowanceReading(JSON.stringify({ object: "list", data: HUB }), NOW)).toEqual(
      parseAllowanceReading(JSON.stringify(HUB), NOW),
    );
  });

  it("names a pool whose accounts' providers read differently by both", () => {
    const reading = parseAllowanceReading(
      JSON.stringify([
        { provider: "codex", windows: [{ name: "7 days", remaining: 20 }] },
        { provider: "openai", windows: [{ name: "7 days", remaining: 60 }] },
        { provider: "xai", windows: [{ name: "1 day", remaining: 70 }] },
      ]),
      NOW,
    );
    expect(
      reading?.windows.map(({ id, label, percentRemaining }) => [id, label, percentRemaining]),
    ).toEqual([
      ["model:gpt:7d", "Codex / GPT · 7 days", 40],
      ["model:grok:1d", "Grok · 1 day", 70],
    ]);
  });

  it("is no reading, never a zero, when it places no window or too many", () => {
    const many = Array.from({ length: 17 }, (_, index) => ({
      provider: "codex",
      windows: [{ name: `${index + 1} days`, remaining: 50 }],
    }));
    for (const output of [
      [],
      { object: "list", data: [] },
      [{ provider: "kimi", windows: [{ name: "7 days", remaining: 50 }] }],
      [{ provider: "codex", windows: [{ name: "Plan", remaining: 50 }] }],
      [{ provider: "codex", windows: [{ name: "7 days", aside: true, remaining: 50 }] }],
      [{ provider: "codex", windows: [{ name: "7 days" }] }],
      [{ windows: [{ name: "7 days", remaining: 50 }] }],
      many,
    ])
      expect(parseAllowanceReading(JSON.stringify(output), NOW), JSON.stringify(output)).toBe(
        undefined,
      );
  });
});

describe("a gateway's reading on a custom connection's models", () => {
  const row = (windows: QuotaWindowView[], stale = false) => ({
    provider: CUSTOM,
    label: "Gateway",
    accountId: "gateway",
    accountLabel: "Gateway",
    status: "ok" as const,
    stale,
    measuredAt: NOW,
    windows,
  });
  const window = (id: string, percentRemaining: number): QuotaWindowView => ({
    id,
    label: id,
    percentRemaining,
  });
  const catalog = (ids: string[], windows: QuotaWindowView[], stale = false) =>
    Object.fromEntries(
      buildModelsCatalog(
        ids.map((id) => ({ provider: CUSTOM, id, name: id })),
        [row(windows, stale)],
        new Date(NOW).toISOString(),
        NOW,
      ).models.map((model) => [model.id, model.effectivePercentRemaining]),
    );

  it("bounds a model by the scope whose slug comes earliest in its id, then the most specific", () => {
    expect(
      catalog(
        ["devin/claude-opus-5-5", "claude-opus-5-5", "claude-sonnet-5"],
        [
          window("model:claude:7d", 30),
          window("model:claude-opus:7d", 10),
          window("model:devin:7d", 80),
        ],
      ),
    ).toEqual({ "devin/claude-opus-5-5": 80, "claude-opus-5-5": 10, "claude-sonnet-5": 30 });
  });

  it("leaves out a model no window of a fresh reading bounds, so no allowance is read for it", () => {
    const windows = [window("model:gpt:7d", 70)];
    expect(catalog(["gpt-6.1", "kimi-k3"], windows)).toEqual({ "gpt-6.1": 70 });
    // A stale reading says nothing of which models it bounds.
    expect(Object.keys(catalog(["gpt-6.1", "kimi-k3"], windows, true)).sort()).toEqual([
      "gpt-6.1",
      "kimi-k3",
    ]);
    // An account-wide window bounds every model.
    expect(catalog(["kimi-k3"], [...windows, window("seven_day", 40)])).toEqual({ "kimi-k3": 40 });
  });

  it("keeps on a connection's row only the pools that bound its own models and every account-wide one", () => {
    const windows = [
      window("model:claude:7d", 30),
      window("model:devin:7d", 49),
      window("model:gpt:7d", 78),
      window("model:grok:7d", 50),
      window("seven_day", 40),
    ];
    expect(windowsForModels(CUSTOM, windows, ["gpt-6.1", "grok-5"]).map((kept) => kept.id)).toEqual(
      ["model:gpt:7d", "model:grok:7d", "seven_day"],
    );
    // devin/claude-opus-5-5 reads model:devin, not model:claude, so a Devin-only connection drops Claude's pool.
    expect(
      windowsForModels(CUSTOM, windows, ["devin/claude-opus-5-5"]).map((kept) => kept.id),
    ).toEqual(["model:devin:7d", "seven_day"]);
    // Filtering that would leave none keeps the reading whole.
    const pools = windows.slice(0, 4);
    expect(windowsForModels(CUSTOM, pools, ["kimi-k3"])).toEqual(pools);
  });
});
