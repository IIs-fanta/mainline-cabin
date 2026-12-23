export class ApiError extends Error {
  status: number;
  code: string;
  extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
export const bad = (message: string, extra?: Record<string, unknown>) => new ApiError(400, 'invalid', message, extra);
export const missing = (what = '内容') => new ApiError(404, 'not_found', `${what}不存在或已被移除`);
export const conflict = (current: unknown) =>
  new ApiError(409, 'conflict', '这份内容刚刚被其他人更新过，请先对照再保存', { current });

type Body = Record<string, unknown>;

export function str(b: Body, key: string, label: string, o: { min?: number; max: number }): string {
  const raw = b[key] ?? '';
  if (typeof raw !== 'string') throw bad(`${label}格式不正确`);
  const s = raw.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (s.length < (o.min ?? 0)) throw bad(s.length ? `${label}至少需要 ${o.min} 个字` : `请填写${label}`, { field: key });
  if (s.length > o.max) throw bad(`${label}最多 ${o.max} 个字`, { field: key });
  return s;
}
export function int(b: Body, key: string, label: string, min: number, max: number): number {
  const n = b[key];
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw bad(`${label}需要是 ${min}–${max} 之间的整数`, { field: key });
  return n;
}
export function id(v: unknown, label = '编号'): number {
  const n = typeof v === 'string' && /^\d{1,12}$/.test(v) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) throw bad(`${label}不正确`);
  return n;
}
export function ids(b: Body, key: string, label: string, max = 50): number[] {
  const v = b[key] ?? [];
  if (!Array.isArray(v) || v.length > max) throw bad(`${label}格式不正确`);
  return [...new Set(v.map((x) => id(x, label)))];
}
export function oneOf<T extends string>(b: Body, key: string, label: string, options: readonly T[]): T {
  if (!options.includes(b[key] as T)) throw bad(`${label}不正确`, { field: key });
  return b[key] as T;
}
export function links(b: Body): string {
  const v = b.links ?? [];
  if (!Array.isArray(v) || v.length > 20) throw bad('相关链接最多 20 条');
  return JSON.stringify(
    v.map((x) => {
      const url = str(x ?? {}, 'url', '链接地址', { min: 1, max: 600 });
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        throw bad('链接地址不完整，请包含 https://');
      }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad('链接只支持 http 或 https');
      return { label: str(x, 'label', '链接名称', { max: 60 }) || u.hostname, url: u.href };
    }),
  );
}
