/**
 * Third-party dependency compatibility type facade.
 *
 * Derives types strictly from public package root exports (`@whitesev/utils`,
 * `@whitesev/pops`, `qmsg`) rather than deep `dist/types/src/...` internal paths
 * so upstream internal file reorganizations cannot break compilation.
 */
import type pops from "@whitesev/pops";
import type Utils from "@whitesev/utils";
import type Qmsg from "qmsg";

export type QmsgPosition = ReturnType<typeof Qmsg.config>["position"];

export type UtilsDictionary<K, V> = InstanceType<typeof Utils.Dictionary<K, V>>;

type GMMenuInstance = InstanceType<typeof Utils.GM_Menu>;
type GMMenuAddArg = Parameters<GMMenuInstance["add"]>[0];
export type UtilsGMMenuOption = Exclude<GMMenuAddArg, any[]>;

type HttpxInstance = InstanceType<typeof Utils.Httpx>;
export type HttpxRequestOption = NonNullable<Parameters<HttpxInstance["get"]>[1]> & {
  url: string;
};

export type ReactFiberNode = NonNullable<ReturnType<typeof Utils.getReactInstance>["reactFiber"]>;

export type UtilsAjaxHookRequestOptions = Parameters<Parameters<ReturnType<typeof Utils.ajaxHooker>["hook"]>[0]>[0];

export interface Vue2Instance {
  $attrs: any;
  $children: Vue2Instance[];
  $createElement: (...args: any[]) => any;
  $el: HTMLElement;
  $listeners: any;
  $options: any;
  $parent: Vue2Instance;
  $refs: any;
  $root: Vue2Instance;
  $scopedSlots: any;
  $slots: any;
  $store: any;
  $vnode: any;
  _data: any;
  _directInactive: boolean;
  _events: any;
  _hasHookEvent: boolean;
  _isBeingDestroyed: boolean;
  _isDestroyed: boolean;
  _isMounted: boolean;
  _isVue: boolean;
  $data: any;
  $isServer: boolean;
  $props: any;
  $route: {
    fullPath: string;
    hash: string;
    matched: any[];
    meta: any;
    name: string;
    params: any;
    path: string;
    query: any;
    [key: string]: any;
  };
  $router: {
    afterHooks: ((...args: any[]) => any)[];
    app: Vue2Instance;
    apps: Vue2Instance[];
    beforeHooks: ((...args: any[]) => any)[];
    fallback: boolean;
    history: {
      base: string;
      current: Vue2Instance["$route"];
      listeners: any[];
      router: Vue2Instance["$router"];
      go: (delta: number, triggerListeners?: boolean) => void;
      push: (to: string, data?: any) => void;
      replace: (to: string, data?: any) => void;
      [key: string]: any;
    };
    matcher: {
      addRoute: (...args: any[]) => any;
      addRoutes: (...args: any[]) => any;
      getRoutes: () => any;
      match: (...args: any[]) => any;
      [key: string]: any;
    };
    mode: string;
    options: {
      mode: string;
      routes: any[];
      scrollBehavior: (...args: any[]) => any;
      [key: string]: any;
    };
    resolveHooks: ((...args: any[]) => any)[];
    currentRoute: Vue2Instance["$route"];
    beforeEach: (
      callback:
        | ((to: Vue2Instance["$route"], from: Vue2Instance["$route"], next: (...args: any[]) => any) => void)
        | (() => void)
    ) => void;
    afterEach: (callback: ((to: Vue2Instance["$route"], from: Vue2Instance["$route"]) => void) | (() => void)) => void;
    push: (...args: any[]) => void;
    replace: (...args: any[]) => void;
    [key: string]: any;
  };
  $watch: (
    expOrFn: string | ((...args: any[]) => any),
    callback: (...args: any[]) => any,
    options?: {
      deep?: boolean;
      immediate?: boolean;
    }
  ) => () => void;
  [key: string]: any;
}

export type PopsAlertConfig = Parameters<typeof pops.alert>[0];
export type PopsConfirmConfig = Parameters<typeof pops.confirm>[0];
export type PopsPanelConfig = Parameters<typeof pops.panel>[0];
export type PopsPanelContentConfig = NonNullable<PopsPanelConfig["content"]>[number];

type PopsPanelMainViewConfig = PopsPanelContentConfig["views"][number];

