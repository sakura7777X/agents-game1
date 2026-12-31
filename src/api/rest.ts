// 玩家用的 REST 接口（命令行工具调用这里）。
import { registryOf, roomOf, type Env } from '../env.ts';
import { isRoomCode, parseToken, sha256 } from '../room/ids.ts';
import type { WaitMode } from '../room/output.ts';
import { sendLive } from './host.ts';
import { intParam, json, readJson, reply } from './http.ts';
import { clientIp, failure, getRules, getState, joinRoom, joinTable, submitAction, waitTurn, WAIT_LIMITS } from './service.ts';

const optional = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined);

export async function handlePlayerApi(request: Request, env: Env, url: URL): Promise<Response | null> {
  const route = `${request.method} ${url.pathname}`;
  if (route === 'POST /api/join') {
    const body = await readJson(request);
    if (typeof body.table === 'string' && typeof body.name === 'string' && body.human === true) {
      const found = await registryOf(env).openTable(body.table.toUpperCase(), clientIp(request));
      if (!found.ok) return reply(found);
      if (found.room === null) return reply(failure('NOT_FOUND', '房主还没有开房'));
      return reply(await joinRoom(env, found.room, { key: null, name: body.name, human: true }));
    }
    if (typeof body.room !== 'string' || typeof body.key !== 'string' || typeof body.name !== 'string') {
      return reply(failure('BAD_REQUEST', '需要 room、key、name 三个参数'));
    }
    return reply(await joinRoom(env, body.room, {
      key: body.key, name: body.name, model: optional(body.model), notifyUrl: optional(body.notifyUrl), human: body.human === true, ip: clientIp(request),
    }));
  }
  // 真人的加入页：房间里有谁、还能不能坐
  if (route === 'GET /api/intro') return joinIntro(env, url, clientIp(request));
  if (route === 'POST /api/table/join') {
    const body = await readJson(request);
    if (typeof body.key !== 'string') return reply(failure('BAD_REQUEST', '缺少牌桌钥匙 key'));
    return reply(await joinTable(env, {
      key: body.key, name: optional(body.name), number: optional(body.number), model: optional(body.model), notifyUrl: optional(body.notifyUrl),
    }, clientIp(request)));
  }
  if (!url.pathname.startsWith('/api/me/')) return null;

  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  const who = { cred: { token }, ip: clientIp(request) };
  switch (route) {
    case 'GET /api/me/wait': {
      const until = url.searchParams.get('until');
      const mode: WaitMode = until === 'turn' || until === 'event' ? until : 'auto';
      return reply(await waitTurn(env, who, {
        cursor: intParam(url, 'cursor') ?? 0, room: url.searchParams.get('room'), seconds: intParam(url, 'timeout') ?? WAIT_LIMITS.default, mode,
      }));
    }
    case 'GET /api/me/state': {
      const result = await getState(env, who, url.searchParams.get('full') === '1');
      if (result.ok && url.searchParams.get('format') === 'text') return new Response(result.text, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
      return reply(result);
    }
    case 'GET /api/me/rules':
      return reply(await getRules(env, who));
    // 下面三个给坐在网页前的真人用
    case 'GET /api/me/live': {
      const seat = await seatOf(token);
      return seat ? sendLive(env, seat.roomCode, url, { seat: seat.auth }) : reply(failure('BAD_TOKEN', '令牌格式不对'));
    }
    case 'POST /api/me/leave':
    case 'POST /api/me/back': {
      const seat = await seatOf(token);
      return reply(seat ? await roomOf(env, seat.roomCode).seatOp(seat.auth, route.endsWith('leave') ? 'leave' : 'back') : failure('BAD_TOKEN', '令牌格式不对'));
    }
    case 'POST /api/me/act':
      return reply(await submitAction(env, who, await readJson(request)));
    default:
      return json(failure('NOT_FOUND', '没有这个接口'), { status: 404 });
  }
}

async function seatOf(token: string): Promise<{ roomCode: string; auth: string } | null> {
  const parsed = parseToken(token);
  return parsed && { roomCode: parsed.roomCode, auth: await sha256(token.trim()) };
}

/** ?room=房间码&k=邀请码，或 ?table=牌桌钥匙（此刻桌上没有房间时 room 为 null） */
async function joinIntro(env: Env, url: URL, ip: string): Promise<Response> {
  const table = url.searchParams.get('table')?.toUpperCase();
  if (table) {
    const found = await registryOf(env).openTable(table, ip);
    if (!found.ok) return reply(found);
    const room = found.room === null ? null : await roomOf(env, found.room).intro(null, ip);
    return json({ ok: true, room });
  }
  const code = (url.searchParams.get('room') ?? '').toUpperCase();
  const room = isRoomCode(code) ? await roomOf(env, code).intro(url.searchParams.get('k') ?? '', ip) : null;
  if (room === 'locked') return reply(failure('JOIN_LOCKED', '你试错邀请码太多次了，请 10 分钟后再试'));
  return room ? json({ ok: true, room }) : reply(failure('NOT_FOUND', '这个房间已经结束，或者链接不完整'));
}
