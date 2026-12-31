// 房主接口：登录、开房、直播、控制、报告。
import { registryOf, roomOf, type Env } from '../env.ts';
import { CALL_MESSAGE, inviteMessage, inviteUrl, playTableUrl, playUrl, tableMessage, tableUrl, watchUrl } from '../prompts/texts.ts';
import { tidyMarks } from '../report/build.ts';
import { reportMarkdown } from '../report/markdown.ts';
import type { Report } from '../report/types.ts';
import { parseConfig } from '../room/config.ts';
import { isRoomCode, newJoinKey, newRoomCode, newSecret, newWatchKey } from '../room/ids.ts';
import type { HostOp } from '../room/model.ts';
import { HOST_AUTH } from '../room/output.ts';
import type { LiveAccess } from '../room/RoomDO.ts';
import { parseAction } from './actions.ts';
import { clearedCookie, isHost, safeEqual, sessionCookie } from './auth.ts';
import { intParam, json, readJson, reply, text } from './http.ts';
import { clientIp } from './service.ts';

const HOST_OPS: ReadonlySet<string> = new Set<HostOp>([
  'start', 'pause', 'resume', 'skip', 'extend', 'delegate', 'undelegate', 'reset_token', 'kick', 'abort',
]);
const LIVE_WAIT_MAX_SEC = 25;

const fail = (status: number, code: string, message: string) => json({ ok: false, code, message }, { status });

export async function handleHostApi(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/host/') && !url.pathname.startsWith('/api/reports/') && !url.pathname.startsWith('/api/watch/')) return null;
  const route = `${request.method} ${url.pathname}`;
  const secure = url.protocol === 'https:';

  const shared = /^\/api\/reports\/([\w-]+)$/.exec(url.pathname)?.[1];
  if (shared && request.method === 'GET') {
    return sendReport(env, shared, url, url.searchParams.get('k') ?? '');
  }
  // 观战：凭链接里的钥匙，只能看公开内容
  const watched = /^\/api\/watch\/([A-Z0-9]+)$/.exec(url.pathname)?.[1];
  if (watched && request.method === 'GET') {
    if (!isRoomCode(watched)) return fail(404, 'NOT_FOUND', '没有这个房间');
    return sendLive(env, watched, url, { watchKey: url.searchParams.get('k') ?? '' });
  }
  if (route === 'POST /api/host/login') return login(request, env, url, secure);
  if (route === 'POST /api/host/logout') return json({ ok: true }, { headers: { 'set-cookie': clearedCookie(secure) } });

  if (!(await isHost(request, env, Date.now()))) return fail(401, 'LOGIN_REQUIRED', '请先登录');
  if (route === 'GET /api/host/rooms') return json({ ok: true, rooms: await registryOf(env).listRooms() });
  if (route === 'POST /api/host/rooms') return createRoom(await readJson(request), env, url.origin);

  if (route === 'GET /api/host/table') {
    const table = await registryOf(env).tableInfo(Date.now());
    const link = tableUrl(url.origin, table.key);
    return json({ ok: true, table: { ...table, url: link, message: tableMessage(link), callMessage: CALL_MESSAGE } });
  }
  if (route === 'POST /api/host/table') {
    const { op, number } = await readJson(request);
    if (op !== 'rotate' && op !== 'renumber' && op !== 'remove') return fail(400, 'BAD_REQUEST', '不认识的操作');
    return reply(await registryOf(env).tableControl(op, String(number ?? '')));
  }

  const live = /^\/api\/host\/rooms\/([A-Z0-9]+)\/(live|control|seat|act)$/.exec(url.pathname);
  if (live?.[1] && isRoomCode(live[1])) {
    const room = roomOf(env, live[1]);
    if (live[2] === 'live' && request.method === 'GET') {
      return sendLive(env, live[1], url, { god: url.searchParams.get('god') === '1' });
    }
    // 房主自己坐下来打：入座、离座、回座、出牌
    if (live[2] === 'seat' && request.method === 'POST') {
      const { op, name } = await readJson(request);
      if (op === 'leave' || op === 'back') return reply(await room.seatOp(HOST_AUTH, op));
      return reply(await room.sit(typeof name === 'string' ? name : ''));
    }
    if (live[2] === 'act' && request.method === 'POST') {
      const action = parseAction(await readJson(request));
      if (typeof action === 'string') return fail(400, 'BAD_REQUEST', action);
      return reply(await room.act(HOST_AUTH, action));
    }
    if (live[2] === 'control' && request.method === 'POST') {
      const body = await readJson(request);
      if (typeof body.op !== 'string' || !HOST_OPS.has(body.op)) return fail(400, 'BAD_REQUEST', '不认识的操作');
      const seat = typeof body.seat === 'number' && Number.isInteger(body.seat) ? body.seat : null;
      return reply(await room.hostControl(body.op as HostOp, seat));
    }
  }

  const own = /^\/api\/host\/reports\/([\w-]+)$/.exec(url.pathname)?.[1];
  if (own && request.method === 'GET') return sendReport(env, own, url, null);
  return fail(404, 'NOT_FOUND', '没有这个接口');
}

/** 后台里填的解除码，可以一次填几个 */
const unbanCodes = (env: Env) => (env.UNBAN_CODE ?? '').toUpperCase().split(/[^A-Z0-9-]+/).filter(Boolean);

