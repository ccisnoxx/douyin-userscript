import { GM_getTab, GM_getTabs, GM_info, GM_saveTab } from "ViteGM";
import { SCRIPT_NAME, log, utils } from "../env.base";

type Write = (assertActive: () => void) => boolean;
type Mode = "try" | "wait";
type TabData = Record<string, unknown> & { configWriter?: { id: string; expires: number } };

// 标签导航或管理器中断时可能丢失回调。超时后即使回调迟到，也不能再执行写入。
function readTabs<T>(read: (receive: (value: T) => void) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("油猴标签数据读取超时")), 3000);
    try {
      read((value) => {
        clearTimeout(timeout);
        resolve(value);
      });
    } catch (error) {
      clearTimeout(timeout);
      reject(error);
    }
  });
}

const claimLifetime = 12000;
const currentTab = () => readTabs<TabData>((receive) => GM_getTab(receive));

// 每个顶层标签只发布自己的意向，不争写同一个 GM 键。只有管理器快照中唯一的写入者可以提交。
// 标签关闭由油猴清理；导航中断的标记会过期，迟到的申请不能使用已过期的快照。
async function tryTabWrite(write: Write) {
  const tab = await currentTab();
  if (tab.configWriter && tab.configWriter.expires > Date.now()) return null;
  const writer = { id: utils.generateUUID(), expires: Date.now() + claimLifetime };
  try {
    GM_saveTab({ ...tab, configWriter: writer });
    const tabs = await readTabs<Record<string, TabData>>((receive) => GM_getTabs(receive));
    const now = Date.now();
    const active = Object.values(tabs)
      .map((item) => item.configWriter)
      .filter((item) => item && item.expires > now);
    if (now >= writer.expires - claimLifetime / 2 || active.length !== 1 || active[0]?.id !== writer.id) return null;
    return write(() => {
      if (Date.now() >= writer.expires) throw new Error("配置写入已超时，请核对后重试");
    });
  } finally {
    try {
      const latest = await currentTab();
      if (latest.configWriter?.id === writer.id) {
        delete latest.configWriter;
        GM_saveTab(latest);
      }
    } catch (error) {
      // 清理失败仅延长占用至过期，不能覆盖已经完成的提交结果或部分写入计数。
      log.warn("配置写入标记未能及时清理，将在到期后失效", error);
    }
  }
}

// 没有 Web Locks 的页面也不能重叠使用本标签的同一份油猴记录。
let claiming = false;
function coordinateTabs(write: Write, mode: Mode) {
  if (!GM_getTab || !GM_saveTab || !GM_getTabs) {
    if (GM_info?.scriptHandler === "Tampermonkey") throw new Error("缺少油猴标签协调接口，请核对脚本权限");
    return write(() => {});
  }
  return requestTabWrite(write, mode);
}

async function requestTabWrite(write: Write, mode: Mode) {
  // 同一标签的子框架会共享标签记录，不能作为第二个独立写入者。
  if (window.top !== window.self) return null;
  for (let attempt = 0; ; attempt++) {
    let result = null;
    if (!claiming) {
      claiming = true;
      try {
        result = await tryTabWrite(write);
      } finally {
        claiming = false;
      }
    }
    if (result !== null || mode === "try") return result;
    if (attempt >= 4) throw new Error("其他标签正在写入配置，请稍后重试");
    // 两页同时发布时都可能退让，错开重试。只重试尚未执行的普通修改。
    await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 60));
  }
}

// 保留旧版同源锁名。跨来源协调在同源锁内完成，网络和交互均在锁外。
export async function withConfigWriteLock(write: Write, mode: Mode = "try") {
  if (!navigator.locks) return coordinateTabs(write, mode);
  return navigator.locks.request(`userscript:${SCRIPT_NAME}:config-import`, { ifAvailable: mode === "try" }, (lock) =>
    lock ? coordinateTabs(write, mode) : null
  );
}
