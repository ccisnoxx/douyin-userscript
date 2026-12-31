import { GM_deleteValue, GM_getValue, GM_listValues, GM_setValue } from "ViteGM";
import { KEY } from "./panel-config";

type Config = Record<string, unknown>;

export class ConfigImportError extends Error {
  constructor(
    readonly verified: number,
    readonly total: number,
    cause: unknown
  ) {
    super("配置未完整写入或核对失败，已停止后续操作", { cause });
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const matches = (actual: Config, expected: Config) =>
  Object.keys(expected).every((key) => Object.hasOwn(actual, key) && same(actual[key], expected[key]));
const sameSnapshot = (actual: Config, expected: Config) =>
  Object.keys(actual).length === Object.keys(expected).length && matches(actual, expected);

const isObject = (value: unknown): value is Config =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function readScriptConfig(fallbackKeys: string[] = [KEY]): Config {
  const keys = typeof GM_listValues === "function" ? GM_listValues() : fallbackKeys;
  return Object.fromEntries(keys.map((key) => [key, GM_getValue(key)]).filter(([, value]) => value !== undefined));
}

export function prepareConfigImport(text: string, before: Config) {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  if (!isObject(data) || !Object.keys(data).length || (Object.hasOwn(data, KEY) && !isObject(data[KEY]))) return;
  const incoming = data;
  // 旧版读取不存在的面板会回写 {}，这种规则备份同样没有清空面板的权限。
  const hasPanel = isObject(incoming[KEY]) && Object.keys(incoming[KEY]).length > 0;
  const targets = Object.keys(incoming).filter((key) => key !== KEY || hasPanel);
  if (typeof GM_listValues !== "function") before = { ...readScriptConfig(targets), ...before };
  const canReplace = hasPanel && typeof GM_listValues === "function" && typeof GM_deleteValue === "function";
  return {
    hasPanel,
    canReplace,
    commit(replace: boolean, signal?: AbortSignal, assertActive?: () => void) {
      if (signal?.aborted || (replace && !canReplace)) return false;
      // 合并只保护指定字段，清空则保护整个快照。每轮都包括已写、待写和原本无需修改的目标。
      const matchesTargets = (actual: Config, expected: Config) => {
        if (replace) return sameSnapshot(actual, expected);
        return targets.every((key) => {
          if (key !== KEY) return same(actual[key], expected[key]);
          const a = actual[key] ?? {};
          const b = expected[key] ?? {};
          return (
            isObject(a) &&
            isObject(b) &&
            Object.keys(incoming[KEY] as Config).every((field) => same(a[field], b[field]))
          );
        });
      };
      let current = readScriptConfig(targets);
      if (!matchesTargets(current, before)) return false;
      const expected: Config = Object.assign(Object.create(null), current);
      // JSON 里不存在 undefined，用它表示删除。先写后删，失败时不回滚其他标签可能已经改过的值。
      const changes = targets.filter((key) => {
        const value = incoming[key];
        const old = current[key];
        if (!replace && key === KEY && isObject(value)) return !isObject(old) || !matches(old, value);
        return !same(old, value);
      });
      if (replace) changes.push(...Object.keys(current).filter((key) => !Object.hasOwn(incoming, key)));
      let verified = 0;
      try {
        for (const key of changes) {
          signal?.throwIfAborted();
          let next = Object.hasOwn(incoming, key) ? incoming[key] : undefined;
          if (!replace && key === KEY && isObject(next)) next = { ...(current[key] as Config), ...next };
          assertActive?.();
          if (next === undefined) {
            GM_deleteValue(key);
            delete expected[key];
          } else {
            GM_setValue(key, next);
            expected[key] = next;
          }
          // 本次读回同时是下一项的前置检查。监听器可能在写入期间改回前项或改变清空范围。
          current = readScriptConfig(targets);
          if (!same(current[key], next)) throw new Error("配置写入后读回不一致");
          verified++;
          if (!matchesTargets(current, expected)) throw new Error("写入期间配置发生变化");
        }
        signal?.throwIfAborted();
      } catch (cause) {
        throw new ConfigImportError(verified, changes.length, cause);
      }
      return true;
    },
  };
}
