import { isCustomApiProvider } from "@shared/customApi";
import type {
  CatalogModelView,
  ModelsCatalogView,
  QuotaProviderView,
  QuotaWindowView,
} from "@shared/quota";
import { allowanceProviderOf, answersOnCredits } from "@shared/quota";
import {
  allowanceSpent,
  classifyProviderWindows,
  compareSpendRank,
  providerScopes,
  type ScopeSignals,
} from "@shared/quotaSignals";
import type { QuotaCatalogModel } from "./auth";

type EffectiveView = {
  effectivePercentRemaining?: number;
  paceStatus?: CatalogModelView["paceStatus"];
  spendPriority?: number;
  lastsThroughReset?: boolean;
  /** Spent, and the account answers on credits (`answersOnCredits`). */
  onCredits?: true;
  /**
   * Read from a held Claude row's last reading (`routingRow`): when that
   * reading was measured, so a routing record can name its age.
   */
  heldReadingAt?: number;
};

/**
 * A Claude row held after a rejected sign-in the renewal did not fix
 * (docs/quota.md, "A rejected sign-in is held"): carried forward stale with
 * a `renewal_*` reason. `renewal_succeeded` is excluded: it marks a fresh
 * reading, and a later failure that carries that row forward with no reason
 * of its own keeps the old marker.
 */
function heldClaudeRow(provider: QuotaProviderView): boolean {
  return (
    provider.provider === "claude" &&
    provider.status === "ok" &&
    provider.stale &&
    provider.measuredAt !== undefined &&
    provider.reason !== undefined &&
    provider.reason.startsWith("renewal_") &&
    provider.reason !== "renewal_succeeded"
  );
}

/**
 * The row routing reads, or nothing when routing reads it as unknown. A
 * fresh row as it is; a held Claude row as if measured, through only the
 * windows of its last reading whose known reset is still ahead, so the
 * account can get the turn that renews it while its allowance is real;
 * every other stale row (a 429 wait, a network failure) nothing. The
 * Subscriptions row still draws the stale row through `providerScopes`,
 * which derives nothing from it.
 */
export function routingRow(
  provider: QuotaProviderView | undefined,
  nowMs: number,
): QuotaProviderView | undefined {
  if (provider?.status !== "ok") return undefined;
  if (!provider.stale) return provider;
  if (!heldClaudeRow(provider)) return undefined;
  const windows = provider.windows.filter(
    (window) => window.resetsAtMs !== undefined && window.resetsAtMs > nowMs,
  );
  if (windows.length === 0) return undefined;
  return { ...provider, stale: false, windows };
}

/**
 * How a routing record or the first mate's allowance line names a held
 * reading, so none passes it off as fresh: when it was measured, as an age
 * in whole minutes.
 */
export function heldReadingNote(heldReadingAt: number, nowMs: number): string {
  // i18n-exempt: a routing record's words, read by the first mate's model, never shown as is.
  return `held reading, measured ${Math.max(0, Math.round((nowMs - heldReadingAt) / 60_000))}m ago`;
}

/** A model id's or a scope slug's tokens: `devin/claude-opus-5-5` is devin, claude, opus, 5, 5. */
function scopeTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[._:/]/g, "-")
    .split("-")
    .filter(Boolean);
}

/** Where a "model:<slug>" scope's tokens first appear, contiguous, in a model id's; -1 when they do not. */
function scopeStart(scope: string, modelId: string): number {
  const slugTokens = scopeTokens(scope.replace(/^model:/, ""));
  const idTokens = scopeTokens(modelId);
  if (slugTokens.length === 0) return -1;
  outer: for (let start = 0; start <= idTokens.length - slugTokens.length; start++) {
    for (let offset = 0; offset < slugTokens.length; offset++) {
      if (idTokens[start + offset] !== slugTokens[offset]) continue outer;
    }
    return start;
  }
  return -1;
}

/**
 * Does a model-scoped quota window (a "model:<slug>" scope) apply to this
 * catalog model? Conservative on purpose: the slug's normalized tokens must
 * appear contiguously inside the model id's ("fable" in claude-fable-5;
 * "opus" in claude-opus-4-5; "devin" in devin/claude-opus-5-5). A vendor
 * codename that matches nothing falls back to the account-wide scope rather
 * than a guessed narrowing.
 */
export function scopeAppliesToModel(scope: string, modelId: string): boolean {
  return scopeStart(scope, modelId) >= 0;
}

/**
 * Of the model scopes that apply to `modelId`, the one whose slug comes
 * earliest in its id, then the most specific (`model:devin` before
 * `model:claude` for devin/claude-opus-5-5; `model:claude-opus` before
 * `model:claude` for claude-opus-4-5).
 */
function bestModelScope<T extends { scope: string }>(
  candidates: readonly T[],
  modelId: string,
): T | undefined {
  let best: { candidate: T; start: number; size: number } | undefined;
  for (const candidate of candidates) {
    if (!candidate.scope.startsWith("model:")) continue;
    const start = scopeStart(candidate.scope, modelId);
    const size = scopeTokens(candidate.scope).length;
    if (start >= 0 && (!best || start < best.start || (start === best.start && size > best.size)))
      best = { candidate, start, size };
  }
  return best?.candidate;
}

