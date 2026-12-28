// 存储与导入都使用 JSON，字段顺序不参与比较，数组仍按原顺序比较。
export const serializeRule = (rule: object) =>
  JSON.stringify(rule, (_key, value) => {
    if (value instanceof RegExp) return [value.source, value.flags];
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, value[key]])
    );
  });
