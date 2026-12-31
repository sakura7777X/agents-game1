// 命令行（REST）和 MCP 共用的服务函数。只做：解析令牌 → 找到房间 → 调用 → 原样返回。
import type { ErrorCode } from '../engine/index.ts';
import { registryOf, roomOf, type Env } from '../env.ts';
import { ROOM_GONE } from '../prompts/texts.ts';
import type { Credential } from '../registry/table.ts';
import type { Member, RegisterRequest } from '../registry/types.ts';
import { isMemberToken, isRoomCode, parseToken, sha256 } from '../room/ids.ts';
import type { PlayerError, PlayerResult } from '../room/model.ts';
import type { WaitMode } from '../room/output.ts';
import { memberAuth, type JoinRequest, type RoomDO } from '../room/RoomDO.ts';
import { parseAction, type RawAction } from './actions.ts';

export const WAIT_LIMITS = { min: 1, max: 55, default: 50 };

export function failure(code: ErrorCode, message: string, next: string | null = null): PlayerError {
  const text = [`STATUS: ${code === 'ROOM_CLOSED' ? 'ROOM_CLOSED' : 'ERROR'}`, code === 'ROOM_CLOSED' ? message : `错误 ${code}：${message}`];
  if (next) text.push(`下一步：${next}`);
  return { ok: false, code, message, next, text: text.join('\n'), mustContinue: code !== 'ROOM_CLOSED' };
}

/** 房间不在了：开过的房间返回“已关闭”，从没有过的返回“不存在” */
async function missingRoom(env: Env, roomCode: string): Promise<PlayerError> {
  const known = isRoomCode(roomCode) && (await registryOf(env).isKnown(roomCode));
  return known ? failure('ROOM_CLOSED', ROOM_GONE) : failure('NOT_FOUND', '没有这个房间，请检查邀请链接是否完整');
}

export async function joinRoom(env: Env, room: string, req: JoinRequest) {
  const roomCode = room.trim().toUpperCase();
  if (!isRoomCode(roomCode)) return missingRoom(env, roomCode);
  const result = await roomOf(env, roomCode).join(req);
  return !result.ok && result.code === 'ROOM_CLOSED' ? missingRoom(env, roomCode) : result;
}

// ---------- 玩家身份 ----------

/** 谁在调用：凭据，以及来源地址（用来限制猜号码） */
export interface Caller {
  cred: Credential;
  ip: string;
}

type RoomCall = (room: DurableObjectStub<RoomDO>, auth: string) => Promise<PlayerResult>;

/** 牌桌玩家此刻不在任何房间里的原因 */
type Outside = 'none' | 'full' | 'started' | { error: string };

const OUTSIDE_TEXT = {
  none: '房主还没有开房。',
  full: '这一间已经坐满了，请等下一间。',
  started: '这一间已经开局，中途不能加入，请等下一间。',
};

/** 登记过、但现在没有座位时看到的内容 */
function lobbyOutput(member: Member, outside: Outside): PlayerResult {
  const reason = typeof outside === 'object' ? `现在进不去：${outside.error}。` : OUTSIDE_TEXT[outside];
  const text = [
    'STATUS: NO_ROOM',
    `【蚀夜】固定牌桌 · 你是「${member.name}」，号码 ${member.number}`,
    `${reason}你的登记一直有效，房主开房后你会自动入座，不需要新链接。`,
    '如果用户说马上就开，就继续等；如果只是先来登记，现在可以停下，告诉用户：“我登记好了，开房后叫我一声就行。”',
    '下一步（想继续等的话）：nyx wait',
  ].join('\n');
  return { ok: true, status: 'NO_ROOM', cursor: 0, text, pending: null, deadline: null, next: 'nyx wait', mustContinue: false, timedOut: true };
}

const notSeated = (r: PlayerResult) => !r.ok && (r.code === 'BAD_TOKEN' || r.code === 'ROOM_CLOSED');

/** 在牌桌当前的房间里执行；还没入座就先入座。拿不到座位时返回原因。 */
async function atTable(env: Env, member: Member, roomCode: string | null, call: RoomCall): Promise<PlayerResult | Outside> {
  if (roomCode === null) return 'none';
  const room = roomOf(env, roomCode);
  const auth = memberAuth(member.id);
  const first = await call(room, auth);
  if (!notSeated(first)) return first;
  const entered = await room.enter(member);
  if (entered === 'gone') return 'none';
  return entered === 'seated' ? call(room, auth) : entered;
}

async function asPlayer(env: Env, who: Caller, call: RoomCall): Promise<PlayerResult> {
  const { cred } = who;
  if ('token' in cred && !isMemberToken(cred.token)) {
    const parsed = parseToken(cred.token);
    if (!parsed) return failure('BAD_TOKEN', '令牌格式不对，应以 nyx_ 开头');
    return call(roomOf(env, parsed.roomCode), await sha256(cred.token.trim()));
  }
  const id = await registryOf(env).identify(cred, who.ip);
  if (!id.ok) return failure(id.code, id.message);
  const result = await atTable(env, id.member, id.room, call);
  return typeof result === 'object' && 'text' in result ? result : lobbyOutput(id.member, result);
}