/**
 * A custom connection's reading held to its own models (docs/custom-api.md,
 * "An allowance address"): a gateway names every pool it has, so only model
 * scopes that actually bound at least one of this connection's models stay
 * (by the same earliest-match rule `modelScope` uses), beside any
 * account-wide windows. A connection with no models, or a reading that would
 * keep no window, is kept whole.
 */
export function windowsForModels(
  provider: string,
  windows: QuotaWindowView[],
  modelIds: readonly string[],
): QuotaWindowView[] {
  if (modelIds.length === 0) return windows;
  const { scoped } = classifyProviderWindows(provider, windows);
  const modelScopes = [...scoped.keys()]
    .filter((scope) => scope.startsWith("model:"))
    .map((scope) => ({ scope }));
  const used = new Set(
    modelIds
      .map((id) => bestModelScope(modelScopes, id)?.scope)
      .filter((scope): scope is string => scope !== undefined),
  );
  const foreign = new Set(
    [...scoped].flatMap(([scope, list]) =>
      scope.startsWith("model:") && !used.has(scope) ? list : [],
    ),
  );
  const kept = windows.filter((window) => !foreign.has(window));
  return kept.length > 0 ? kept : windows;
}

/**
 * The scope that bounds a model on one row: the winning model scope
 * (`bestModelScope`), else the account-wide scope.
 */
function modelScope(
  provider: QuotaProviderView,
  nowMs: number,
  modelId?: string,
): ScopeSignals | undefined {
  const view = providerScopes(provider, nowMs);
  return (modelId ? bestModelScope(view.scopes, modelId) : undefined) ?? view.allModels;
}

/** When the window holding a model's least headroom on one account row resets. */
export function limitingResetOf(
  provider: QuotaProviderView,
  nowMs: number,
  modelId?: string,
): number | undefined {
  const row = routingRow(provider, nowMs);
  if (!row) return undefined;
  const id = modelScope(row, nowMs, modelId)?.limitingWindowId;
  return row.windows.find((window) => window.id === id)?.resetsAtMs;
}

/**
 * One account row's effective view for a model: the account-wide scope
 * (windows that jointly bound every model), narrowed by a model-scoped
 * window when one names this model. Model windows never drag the
 * account-wide minimum down for OTHER models - that is the scope rule.
 */
export function effectiveFromProvider(
  provider: QuotaProviderView | undefined,
  nowMs: number,
  modelId?: string,
): EffectiveView {
  const row = routingRow(provider, nowMs);
  if (!row) return {};
  const scope = modelScope(row, nowMs, modelId);
  if (!scope) return {};
  // The pace label keeps the pre-existing display ladder over the scope's
  // own windows (ahead - the conserve signal - outranks the rest).
  const scopeWindowIds = new Set(scope.boundedBy);
  const paces = row.windows
    .filter((window) => scopeWindowIds.has(window.id))
    .map((window) => window.pace)
    .filter((value): value is NonNullable<typeof value> => Boolean(value));
  const paceStatus = paces.includes("ahead")
    ? "ahead"
    : paces.includes("behind")
      ? "behind"
      : paces.includes("on_pace")
        ? "on_pace"
        : paces.includes("unknown")
          ? "unknown"
          : undefined;
  return {
    ...(scope.effectivePercentRemaining !== undefined
      ? { effectivePercentRemaining: scope.effectivePercentRemaining }
      : {}),
    ...(paceStatus ? { paceStatus } : {}),
    ...(scope.spendPriority !== undefined ? { spendPriority: scope.spendPriority } : {}),
    ...(scope.runway.status === "through_reset"
      ? { lastsThroughReset: true }
      : scope.runway.status === "unknown"
        ? {}
        : { lastsThroughReset: false }),
    ...(scope.effectivePercentRemaining !== undefined &&
    scope.effectivePercentRemaining <= 0 &&
    answersOnCredits(row)
      ? { onCredits: true as const }
      : {}),
    ...(row !== provider && row.measuredAt !== undefined ? { heldReadingAt: row.measuredAt } : {}),
  };
}

/**
 * What an account pick reads of one account row, as read at `nowMs`
 * (`effectiveFromProvider`): whether each scope - every model's, then each a
 * model window names - is spent, and whether the account answers on credits.
 * A wait compares it, so a window's reset that passes changes it with no new
 * reading.
 */
export function spentScopes(provider: QuotaProviderView, nowMs: number): unknown[] {
  const row = routingRow(provider, nowMs);
  if (!row) return [];
  const view = providerScopes(row, nowMs);
  return [
    answersOnCredits(row),
    ...[view.allModels, ...view.scopes].flatMap((scope) =>
      scope
        ? [
            [
              scope.scope,
              scope.effectivePercentRemaining !== undefined && scope.effectivePercentRemaining <= 0,
            ],
          ]
        : [],
    ),
  ];
}

/** Included allowance first, then credits, then a spent allowance. */
function creditsRank(effective: EffectiveView): number {
  return allowanceSpent(effective) ? 2 : effective.onCredits ? 1 : 0;
}

