import type { DouYinVideoFilterState } from "./DouYinVideoFilterState";

export type NetworkAwemeConsumerNeed = "raw" | "stats" | "resources";

export const DEFAULT_RESPONSE_FILTER_BUDGET_MS = 250;

type Registration = {
  filterState?: typeof DouYinVideoFilterState;
  responseBudgetMs?: number;
  recordMode: "hot" | "cold";
};

export type NetworkFilterEpoch = {
  state: typeof DouYinVideoFilterState;
  controller: AbortController;
  responseBudgetMs: number;
};

/** 注册的生命周期与过滤器的一次连续激活分离，回退到旧注册时重新发放信号。 */
export class NetworkAwemeConsumers {
  private readonly registrations = new Set<Registration>();
  private active?: Registration;
  private epoch?: NetworkFilterEpoch;
  get filter() {
    return this.epoch;
  }
  get size() {
    return this.registrations.size;
  }
  get hasCollector() {
    for (const record of this.registrations) if (!record.filterState) return true;
    return false;
  }
  get recordMode() {
    for (const record of this.registrations) {
      if (record.recordMode === "hot") return "hot";
    }
    return "cold";
  }
  register(
    id: string,
    options?: {
      filterState?: typeof DouYinVideoFilterState;
      responseBudgetMs?: number;
      needs?: readonly NetworkAwemeConsumerNeed[];
    }
  ) {
    const needs = options?.needs;
    const hot = needs?.length ? needs.includes("raw") || needs.includes("resources") : id !== "counts";
    const record: Registration = {
      filterState: options?.filterState,
      responseBudgetMs: options?.responseBudgetMs,
      recordMode: hot ? "hot" : "cold",
    };
    this.registrations.add(record);
    if (record.filterState) this.activate(record)?.abort();
    return (onEmpty: () => void) => {
      if (!this.registrations.delete(record)) return;
      let outgoing: AbortController | undefined;
      if (record === this.active) {
        let latest: Registration | undefined;
        for (const other of this.registrations) if (other.filterState) latest = other;
        outgoing = this.activate(latest);
      }
      // 最后一个使用者退出时，旧事务必须先失效。中止监听可以同步重挂过滤器。
      try {
        if (!this.registrations.size) onEmpty();
      } finally {
        outgoing?.abort();
      }
    };
  }
  private activate(next?: Registration) {
    const previous = this.epoch;
    this.active = next;
    this.epoch = next?.filterState
      ? {
          state: next.filterState,
          controller: new AbortController(),
          responseBudgetMs: next.responseBudgetMs ?? DEFAULT_RESPONSE_FILTER_BUDGET_MS,
        }
      : undefined;
    return previous?.controller;
  }
}
