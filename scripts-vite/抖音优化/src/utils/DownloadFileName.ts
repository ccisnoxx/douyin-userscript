import { Panel } from "@components/setting/panel";

/**
 * 转换下载的文件名（支持同一占位符在模板中多次出现）
 */
export const transformDownloadFileName = (
  data:
    // 视频、图片
    | {
        uid?: string;
        nickname?: string;
        awemeId?: string;
        desc?: string;
        originDesc?: string;
        downloadTime?: string;
        quality?: string;
        "quality-t"?: string | number;
      }
    // 背景音乐
    | {
        album?: string;
        author?: string;
        title?: string;
        duration?: number;
        downloadTime?: string;
      },
  fileNameTemplate: string = Panel.getValue<string>("dy-video-parseVideo-downloadFileName")
): string => {
  // 只解析模板一次，字段中的 $&、$$ 或其他占位符按字面保留。
  fileNameTemplate = fileNameTemplate.replace(/\{([\w-]+)\}/g, (token, key: string) => {
    if (!Object.hasOwn(data, key)) return token;
    const value = Reflect.get(data, key);
    return value == null ? token : String(value);
  });
  // 转换不符合windows文件名的字符
  fileNameTemplate = fileNameTemplate.replaceAll(
    /[:?"*<>|~/\\\u{1}-\u{1f}\u{7f}\u{80}-\u{9f}\p{Cf}\p{Cn}]|^[.\u{0}\p{Zl}\p{Zp}\p{Zs}]|[.\u{0}\p{Zl}\p{Zp}\p{Zs}]$|^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?=\.|$)/giu,
    "_"
  );
  return fileNameTemplate;
};