/**
 * With N accounts per provider (broker phase 2), a model's catalog signals
 * are the BEST account's - the routing engine picks the model, then the
 * account-selection step picks which account serves it. Best is the highest
 * spend priority when any account has one (that is the account with paid
 * allowance on track to expire unused), an account projected to last
 * through its resets before one projected to run out, and highest
 * effective remaining otherwise; an unmeasurable signal is never ranked as
 * zero.
 */
function effectiveAcrossAccounts(
  rows: QuotaProviderView[],
  nowMs: number,
  modelId: string,
): EffectiveView {
  let best: EffectiveView = {};
  for (const row of rows) {
    const effective = effectiveFromProvider(row, nowMs, modelId);
    if (effective.effectivePercentRemaining === undefined) continue;
    // Credits come after every included allowance, and before a spent one.
    if (
      best.effectivePercentRemaining !== undefined &&
      creditsRank(effective) !== creditsRank(best)
    ) {
      if (creditsRank(effective) < creditsRank(best)) best = effective;
      continue;
    }
    const order = compareSpendRank(effective, best);
    const wins =
      best.effectivePercentRemaining === undefined ||
      order < 0 ||
      (order === 0 &&
        effective.spendPriority === undefined &&
        effective.effectivePercentRemaining > best.effectivePercentRemaining);
    if (wins) best = effective;
  }
  if (best.effectivePercentRemaining !== undefined) return best;
  // No measurable account: fall back to the first row's pace-only view.
  return rows.length > 0 ? effectiveFromProvider(rows[0], nowMs, modelId) : {};
}

function runwayRank(model: CatalogModelView): number {
  if (typeof model.effectivePercentRemaining === "number") return model.effectivePercentRemaining;
  return -1;
}

/**
 * Marks each model whose allowance is spent but an account of its provider
 * answers on credits (`answersOnCredits`), and unmarks the rest: the catalog
 * a fixture supplies and the one built from readings are marked alike, and
 * a switch turned off unmarks at once.
 */
export function markCredits(
  catalog: ModelsCatalogView,
  providers: QuotaProviderView[],
): ModelsCatalogView {
  const credited = new Set(
    providers.filter((row) => answersOnCredits(row)).map((row) => row.provider),
  );
  return {
    ...catalog,
    models: catalog.models.map((model) => {
      const { onCredits: _was, ...rest } = model;
      const spent =
        typeof model.effectivePercentRemaining === "number" && model.effectivePercentRemaining <= 0;
      return spent && credited.has(model.provider) ? { ...rest, onCredits: true } : rest;
    }),
  };
}

/**
 * The allowance row id a served provider's rows carry: its quota provider's,
 * or a custom connection's own provider id, whose only rows are its
 * allowance reader's (docs/custom-api.md, "An allowance reader").
 */
export function allowanceRowProviderOf(provider: string): string | undefined {
  return allowanceProviderOf(provider) ?? (isCustomApiProvider(provider) ? provider : undefined);
}

export function buildModelsCatalog(
  models: QuotaCatalogModel[],
  providers: QuotaProviderView[],
  generatedAt: string,
  nowMs?: number,
): ModelsCatalogView {
  const at =
    nowMs ?? (Number.isFinite(Date.parse(generatedAt)) ? Date.parse(generatedAt) : Date.now());
  const byQuotaId = new Map<string, QuotaProviderView[]>();
  for (const provider of providers) {
    const rows = byQuotaId.get(provider.provider) ?? [];
    rows.push(provider);
    byQuotaId.set(provider.provider, rows);
  }
  const catalog: CatalogModelView[] = models.flatMap((model) => {
    const quotaId = allowanceRowProviderOf(model.provider);
    if (!quotaId) return [];
    const rows = byQuotaId.get(quotaId) ?? [];
    // A custom connection's model has a row only while its reader is set, and
    // is bounded only while a window of a fresh reading bounds it; otherwise it
    // stays a model no allowance is read for (docs/routing.md).
    if (
      isCustomApiProvider(quotaId) &&
      rows.every((row) => {
        const read = routingRow(row, at);
        return read !== undefined && modelScope(read, at, model.id) === undefined;
      })
    )
      return [];
    // When a held reading was measured is a routing record's fact, not the catalog's.
    const { heldReadingAt: _held, ...effective } = effectiveAcrossAccounts(rows, at, model.id);
    return [
      {
        provider: quotaId,
        id: model.id,
        label: model.name,
        ...effective,
      },
    ];
  });
  // Spend-priority order: the scope whose paid
  // allowance is most on track to expire unused comes first, among models
  // projected to last through their resets before those projected to run
  // out (INF-898). Models without a measurable signal keep runway order
  // among themselves - unknown is not zero, and headroom is still real
  // evidence.
  catalog.sort((a, b) => {
    const order = compareSpendRank(a, b);
    if (order !== 0) return order;
    const rank = runwayRank(b) - runwayRank(a);
    if (rank !== 0) return rank;
    return `${a.provider}/${a.id}`.localeCompare(`${b.provider}/${b.id}`);
  });
  return { generatedAt, models: catalog };
}
