import utils from "@whitesev/utils";
import type { UtilsDictionary } from "../types/compat";
import {
  GM_addValueChangeListener,
  GM_deleteValue,
  GM_getValue,
  GM_removeValueChangeListener,
  GM_setValue,
} from "ViteGM";

/**
 * 监听的值
 */
type ListenerData = {
  id: number;
  key: string;
  callback: (key: string, newValue: any, oldValue: any) => IPromise<void>;
};

const sameValue = (a: unknown, b: unknown) =>
  Object.is(a, b) || (typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b));

class StorageUtils {
  /** 存储的键名 */
  storageKey: string;
  /** 监听的数据 */
  private listenerData: UtilsDictionary<string, ListenerData[]>;
  /** 缓存数据 */
  private cacheData: any;
  /** 取消监听的回调 */
  private listenerId?: ReturnType<typeof GM_addValueChangeListener>;
  /** 在缓存更新之后刷新当前面板，避免依赖多个 GM 监听器的派发顺序。 */
  onRefresh?: () => void;
  /**
   * 存储的键名，可以是多层的，如：a.b.c
   *
   * 那就是
   * {
   *  "a": {
   *     "b": {
   *       "c": {
   *         ...你的数据
   *       }
   *     }
   *   }
   * }
   * @param key
   */
  constructor(key: string) {
    if (typeof key === "string") {
      const trimKey = key.trim();
      if (trimKey == "") {
        throw new Error("key can not be empty string");
      }
      this.storageKey = trimKey;
    } else {
      throw new TypeError("key must be a string");
    }
    this.listenerData = new utils.Dictionary();

    this.getLocalValue = this.getLocalValue.bind(this);
    this.destory = this.destory.bind(this);

    this.set = this.set.bind(this);
    this.get = this.get.bind(this);
    this.getAll = this.getAll.bind(this);
    this.delete = this.delete.bind(this);
    this.has = this.has.bind(this);
    this.keys = this.keys.bind(this);
    this.values = this.values.bind(this);
    this.clear = this.clear.bind(this);
    this.addValueChangeListener = this.addValueChangeListener.bind(this);
    this.removeValueChangeListener = this.removeValueChangeListener.bind(this);
    this.emitValueChangeListener = this.emitValueChangeListener.bind(this);
  }
  [Symbol.dispose]() {
    this.destory();
  }
  async [Symbol.asyncDispose]() {
    this.destory();
  }
  /**
   * 销毁
   */
  private destory() {
    this.cacheData = undefined;
    if (this.listenerId != null) GM_removeValueChangeListener(this.listenerId);
    this.listenerId = undefined;
  }

  private readStorage() {
    return GM_getValue<Record<string, any>>(this.storageKey) ?? {};
  }

  private getLocalValue() {
    if (!this.cacheData) {
      this.cacheData = this.readStorage();
      this.listenerId = GM_addValueChangeListener(this.storageKey, () => this.refresh());
    }
    return this.cacheData;
  }

  // GM 通知可能迟到或重复。先发布最新快照，监听回调可以同步读取或修改其他键。
  private refresh() {
    const previous = this.cacheData;
    if (!previous) return;
    const current = this.readStorage();
    this.cacheData = current;
    this.onRefresh?.();
    for (const key of this.listenerData.keys()) {
      const before = previous[key];
      const after = current[key];
      if (!sameValue(before, after) && sameValue(this.cacheData?.[key], after))
        void this.emitValueChangeListener(key, after, before);
    }
  }

  private setLocalValue(value: Record<string, any>, assertActive?: () => void) {
    assertActive?.();
    GM_setValue(this.storageKey, value);
    // 某些管理器延后派发本地通知。
    this.refresh();
  }

  set(key: string, value: any, assertActive?: () => void) {
    this.setLocalValue({ ...this.readStorage(), [key]: value }, assertActive);
  }
  /**
   * 获取值
   * @param key 键
   * @param defaultValue 默认值
   */
  get<T>(key: string, defaultValue?: T): T {
    const localValue = this.getLocalValue();
    return Reflect.get(localValue, key) ?? defaultValue;
  }
  /**
   * 获取所有值
   */
  getAll<T = any>(): T {
    const localValue = this.getLocalValue();
    return localValue;
  }
  /**
   * 删除值
   * @param key 键
   */
  delete(key: string, assertActive?: () => void) {
    const next = { ...this.readStorage() };
    delete next[key];
    this.setLocalValue(next, assertActive);
  }
  /**
   * 判断是否存在该值
   */
  has(key: string) {
    const localValue = this.getLocalValue();
    return Reflect.has(localValue, key);
  }
  /**
   * 获取所有键
   */
  keys() {
    const localValue = this.getLocalValue();
    return Reflect.ownKeys(localValue);
  }
  /**
   * 获取所有值
   */
  values() {
    const localValue = this.getLocalValue();
    return Reflect.ownKeys(localValue).map((key) => Reflect.get(localValue, key));
  }
  /**
   * 清空所有值
   */
  clear() {
    GM_deleteValue(this.storageKey);
    this.refresh();
  }
  /**
   * 监听值改变
   * + .set
   * + .delete
   * @param key 监听的键
   * @param callback 值改变的回调函数
   */
  addValueChangeListener(key: string, callback: <T>(key: string, newValue: T, oldValue: T) => void) {
    this.getLocalValue();
    const listenerId = Math.random();
    const listenerData = this.listenerData.get(key) || [];
    listenerData.push({
      id: listenerId,
      key,
      callback,
    });
    this.listenerData.set(key, listenerData);
    return listenerId;
  }
  /**
   * 移除监听
   * @param listenerId 监听的id或键名
   */
  removeValueChangeListener(listenerId: number | string) {
    let flag = false;
    for (const [key, listenerData] of this.listenerData.entries()) {
      for (let index = 0; index < listenerData.length; index++) {
        const value = listenerData[index];
        if (
          (typeof listenerId === "string" && value.key === listenerId) ||
          (typeof listenerId === "number" && value.id === listenerId)
        ) {
          listenerData.splice(index, 1);
          index--;
          flag = true;
        }
      }
      if (listenerData.length) this.listenerData.set(key, listenerData);
      else this.listenerData.delete(key);
    }
    return flag;
  }
  /**
   * 主动触发监听器
   * @param key 键
   * @param newValue 新值
   * @param oldValue 旧值
   */
  async emitValueChangeListener(key: string, newValue: any, oldValue: any) {
    // 同一轮同步派发，避免上一轮在 await 之后把旧值投递给后面的监听器。
    const listeners = this.listenerData.get(key) ?? [];
    const current = this.cacheData?.[key];
    await Promise.all(
      [...listeners].map(async (listener) => {
        if (sameValue(this.cacheData?.[key], current) && listeners.includes(listener))
          await listener.callback(key, newValue, oldValue);
      })
    );
  }
}

export { StorageUtils, type ListenerData };
