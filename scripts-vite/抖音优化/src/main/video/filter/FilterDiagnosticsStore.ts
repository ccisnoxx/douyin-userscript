/**
 * In-memory diagnostics for video filter rule execution.
 *
 * Diagnostics are intentionally not persisted to GM storage because network feed
 * matching can be high-frequency and should not write on every aweme.
 */
import type { DouYinVideoFilterRule } from "./DouYinVideoFilterTypes";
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
  private readonly ruleDiagnostics = new Map<string, FilterRuleDiagnostic>();

  private ensureRuleDiagnostic(rule: DouYinVideoFilterRule) {
    const existed = this.ruleDiagnostics.get(rule.uuid);
    if (existed) {
      existed.name = rule.name;
      return existed;
    }
    const diagnostic: FilterRuleDiagnostic = {
      uuid: rule.uuid,
      name: rule.name,
      hitCount: 0,
    };
    this.ruleDiagnostics.set(rule.uuid, diagnostic);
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

  getRuleDiagnostic(ruleUuid: string) {
    return this.ruleDiagnostics.get(ruleUuid);
  }

  getAll() {
    return Array.from(this.ruleDiagnostics.values());
  }

  clearRule(ruleUuid: string) {
    this.ruleDiagnostics.delete(ruleUuid);
  }

  clearAll() {
    this.ruleDiagnostics.clear();
  }
}

export const filterDiagnosticsStore = new FilterDiagnosticsStore();

if (import.meta.env.DEV) {
  Reflect.set(unsafeWindow, "DouYinFilterDiagnosticsStore", filterDiagnosticsStore);
}
