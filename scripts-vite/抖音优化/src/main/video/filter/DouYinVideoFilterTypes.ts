/**
 * Shared video filter rule contracts.
 *
 * These types are used by the filter entry, storage repository, rule engine,
 * diagnostics, and UI. Keeping them outside the entry module prevents the
 * public facade from becoming the rule contract owner.
 */
import type { DouYinVideoAwemeInfoWithNetWork, DouYinVideoConversionInfo } from "../../../../types/DouYinVideoType";

export type DouYinVideoFilterRuleOptionScope =
  | "all"
  | "xhr-tab"
  | "xhr-channel"
  | "xhr-follow"
  | "xhr-familiar"
  | "xhr-module"
  | "xhr-userHome"
  | "xhr-search"
  | "xhr-mix"
  | "xhr-related"
  | "xhr-video";

export type FilterResponseProcessResult = {
  count: number;
  filter: number;
};

export type FilterField = keyof DouYinVideoConversionInfo;

export type FilterProjection = Partial<DouYinVideoConversionInfo> & {
  readonly projectedFields: ReadonlySet<FilterField>;
};

export type FilterRuleStringMatchMode = "regexp" | "includes" | "equals";

export type FilterRuleTrustLevel = "declarative" | "sandboxed-function" | "privileged-local-function";

export type FilterRuleProvenance = {
  source?: "local" | "file" | "network" | "clipboard" | "legacy";
  sourceUrl?: string;
  contentHash?: string;
  authorizedAt?: number;
  importedAt?: number;
  trustLevel?: FilterRuleTrustLevel;
};

/** 过滤器规则-动态属性 */
export type DouYinVideoFilterRuleDynamicOption = {
  /** 属性名 */
  ruleName: FilterField | FilterField[];
  /** 是否使用自定义函数处理 */
  isFunctionHandler?: boolean;
  /** 字符串匹配模式（默认 regexp，保持历史规则兼容） */
  matchMode?: FilterRuleStringMatchMode;
  /** 自定义函数规则可选显式声明依赖字段，避免无条件触发完整投影 */
  requiredFields?: FilterField[];
  /** 属性值 */
  ruleValue: string;
  /** 备注 */
  remarks: string;
};

/** 过滤器规则 */
export type DouYinVideoFilterRule = {
  /** 是否启用 */
  enable: boolean;
  /** 唯一uuid */
  uuid: string;
  /** 规则名 */
  name: string;
  /** 配置的数据 */
  data: {
    /** 作用域（让规则在哪个下面生效） */
    scope: DouYinVideoFilterRuleOptionScope[];
    /** 是否自动发送不感兴趣的请求 */
    // autoSendDisLikeRequest: boolean;
  } & DouYinVideoFilterRuleDynamicOption;
  /** 动态添加的数据 */
  dynamicData?: DouYinVideoFilterRuleDynamicOption[];
  /** 安全信任级别（导入的函数规则强制以 sandboxed-function 进入，不具备特权 API） */
  trustLevel?: FilterRuleTrustLevel;
  /** 规则来源与授权审计信息 */
  provenance?: FilterRuleProvenance;
};

export type DouYinVideoFilterNetworkAwemeInfo = {
  /** 网络接口的原始视频信息 */
  awemeInfo: DouYinVideoAwemeInfoWithNetWork;
  /** 解析出的所需的信息 */
  transformAwemeInfo: DouYinVideoConversionInfo;
  /** 排序用的下标 */
  index: number;
};
