/** PopsPanel的存储键 */
const KEY = "GM_Panel";
// 新安装时这些键还不存在，GM_listValues 无法列出。由各存储入口登记。
export const extraConfigKeys = new Set<string>();
export function registerConfigKey(key: string) {
  extraConfigKeys.add(key);
  return key;
}

const controls = new WeakMap<Element, { key: string; refresh: () => void }>();
export function bindConfigControl(element: Element, key: string, refresh: () => void) {
  element.setAttribute("data-config-control", "");
  controls.set(element, { key, refresh });
}
export function refreshConfigControls(root: ParentNode, key: string) {
  for (const element of root.querySelectorAll("[data-config-control]")) {
    const control = controls.get(element);
    if (control?.key === key) control.refresh();
  }
}

/**
 * 初始化配置时调用，该值是一个函数，如果该函数返回false则阻止默认行为（初始化默认值）
 * @example
 * Reflect.set(result.attributes!, ATTRIBUTE_INIT, ()=>{
 *     console.log("初始化操作");
 * })
 */
const ATTRIBUTE_INIT = "data-init";
/**
 * 键
 * @example
 * Reflect.set(result.attributes!, ATTRIBUTE_KEY, key)
 */
const ATTRIBUTE_KEY = "data-key";
/**
 * 默认值
 * @example
 * Reflect.set(result.attributes!, ATTRIBUTE_DEFAULT_VALUE, defaultValue)
 */
const ATTRIBUTE_DEFAULT_VALUE = "data-default-value";
/**
 * 配置多项默认值时调用
 * @example
 * Reflect.set(result.attributes!, ATTRIBUTE_INIT_MORE_VALUE, {
 *   "xx-key": "xx-default-value",
 *   "xxxx-key": "xxxx-default-value",
 * })
 */
const ATTRIBUTE_INIT_MORE_VALUE = "data-init-more-value";
/**
 * panel面板的搜索插件的配置项
 * @example
 * Reflect.set(result.attributes!, ATTRIBUTE_PLUGIN_SEARCH_CONFIG, {
 *   text: "左侧文字",
 *   desc: "左侧描述文字",
 * })
 * @example
 * Reflect.set(result.attributes!, ATTRIBUTE_PLUGIN_SEARCH_CONFIG, ()=>{
 *   text: "左侧文字",
 *   desc: "左侧描述文字",
 * })
 */
const ATTRIBUTE_PLUGIN_SEARCH_CONFIG = "data-plugin-search-config";
/**
 * 存储值的api
 *
 * 在props属性上
 * @example
 * Reflect.set(result.props!, PROPS_STORAGE_API, {
 *   get(key, defaultValue){
 *     ...
 *     return value;
 *   },
 *   set(key, value){
 *     ...
 *   },
 * })
 */
const PROPS_STORAGE_API = "data-storage-api";

export {
  ATTRIBUTE_DEFAULT_VALUE,
  ATTRIBUTE_INIT,
  ATTRIBUTE_INIT_MORE_VALUE,
  ATTRIBUTE_KEY,
  ATTRIBUTE_PLUGIN_SEARCH_CONFIG,
  KEY,
  PROPS_STORAGE_API,
};