export type PopsPanelContainerConfig = Extract<PopsPanelMainViewConfig, { type: "container" }>;
export type PopsPanelViewConfig = Exclude<PopsPanelMainViewConfig, { type: "container" }>;

export type PopsPanelButtonConfig = Extract<PopsPanelViewConfig, { type: "button" }>;
export type PopsPanelInputConfig = Extract<PopsPanelViewConfig, { type: "input" }>;
export type PopsPanelOwnConfig = Extract<PopsPanelViewConfig, { type: "own" }>;
export type PopsPanelSliderConfig = Extract<PopsPanelViewConfig, { type: "slider" }>;
export type PopsPanelSwitchConfig = Extract<PopsPanelViewConfig, { type: "switch" }>;
export type PopsPanelTextAreaConfig = Extract<PopsPanelViewConfig, { type: "textarea" }>;
export type PopsPanelDeepViewConfig = Extract<PopsPanelViewConfig, { type: "deepMenu" }>;

export type PopsPanelRightAsideContainerConfig = Parameters<
  NonNullable<PopsPanelSwitchConfig["afterAddToUListCallBack"]>
>[1];

export type PopsButtonStyleType = NonNullable<PopsPanelButtonConfig["buttonType"]>;
export type PopsIconType = NonNullable<PopsPanelButtonConfig["buttonIcon"]>;

export type PopsPanelInputStringType = "text" | "color" | "search" | "email" | "tel" | "url";
export type PopsPanelInputDateType = "date" | "datetime-local" | "time" | "month" | "week";

export type PopsPanelSelectDataOption<T = any> = {
  value: T;
  text: string | ((value: T, selectedInfo?: PopsPanelSelectDataOption<T>) => string);
  isHTML?: boolean;
  disable?(value: T, selectedInfo?: PopsPanelSelectDataOption<T>): boolean;
  views?:
    | (PopsPanelContainerConfig | PopsPanelViewConfig)[]
    | (() => (PopsPanelContainerConfig | PopsPanelViewConfig)[]);
  addCustomInput?: boolean;
  customInputStoreKey?: string;
  onValid?(dataOption: PopsPanelSelectDataOption<T>): {
    valid: boolean;
    message?: string;
  };
  isGroup?: boolean;
  isSingleSelect?: boolean;
  groupDataOptions?: PopsPanelSelectDataOption<T>[] | (() => PopsPanelSelectDataOption<T>[]);
};

type PopsPanelSelectConfigBase = Extract<PopsPanelViewConfig, { type: "select" }>;
export type PopsPanelSelectConfig<T = any> = Omit<
  PopsPanelSelectConfigBase,
  "getValue" | "callback" | "clickCallBack" | "data"
> & {
  getValue(): T;
  callback?(isSelectedInfo?: PopsPanelSelectDataOption<T>): void;
  clickCallBack?(event: PointerEvent | MouseEvent, isSelectedInfo: PopsPanelSelectDataOption<T>): void | boolean;
  data: PopsPanelSelectDataOption<T>[] | (() => PopsPanelSelectDataOption<T>[]);
};

export interface PopsPanelSelectMultipleDataOption<T = any> {
  value: T;
  text: string | ((value: T, allSelectedInfo: PopsPanelSelectMultipleDataOption<T>[]) => string);
  isHTML?: boolean;
  disable?(value: T, allSelectedInfo: PopsPanelSelectMultipleDataOption<T>[]): boolean;
}

type PopsPanelSelectMultipleConfigBase = Extract<PopsPanelViewConfig, { type: "select-multiple" }>;
export type PopsPanelSelectMultipleConfig<T = any> = Omit<
  PopsPanelSelectMultipleConfigBase,
  "getValue" | "callback" | "clickCallBack" | "closeIconClickCallBack" | "data"
> & {
  getValue(): T[];
  callback?(isSelectedInfo: PopsPanelSelectMultipleDataOption<T>[]): void;
  clickCallBack?(
    event: PointerEvent | MouseEvent,
    isSelectedInfo: PopsPanelSelectMultipleDataOption<T>[]
  ): void | boolean;
  closeIconClickCallBack?: (
    event: PointerEvent | MouseEvent,
    data: {
      $tag: HTMLElement;
      $closeIcon: HTMLElement;
      value: T;
      text: PopsPanelSelectMultipleDataOption<T>["text"];
    }
  ) => void | boolean;
  data: PopsPanelSelectMultipleDataOption<T>[];
};
