import Qmsg from "qmsg";
import { log } from "../env.base";
import { withConfigWriteLock } from "./config-write-lock";
import { GM_getValue, unsafeWindow } from "ViteGM";
import { StorageUtils } from "./../utils/StorageUtils";
import { KEY } from "./panel-config";

const PopsPanelStorageApi = new StorageUtils(KEY);

if (import.meta.env.DEV) {
  Reflect.set(unsafeWindow ?? window, "PopsPanelStorageApi", PopsPanelStorageApi);
}

export { PopsPanelStorageApi };

// 连续输入只保留同一字段最后一个未执行的赋值。快捷键是相对操作，必须按顺序读取并切换。
const pending = new Map<string, symbol>();
export const isPanelWritePending = (key: string) => pending.has(key);
const readPanel = () => GM_getValue<Record<string, unknown>>(KEY) ?? {};

export async function writePanelValue(
  key: string,
  change: { value: unknown } | { update: (current: unknown, fields: Readonly<Record<string, unknown>>) => unknown }
) {
  const ticket = Symbol();
  if ("value" in change) pending.set(key, ticket);
  try {
    const before = "value" in change ? readPanel()[key] : undefined;
    const result = await withConfigWriteLock((assertActive) => {
      const fields = readPanel();
      const current = fields[key];
      const next = "update" in change ? change.update(current, fields) : change.value;
      if ("update" in change && next === undefined) return false;
      if ("value" in change) {
        if (pending.get(key) !== ticket) return false;
        if (JSON.stringify(current) !== JSON.stringify(before) && JSON.stringify(current) !== JSON.stringify(next)) {
          Qmsg.warning("设置已变化，未覆盖，请重新打开面板核对");
          return false;
        }
      }
      if (JSON.stringify(current) === JSON.stringify(next)) return true;
      if (next === undefined) PopsPanelStorageApi.delete(key, assertActive);
      else PopsPanelStorageApi.set(key, next, assertActive);
      if (JSON.stringify(readPanel()[key]) !== JSON.stringify(next)) throw new Error("设置写入后读回不一致");
      return true;
    }, "wait");
    return result === true;
  } catch (error) {
    log.error("设置写入失败", error);
    Qmsg.error("设置保存失败，请重新打开面板核对");
    return false;
  } finally {
    if (pending.get(key) === ticket) {
      pending.delete(key);
      // 最后一次赋值结束后才允许控件回读，包括冲突、失败和无需写入的情况。
      PopsPanelStorageApi.onRefresh?.();
    }
  }
}
