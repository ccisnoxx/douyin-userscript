/** 兼容跨窗口 Promise 和实现了 then 的回调结果，同步响应保持同步。 */
export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value != null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof Reflect.get(value, "then") === "function"
  );
}
