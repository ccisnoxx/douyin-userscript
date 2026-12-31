import { unsafeWindow } from "ViteGM";
import { log } from "@/env";
import { PatchScope } from "@/utils/PatchScope";
import { USER_POST_PATH } from "./FilterResponseAdapters";

const maxBodyBytes = 8 * 1024 * 1024;
const searchPath = "/aweme/v1/web/general/search/stream/";
type FrameHandler = (text: string) => Promise<string | undefined>;

// 抖音在 Fetch 正文内又封装了一层十六进制长度 + CRLF + UTF-8 JSON + CRLF。
// 只缓冲当前帧。未识别的头、终止块、过大或不完整的帧从当前位置开始原样透传。
async function* searchFrames(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  handle: FrameHandler,
  signal: AbortSignal
) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const encoder = new TextEncoder();
  const header = new Uint8Array(10);
  let used = 0;
  let frame: Uint8Array | undefined;
  let pass = false;
  while (!signal.aborted) {
    const { value: chunk, done } = await reader.read();
    if (done) break;
    let pos = 0;
    while (pos < chunk.length && !signal.aborted) {
      if (pass) {
        yield chunk.subarray(pos);
        break;
      }
      if (!frame) {
        const byte = chunk[pos++];
        header[used++] = byte;
        if (byte !== 10 && used < header.length) continue;
        const line = header.slice(0, used);
        const hex = String.fromCharCode(...line);
        const length = /^[0-9a-f]{1,8}\r\n$/i.test(hex) ? Number.parseInt(hex, 16) : 0;
        // 长度来自网络，不能按畸形头直接预分配任意大小的数组。
        if (!length || length > maxBodyBytes) {
          pass = true;
          used = 0;
          yield line;
          continue;
        }
        frame = new Uint8Array(used + length + 2);
        frame.set(line);
      }
      const n = Math.min(frame.length - used, chunk.length - pos);
      frame.set(chunk.subarray(pos, pos + n), used);
      pos += n;
      used += n;
      if (used !== frame.length) continue;
      const raw = frame;
      frame = undefined;
      used = 0;
      if (raw.at(-2) !== 13 || raw.at(-1) !== 10) {
        pass = true;
        yield raw;
        continue;
      }
      let replacement: Uint8Array | undefined;
      try {
        const text = decoder.decode(raw.subarray(raw.indexOf(10) + 1, -2));
        const changed = await handle(text);
        if (changed !== undefined) {
          const body = encoder.encode(changed);
          const prefix = encoder.encode(body.byteLength.toString(16) + "\r\n");
          replacement = new Uint8Array(prefix.length + body.length + 2);
          replacement.set(prefix);
          replacement.set(body, prefix.length);
          replacement.set([13, 10], replacement.length - 2);
        }
      } catch (error) {
        if (!signal.aborted) log.warn("搜索流单帧处理失败，保留原始帧", error);
      }
      yield replacement ?? raw;
    }
  }
  if (used && !signal.aborted) yield (frame ?? header).slice(0, used);
}

// 主页会从正文重建 Response，实例上的 text/json 钩子不会一起复制。
// 一个作品列表是单个 JSON。超限立即透传，尚未读完的部分仍由下游按需拉取。
async function* postBody(reader: ReadableStreamDefaultReader<Uint8Array>, handle: FrameHandler, signal: AbortSignal) {
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (!signal.aborted) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > maxBodyBytes) {
      yield* chunks;
      chunks.length = 0;
      yield value;
      while (!signal.aborted) {
        const part = await reader.read();
        if (part.done) return;
        yield part.value;
      }
      return;
    }
    chunks.push(value);
  }
  if (!length || signal.aborted) return;
  const raw = new Uint8Array(length);
  let offset = 0;
  for (const part of chunks) {
    raw.set(part, offset);
    offset += part.length;
  }
  let changed: string | undefined;
  try {
    changed = await handle(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch (error) {
    if (!signal.aborted) log.warn("主页作品处理失败，保留原始正文", error);
  }
  yield changed === undefined ? raw : new TextEncoder().encode(changed);
}

function interceptStream(
  response: Response,
  read: typeof searchFrames,
  handle: FrameHandler,
  lifetime: AbortController,
  requestSignal?: AbortSignal | null
) {
  const reader = response.body!.getReader();
  const frames = read(reader, handle, lifetime.signal);
  // fetch 的请求中止是读取错误，reader.cancel 则应正常结束。中止时连同已排队的帧一起丢弃。
  let detach: (() => void) | undefined;
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        if (!requestSignal) return;
        const abort = () => {
          controller.error(requestSignal.reason);
          lifetime.abort(requestSignal.reason);
          void reader.cancel(requestSignal.reason).catch((error) => {
            if (error !== requestSignal.reason && error?.name !== "AbortError") log.warn("关闭响应流失败", error);
          });
        };
        if (requestSignal.aborted) return abort();
        requestSignal.addEventListener("abort", abort, { once: true });
        detach = () => requestSignal.removeEventListener("abort", abort);
      },
      async pull(controller) {
        try {
          const part = await frames.next();
          if (lifetime.signal.aborted) return;
          if (part.done) {
            detach?.();
            controller.close();
          } else controller.enqueue(part.value);
        } catch (error) {
          detach?.();
          controller.error(error);
        }
      },
      cancel(reason) {
        detach?.();
        lifetime.abort(reason);
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 0 }
  );
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  const result = new Response(body, { status: response.status, statusText: response.statusText, headers });
  for (const key of ["url", "type", "redirected"] as const) {
    Object.defineProperty(result, key, { value: response[key], configurable: true });
  }
  return result;
}

// ajaxHooker 只在调用 text/json 等读取方法时触发，直接消费或重建 body 的路由由同一个 host 接管。
export function hookFetchBody(
  onResponse: (scope: "xhr-userHome" | "xhr-search", url: string, signal: AbortSignal) => FrameHandler
) {
  const scope = new PatchScope({
    owner: "douyin-fetch-body",
    onError: (error) => log.error("Fetch 正文注册失败", error),
  });
  scope.patchMethod(
    unsafeWindow,
    "fetch",
    (original) =>
      function (this: Window, input, init) {
        const pending = original.call(this, input, init);
        const url =
          typeof input === "string"
            ? input
            : input && typeof input === "object"
              ? "url" in input
                ? input.url
                : input.href
              : undefined;
        if (scope.isRestored || typeof url !== "string" || (!url.includes(searchPath) && !url.includes(USER_POST_PATH)))
          return pending;
        // 在调用轮次内读取，显式 null 解除 Request 自身的取消信号。
        const requestSignal =
          init?.signal !== undefined
            ? init.signal
            : typeof input === "object" && "signal" in input
              ? input.signal
              : undefined;
        return pending.then((response) => {
          if (scope.isRestored || !response.ok || !response.body || response.bodyUsed || response.body.locked)
            return response;
          const target = new URL(response.url || url, unsafeWindow.location.href);
          if (
            (target.pathname !== searchPath && target.pathname !== USER_POST_PATH) ||
            target.protocol !== "https:" ||
            !/^(www|www-hj)\.douyin\.com$/.test(target.hostname)
          )
            return response;
          const post = target.pathname === USER_POST_PATH;
          if (post && !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? ""))
            return response;
          const lifetime = new AbortController();
          return interceptStream(
            response,
            post ? postBody : searchFrames,
            onResponse(post ? "xhr-userHome" : "xhr-search", target.origin + target.pathname, lifetime.signal),
            lifetime,
            requestSignal
          );
        });
      }
  );
  return () => scope.restore();
}
