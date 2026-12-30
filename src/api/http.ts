// HTTP 小工具：JSON 响应、错误码对应的状态码、受限大小的请求体。
import type { ErrorCode } from '../engine/index.ts';

const MAX_BODY = 16 * 1024;

export const HTTP_STATUS: Record<ErrorCode, number> = {
  BAD_TOKEN: 401, BAD_INVITE: 403, NOT_FOUND: 404, ROOM_CLOSED: 410, RATE_LIMITED: 429, JOIN_LOCKED: 429,
  BAD_REQUEST: 400, BAD_CARDS: 400, TOO_LONG: 400, COOLDOWN: 429,
  NOT_YOUR_TURN: 409, WRONG_PHASE: 409, MUST_CALL: 409, CANNOT_CALL: 409, DEAD: 409, PAUSED: 409,
  ROOM_FULL: 409, NAME_TAKEN: 409, JOIN_CLOSED: 409,
  NUMBER_TAKEN: 409, NOT_REGISTERED: 401, TABLE_BUSY: 409,
};

export function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(body), { ...init, headers });
}

export function text(body: string, type = 'text/plain', init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('content-type', `${type}; charset=utf-8`);
  return new Response(body, { ...init, headers });
}

/** 成功 200；失败按错误码给状态码 */
export function reply(result: { ok: true } | { ok: false; code: ErrorCode }): Response {
  return json(result, { status: result.ok ? 200 : HTTP_STATUS[result.code] });
}

export class BodyError extends Error {}

async function readBody(request: Request): Promise<ArrayBuffer> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY) throw new BodyError('请求体太大（上限 16 KB）');
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_BODY) throw new BodyError('请求体太大（上限 16 KB）');
  return raw;
}

/** 纯文字正文。Windows 上保存的文件可能是 UTF-16，按开头的标记识别。 */
export async function readText(request: Request): Promise<string> {
  const raw = new Uint8Array(await readBody(request));
  const utf16 = raw[0] === 0xff && raw[1] === 0xfe;
  try {
    return new TextDecoder(utf16 ? 'utf-16le' : 'utf-8', { fatal: true }).decode(raw);
  } catch {
    throw new BodyError('文字编码不对，中文会变成乱码。请把内容存成 UTF-8 文件，再用 --data-binary @文件名 发送');
  }
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const raw = await readBody(request);
  if (raw.byteLength === 0) return {};
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(raw));
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // 落到下面统一报错
  }
  throw new BodyError('请求体应是 JSON 对象');
}

/** 查询参数里的整数；没有则返回 null */
export function intParam(url: URL, name: string): number | null {
  const raw = url.searchParams.get(name);
  return raw !== null && /^\d{1,9}$/.test(raw) ? Number(raw) : null;
}
