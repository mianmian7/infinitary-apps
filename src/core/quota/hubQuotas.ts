import type { QuotaWindowView } from "@shared/quota";
import { buildWindow } from "./pace";

/**
 * A subscription gateway's account list as an allowance reading (docs/quota.md,
 * "A gateway's account list"): the bare array `magpie quota --json` prints, or
 * the `{"object":"list","data":[...]}` its gateway answers over HTTP.
 */

/** The pool a gateway provider's accounts fill: the model family scope it bounds and its name. */
type Pool = Readonly<{ scope: string; name: string }>;

// i18n-exempt: vendors' product names.
const POOLS: Readonly<Record<string, Pool>> = {
  codex: { scope: "gpt", name: "Codex" },
  openai: { scope: "gpt", name: "GPT" },
  chatgpt: { scope: "gpt", name: "GPT" },
  grok: { scope: "grok", name: "Grok" },
  xai: { scope: "grok", name: "Grok" },
  claude: { scope: "claude", name: "Claude" },
  anthropic: { scope: "claude", name: "Claude" },
  devin: { scope: "devin", name: "Devin" },
  gemini: { scope: "gemini", name: "Gemini" },
};

/** An Antigravity account's windows each name a pool; only its Gemini pool bounds a gateway's models. */
const ANTIGRAVITY = new Set(["antigravity", "agy-cli", "agy"]);

/** A window's length in its name ("7 days", "Gemini · 5 hours", "Daily"). */
const LENGTH = /\b(\d{1,4})\s+(minute|hour|day|week|month)s?\b/i;
const PERIOD_LENGTHS: Readonly<Record<string, { suffix: string; seconds: number; text: string }>> =
  {
    daily: { suffix: "1d", seconds: 86_400, text: "1 day" },
    weekly: { suffix: "1w", seconds: 604_800, text: "1 week" },
    monthly: { suffix: "1mo", seconds: 2_592_000, text: "1 month" },
  };
const UNITS: Readonly<Record<string, { suffix: string; seconds: number }>> = {
  minute: { suffix: "m", seconds: 60 },
  hour: { suffix: "h", seconds: 3_600 },
  day: { suffix: "d", seconds: 86_400 },
  week: { suffix: "w", seconds: 604_800 },
  month: { suffix: "mo", seconds: 2_592_000 },
};

function windowLength(
  name: unknown,
): { suffix: string; seconds: number; text: string } | undefined {
  if (typeof name !== "string") return undefined;
  const match = name.match(LENGTH);
  const unit = UNITS[match?.[2]?.toLowerCase() ?? ""];
  if (match?.[1] && unit) {
    const count = Number(match[1]);
    if (count > 0)
      return { suffix: `${count}${unit.suffix}`, seconds: count * unit.seconds, text: match[0] };
  }
  const period = name.toLowerCase().match(/\b(daily|weekly|monthly)\b/)?.[1];
  return period ? PERIOD_LENGTHS[period] : undefined;
}

/** One family's window across the accounts that share it. */
type Pooled = {
  length: string;
  seconds: number;
  names: Set<string>;
  lefts: number[];
  resetsAtMs?: number;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function accountList(parsed: unknown): Record<string, unknown>[] | undefined {
  const list = record(parsed)?.object === "list" ? record(parsed)?.data : parsed;
  if (!Array.isArray(list) || list.length === 0) return undefined;
  const accounts = list.map(record);
  return accounts.every((account) => typeof account?.provider === "string")
    ? (accounts as Record<string, unknown>[])
    : undefined;
}

function poolOf(provider: string, window: Record<string, unknown>): Pool | undefined {
  if (!ANTIGRAVITY.has(provider)) return POOLS[provider];
  return String(window.pool).toLowerCase() === "gemini" ? POOLS.gemini : undefined;
}

function percentLeft(window: Record<string, unknown>): number | undefined {
  const left =
    typeof window.remaining === "number"
      ? window.remaining
      : typeof window.used === "number"
        ? 100 - window.used
        : Number.NaN;
  return Number.isFinite(left) ? Math.min(100, Math.max(0, left)) : undefined;
}

/**
 * The windows a gateway's account list gives, or nothing when the output is
 * no such list or the list places no window. Each account's window bounds its
 * provider's model family as `model:<family>:<length>`; a family's window is
 * the mean share left across its accounts, resetting at the soonest reset
 * still ahead. An account turned off, a window set aside, and a provider or
 * length the table does not know are skipped.
 */
export function hubWindows(parsed: unknown, now: number): QuotaWindowView[] | undefined {
  const accounts = accountList(parsed);
  if (!accounts) return undefined;
  const pools = new Map<string, Pooled>();
  for (const account of accounts) {
    if (account.on === false || account.enabled === false || !Array.isArray(account.windows))
      continue;
    const provider = String(account.provider).toLowerCase();
    for (const raw of account.windows) {
      const window = record(raw);
      if (!window || window.aside === true) continue;
      const pool = poolOf(provider, window);
      const length = windowLength(window.name);
      const left = percentLeft(window);
      if (!pool || !length || left === undefined) continue;
      const id = `model:${pool.scope}:${length.suffix}`;
      const pooled = pools.get(id) ?? {
        length: length.text,
        seconds: length.seconds,
        names: new Set<string>(),
        lefts: [],
      };
      pooled.names.add(pool.name);
      pooled.lefts.push(left);
      const reset = typeof window.resetsAt === "string" ? Date.parse(window.resetsAt) : Number.NaN;
      if (reset > now && reset < (pooled.resetsAtMs ?? Number.POSITIVE_INFINITY))
        pooled.resetsAtMs = reset;
      pools.set(id, pooled);
    }
  }
  if (pools.size === 0) return undefined;
  return [...pools.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, pooled]) =>
      buildWindow({
        id,
        // i18n-exempt: product names and the gateway's own window length.
        label: `${[...pooled.names].sort().join(" / ")} · ${pooled.length}`,
        percentRemaining:
          Math.round(
            (pooled.lefts.reduce((sum, left) => sum + left, 0) / pooled.lefts.length) * 10,
          ) / 10,
        ...(pooled.resetsAtMs !== undefined ? { resetsAtMs: pooled.resetsAtMs } : {}),
        windowSeconds: pooled.seconds,
        now,
      }),
    );
}
