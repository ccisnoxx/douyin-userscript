/**
 * In-memory diagnostics for video filter rule execution.
 *
 * Diagnostics are intentionally not persisted to GM storage because network feed
 * matching can be high-frequency and should not write on every aweme.
 */
import type { DouYinVideoFilterRule } from "./DouYinVideoFilterTypes";
import { serializeRule } from "./FilterRuleIdentity";
import { unsafeWindow } from "ViteGM";

export type FilterRuleDiagnostic = {
  uuid: string;
  name: string;
  hitCount: number;
  lastHitTime?: number;
  lastScope?: string;
  lastError?: string;
  lastSampleAwemeId?: string;
  lastDurationMs?: number;
  timeoutCount?: number;
  consecutiveTimeoutCount?: number;
  abortedCount?: number;
  disabledReason?: string;
};

type FilterRuleDiagnosticContext = {
  scope: string;
  awemeId?: string;
  durationMs?: number;
};

const stringifyError = (error: unknown) => {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  if (typeof error === "string") {
    return error;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
};

export class FilterDiagnosticsStore {
  private generation = 0;
  get revision() {
    return this.generation;
  }

  private readonly ruleDiagnostics = new Map<string, FilterRuleDiagnostic>();

  // 只有仓库版本计划的源行在本版本内稳定。直接调用允许原位修改，按当前内容取键。
  private readonly versionedRows = new WeakMap<DouYinVideoFilterRule, string>();

  bindVersionedRule(rule: DouYinVideoFilterRule) {
    this.versionedRows.set(rule, serializeRule(rule));
  }

  private key(rule: DouYinVideoFilterRule) {
    return this.versionedRows.get(rule) ?? serializeRule(rule);
  }

  private ensureRuleDiagnostic(rule: DouYinVideoFilterRule) {
    const key = this.key(rule);
    const existed = this.ruleDiagnostics.get(key);
    if (existed) {
      existed.name = rule.name;
      return existed;
    }
    const diagnostic: FilterRuleDiagnostic = {
      uuid: rule.uuid,
      name: rule.name,
      hitCount: 0,
    };
    this.ruleDiagnostics.set(key, diagnostic);
    return diagnostic;
  }

  recordMatch(rule: DouYinVideoFilterRule, context: FilterRuleDiagnosticContext) {
    const diagnostic = this.ensureRuleDiagnostic(rule);
    diagnostic.hitCount++;
    diagnostic.lastHitTime = Date.now();
    diagnostic.lastScope = context.scope;
    diagnostic.lastSampleAwemeId = context.awemeId;
    diagnostic.lastDurationMs = context.durationMs;
  }

  recordError(rule: DouYinVideoFilterRule, context: FilterRuleDiagnosticContext, error: unknown) {
    const diagnostic = this.ensureRuleDiagnostic(rule);
    diagnostic.lastScope = context.scope;
    diagnostic.lastSampleAwemeId = context.awemeId;
    diagnostic.lastDurationMs = context.durationMs;
    diagnostic.lastError = stringifyError(error);
  }

  recordTimeout(rule: DouYinVideoFilterRule, context: FilterRuleDiagnosticContext, error: unknown) {
    const diagnostic = this.ensureRuleDiagnostic(rule);
    diagnostic.lastScope = context.scope;
    diagnostic.lastSampleAwemeId = context.awemeId;
    diagnostic.lastDurationMs = context.durationMs;
    diagnostic.lastError = stringifyError(error);
    diagnostic.timeoutCount = (diagnostic.timeoutCount ?? 0) + 1;
    diagnostic.consecutiveTimeoutCount = (diagnostic.consecutiveTimeoutCount ?? 0) + 1;
    return diagnostic.consecutiveTimeoutCount;
  }

  resetConsecutiveTimeouts(rule: DouYinVideoFilterRule) {
    const diagnostic = this.getRuleDiagnostic(rule);
    if (diagnostic) {
      diagnostic.consecutiveTimeoutCount = 0;
    }
  }

  recordAborted(rule: DouYinVideoFilterRule, context: FilterRuleDiagnosticContext) {
    const diagnostic = this.ensureRuleDiagnostic(rule);
    diagnostic.lastScope = context.scope;
    diagnostic.lastSampleAwemeId = context.awemeId;
    diagnostic.abortedCount = (diagnostic.abortedCount ?? 0) + 1;
  }

  recordDisabled(rule: DouYinVideoFilterRule, reason: string) {
    const diagnostic = this.ensureRuleDiagnostic(rule);
    diagnostic.disabledReason = reason;
  }

  getRuleDiagnostic(target: string | DouYinVideoFilterRule) {
    if (typeof target !== "string") return this.ruleDiagnostics.get(this.key(target));
    // 兼容只传 UUID 的调用。重复时不能把一行的诊断显示到另一行。
    const rows = this.getAll().filter((row) => row.uuid === target);
    return rows.length === 1 ? rows[0] : undefined;
  }

  getAll() {
    return Array.from(this.ruleDiagnostics.values());
  }

  clearRule(ruleUuid: string) {
    this.clearChanged([ruleUuid]);
  }

  clearChanged(ids: readonly string[], retained?: ReadonlySet<string>) {
    const changed = new Set(ids);
    for (const [key, row] of this.ruleDiagnostics) {
      if (changed.has(row.uuid) && !retained?.has(key)) this.ruleDiagnostics.delete(key);
    }
  }

  clearAll() {
    this.generation++;
    this.ruleDiagnostics.clear();
  }
}

export const filterDiagnosticsStore = new FilterDiagnosticsStore();

if (import.meta.env.DEV) {
  Reflect.set(unsafeWindow, "DouYinFilterDiagnosticsStore", filterDiagnosticsStore);
}
