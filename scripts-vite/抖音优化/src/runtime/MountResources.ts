export type Cleanup = () => void;
type Resource = Cleanup | Element | null | undefined | void;
export type SyncMountResult = Resource | Resource[];
export type MountResult = SyncMountResult | Promise<SyncMountResult>;

/** 每次挂载独占一个释放栈。过期的异步结果仍交还原栈，不能写入下一次挂载。 */
export class MountResources {
  readonly controller = new AbortController();
  readonly cleanups: Cleanup[] = [];

  constructor(private readonly report: (phase: "abort" | "cleanup", error: unknown) => void) {}

  get signal() {
    return this.controller.signal;
  }

  add(cleanup: Cleanup) {
    if (this.signal.aborted) this.run(cleanup);
    else this.cleanups.push(cleanup);
  }

  adopt(result: MountResult, onRejected: (error: unknown) => void) {
    if (result && typeof result === "object" && "then" in result && typeof result.then === "function") {
      Promise.resolve(result).then((resources) => this.accept(resources), onRejected);
    } else {
      this.accept(result as SyncMountResult);
    }
  }

  private accept(result: SyncMountResult) {
    if (Array.isArray(result)) {
      // 已经释放的栈不能再入栈，直接按与正常卸载相同的逆序回收。
      if (this.signal.aborted) {
        for (let i = result.length - 1; i >= 0; i--) this.accept(result[i]);
      } else {
        for (const resource of result) this.accept(resource);
      }
    } else if (typeof result === "function") {
      this.add(result);
    } else if (result && typeof result.remove === "function") {
      this.add(() => result.remove());
    }
  }

  private run(cleanup: Cleanup) {
    try {
      cleanup();
    } catch (error) {
      this.report("cleanup", error);
    }
  }

  release() {
    if (this.signal.aborted) return;
    try {
      this.controller.abort();
    } catch (error) {
      this.report("abort", error);
    }
    while (this.cleanups.length) this.run(this.cleanups.pop()!);
  }
}
