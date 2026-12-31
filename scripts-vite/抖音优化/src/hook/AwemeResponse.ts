import { isThenable } from "@/utils/isThenable";
import type { UtilsAjaxHookRequestOptions } from "@components/types/compat";

type Handler = NonNullable<UtilsAjaxHookRequestOptions["response"]>;
type Response = Parameters<Handler>[0];

// ajaxHooker 的克隆共享一个响应对象。已存在的字段会直接返回，尚未完成的原生读取也可能
// 迟到覆盖同名字段。首读在独立视图中求值，等待期间不暴露原文，后续读取只投递最终结果。
type FetchRead = { view: Response; upstream: boolean; nativeText?: string; pending?: PromiseLike<unknown> };
const fetchReads = new WeakMap<Response, FetchRead>();

function readFetch(response: Response, upstream: boolean, run: (view: Response) => unknown) {
  const text = "text" in response;
  const json = "json" in response;
  let read = fetchReads.get(response);
  if (!read) {
    const view = { ...response };
    read = { view, upstream };
    fetchReads.set(response, read);
    const result = run(view);
    if (isThenable(result)) read.pending = result;
  }
  if (text) read.nativeText = response.text;
  if (!read.pending) return publishFetch(response, text, json);
  if (text) Reflect.deleteProperty(response, "text");
  if (json) Reflect.deleteProperty(response, "json");
  // ajaxHooker 等待读取时持有目标对象。外部上游可能永不结束，不能由其单独保活已撤销的正文。
  return read.pending.then(resumeFetch.bind(null, new WeakRef(response), text, json));
}

function resumeFetch(target: WeakRef<Response>, text: boolean, json: boolean) {
  const response = target.deref();
  if (response) publishFetch(response, text, json);
}

function publishFetch(response: Response, text: boolean, json: boolean) {
  const read = fetchReads.get(response)!;
  // 首次发布后不再进入等待分支，否则迟到的克隆会删除已发布、尚未交付的字段。
  read.pending = undefined;
  const { view, upstream, nativeText } = read;
  // 页面拿到 JSON 后可能修改对象。只为有上游写入机会或确实压缩过的列表固定文本，
  // 其余克隆沿用原生 text() 的内容，保留空白和数字格式。
  if (upstream && typeof view.text !== "string") view.text = JSON.stringify(view.json);
  if (text) response.text = view.text ?? nativeText!;
  if (json) response.json = Object.hasOwn(view, "json") ? view.json : JSON.parse(view.text);
}

type ResponseStages = {
  replace?: Handler;
  filter?: (response: Response, upstream?: Handler) => void | Promise<void>;
};

// ajaxHooker 并行启动请求钩子。无论安装顺序和初始化耗时，过滤器都要在等待替换前登记响应。
const stages = new WeakMap<UtilsAjaxHookRequestOptions, ResponseStages>();
export function awemeResponseStages(request: UtilsAjaxHookRequestOptions) {
  const existing = stages.get(request);
  if (existing) return existing;
  const chain: ResponseStages = {};
  const previous = request.response;
  const replace = async (response: Response) => {
    try {
      await chain.replace!(response);
    } finally {
      await previous?.(response);
    }
  };
  request.response = (response) => {
    const upstream = chain.replace ? replace : previous;
    const run = (view: Response) => (chain.filter ? chain.filter(view, upstream) : upstream?.(view));
    return request.type === "fetch" && ("text" in response || "json" in response)
      ? readFetch(response, !!upstream, run)
      : run(response);
  };
  stages.set(request, chain);
  return chain;
}

// Fetch 仅暴露实际读取的字段。XHR 的两种文本读法彼此独立，JSON 模式只提供 response。
export function awemeBody(response: Response) {
  if (typeof response.text === "string") {
    const write = (text: string) => {
      response.text = text;
    };
    return { value: response.text, write, replace: (_data: object, text: string) => write(text) };
  }
  if (Object.hasOwn(response, "json")) {
    return {
      value: response.json,
      write: (text: string) => {
        response.text = text;
      },
      replace: (data: object) => {
        response.json = data;
      },
    };
  }
  if (typeof response.responseText === "string" || typeof response.response === "string") {
    const write = (text: string) => {
      if (typeof response.responseText === "string") response.responseText = text;
      if (typeof response.response === "string") response.response = text;
    };
    return {
      value: typeof response.responseText === "string" ? response.responseText : (response.response as string),
      write,
      replace: (_data: object, text: string) => write(text),
    };
  }
  // utils 的类型未列出 responseType=json，实际浏览器直接在 response 上提供对象。
  if (Object.prototype.toString.call(response.response) === "[object Object]") {
    return { value: response.response, replace: (data: object) => Reflect.set(response, "response", data) };
  }
}