async function login(request: Request, env: Env, url: URL, secure: boolean): Promise<Response> {
  if (!env.ADMIN_KEY) return fail(503, 'NO_ADMIN_KEY', '还没有设置管理密码（ADMIN_KEY），请先按说明书设置');
  // 别的网站不能借房主的浏览器来乱输密码，把房主自己害得被拉黑
  const origin = request.headers.get('origin');
  if (origin !== null && !sameSite(origin, url)) return fail(403, 'BAD_ORIGIN', '只能在本站的登录页登录');
  const { key } = await readJson(request);
  // 空密码不算猜（上线检查脚本就是这样试的）
  if (typeof key !== 'string' || key === '') return fail(401, 'BAD_KEY', '请输入管理密码');
  const right = await safeEqual(key, env.ADMIN_KEY);
  // 对错和次数交给登记处一次算完：同时涌来很多次，也只有第一次错会得到“再试一次”的机会
  const result = await registryOf(env).login(clientIp(request), right, unbanCodes(env));
  if (result.state === 'banned') {
    return json({
      ok: false, code: 'IP_BANNED', unbanCode: result.code,
      message: '这个网络输错了两次管理密码，已经被拉黑，密码对了也登录不了。不会自动解除，要去 Cloudflare 后台手动解。',
    }, { status: 403 });
  }
  if (result.state === 'wrong') return fail(401, 'BAD_KEY', '管理密码不对。再错一次，你现在用的这个网络就会被拉黑，只能去 Cloudflare 后台手动解除。');
  return json({ ok: true }, { headers: { 'set-cookie': await sessionCookie(env, Date.now(), secure) } });
}

function sameSite(origin: string, url: URL): boolean {
  try { return new URL(origin).host === url.host; } catch { return false; }
}

async function createRoom(raw: Record<string, unknown>, env: Env, origin: string): Promise<Response> {
  const config = parseConfig(raw);
  if (typeof config === 'string') return fail(400, 'BAD_REQUEST', config);
  const scale = Number(env.DEV_TIME_SCALE);
  if (scale > 0) config.timeScale = scale;

  const registry = registryOf(env);
  // 默认开临时房（单独的邀请链接）；网页上默认勾选“开在固定牌桌上”
  const table = raw.useTable === true ? await registry.tableInfo(Date.now()) : null;
  if (table?.room) return fail(409, 'TABLE_BUSY', `固定牌桌上还有一间没结束的房间 ${table.room.roomCode}，请先打完或关掉它`);
  const roomId = newSecret(12);
  const joinKey = newJoinKey();
  const watchKey = newWatchKey();
  const reportKey = newSecret(16);
  for (let attempt = 0; attempt < 5; attempt++) {
    const roomCode = newRoomCode();
    const fresh = await registry.reserveRoom({
      roomCode, roomId, reportKey, mode: config.mode, playerCount: config.playerCount, games: config.gamesPerRoom, createdAt: Date.now(),
    });
    if (!fresh) continue;
    await roomOf(env, roomCode).create({ roomCode, roomId, joinKey, watchKey, reportKey, origin, config, ...(table ? { tableKey: table.key } : {}) });
    if (table) {
      await registry.seatRoom(roomCode, config, origin);
      const url = tableUrl(origin, table.key);
      return json({ ok: true, roomCode, roomId, joinKey, inviteUrl: url, inviteMessage: tableMessage(url), callMessage: CALL_MESSAGE, playUrl: playTableUrl(origin, table.key), watchUrl: watchUrl(origin, roomCode, watchKey), reportKey });
    }
    const link = inviteUrl(origin, roomCode, joinKey);
    return json({ ok: true, roomCode, roomId, joinKey, inviteUrl: link, inviteMessage: inviteMessage(config, link), playUrl: playUrl(origin, roomCode, joinKey), watchUrl: watchUrl(origin, roomCode, watchKey), reportKey });
  }
  return fail(503, 'BUSY', '暂时生成不出新的房间码，请再试一次');
}

export async function sendLive(env: Env, roomCode: string, url: URL, access: LiveAccess): Promise<Response> {
  const seconds = Math.min(LIVE_WAIT_MAX_SEC, intParam(url, 'timeout') ?? 20);
  const revision = Number(url.searchParams.get('rev')) || null;
  return reply(await roomOf(env, roomCode).live({ cursor: intParam(url, 'cursor') ?? 0, timeoutMs: seconds * 1000, revision, access }));
}

/** shareKey 为 null 表示房主本人（已登录） */
async function sendReport(env: Env, roomId: string, url: URL, shareKey: string | null): Promise<Response> {
  const found = await registryOf(env).getReport(roomId);
  if (!found || (shareKey !== null && !(await safeEqual(shareKey, found.reportKey)))) {
    return fail(404, 'NOT_FOUND', '没有找到这份报告，可能链接不完整或已超过 90 天');
  }
  const report = tidyMarks(JSON.parse(found.json) as Report);
  if (url.searchParams.get('format') !== 'md') return json({ ok: true, report });
  return text(reportMarkdown(report), 'text/markdown', {
    headers: { 'content-disposition': `attachment; filename="nyx-${report.roomCode}.md"` },
  });
}