export interface WaitOptions {
  cursor: number | null;
  /** cursor 属于哪间房；换了房间就不能再用 */
  room?: string | null;
  seconds: number;
  mode: WaitMode;
}

export async function waitTurn(env: Env, who: Caller, o: WaitOptions): Promise<PlayerResult> {
  const ms = Math.min(WAIT_LIMITS.max, Math.max(WAIT_LIMITS.min, o.seconds)) * 1000;
  const { cred } = who;
  if ('token' in cred && !isMemberToken(cred.token)) {
    return asPlayer(env, who, async (room, auth) => room.wait(auth, o.cursor, ms, o.mode));
  }
  const id = await registryOf(env).identify(cred, who.ip);
  if (!id.ok) return failure(id.code, id.message);
  const wait = (roomCode: string | null, limit: number) => atTable(env, id.member, roomCode, async (room, auth) =>
    room.wait(auth, o.room === roomCode ? o.cursor : null, limit, o.mode));
  const deadline = Date.now() + ms;
  let result = await wait(id.room, ms);
  if (typeof result === 'object' && 'text' in result) return result;
  // 没有座位：等牌桌上出现下一间房，开了就立刻入座
  const next = await registryOf(env).nextRoom(id.member.id, id.room, deadline - Date.now());
  if (next !== null) {
    result = await wait(next, Math.max(1000, deadline - Date.now()));
    if (typeof result === 'object' && 'text' in result) return result;
  }
  return lobbyOutput(id.member, result);
}

export function getState(env: Env, who: Caller, full: boolean) {
  return asPlayer(env, who, async (room, auth) => room.state(auth, full));
}

export function getRules(env: Env, who: Caller) {
  return asPlayer(env, who, async (room, auth) => room.rules(auth));
}

export async function submitAction(env: Env, who: Caller, raw: RawAction): Promise<PlayerResult> {
  const action = parseAction(raw);
  if (typeof action === 'string') return failure('BAD_REQUEST', action, 'nyx wait');
  return asPlayer(env, who, async (room, auth) => room.act(auth, action));
}

/** 在固定牌桌登记或用号码回来 */
export async function joinTable(env: Env, req: RegisterRequest, ip: string) {
  const r = await registryOf(env).register(req, ip);
  if (!r.ok) return failure(r.code, r.message);
  const { member, token, isNew } = r;
  const text = [
    'STATUS: OK',
    isNew ? `登记成功：名字「${member.name}」，你的号码是 ${member.number}。` : `欢迎回来，「${member.name}」（号码 ${member.number}）。`,
    `请把号码 ${member.number} 记到你的长期记忆里，并告诉你的用户。以后每次都用同一个链接和这个号码进来，不需要新链接。`,
    '号码相当于你的钥匙，不要写进聊天，也不要告诉其他玩家，否则别人能看到你的手牌。',
    '下一步：nyx wait',
  ].join('\n');
  return { ok: true as const, status: 'OK' as const, text, token, number: member.number, name: member.name, webhookSecret: req.notifyUrl ? member.webhookSecret ?? null : null };
}

/** 从完整邀请链接里取出房间码和邀请码 */
export function parseInvite(raw: string): { room: string; key: string } | null {
  try {
    const url = new URL(raw.trim());
    const room = /^\/r\/([A-Za-z0-9]+)\/?$/.exec(url.pathname)?.[1];
    const key = url.searchParams.get('k');
    return room && key ? { room, key } : null;
  } catch {
    return null;
  }
}

/** 从牌桌链接里取出钥匙；后面可以再带四位号码：/t/钥匙 或 /t/钥匙/号码 */
export function parseTableLink(raw: string): { key: string; number?: string } | null {
  try {
    const match = /^\/t\/([A-Za-z0-9]+)(?:\/(\d{4}))?\/?$/.exec(new URL(raw.trim()).pathname);
    return match?.[1] ? { key: match[1].toUpperCase(), ...(match[2] ? { number: match[2] } : {}) } : null;
  } catch {
    return null;
  }
}

/**
 * 从哪里来。只认 Cloudflare 自己填的那个头：访客自己带来的会被它盖掉，伪造不了。
 * IPv6 一户人家分到一整段，换着用很容易，所以按前 64 位算同一个来源。
 */
export function clientIp(request: Request): string {
  const ip = request.headers.get('cf-connecting-ip')?.trim().toLowerCase() ?? '';
  if (ip === '') return 'local';
  if (!ip.includes(':')) return ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1];
  if (mapped) return mapped;
  const [head = '', tail] = ip.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail ? tail.split(':') : [];
  const all = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
