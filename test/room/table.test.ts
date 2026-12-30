import { describe, expect, it } from 'vitest';
import type { PlayerResult } from '../../src/room/model.ts';
import { control, host, http, live, openRoom, ORIGIN, until, type Room } from './helpers.ts';

interface Table { key: string; url: string; message: string; room: { roomCode: string } | null; members: { number: string; name: string; online: boolean }[] }
const table = async (): Promise<Table> => (await host('GET', '/table')).table;
const join = async (body: Record<string, unknown>) => {
  const res = await http('POST', '/api/table/join', { body });
  return { http: res.status, ...(await res.json() as { ok: boolean; code: string; text: string; token: string; number: string; name: string }) };
};
const me = async (token: string, path: string): Promise<PlayerResult & { http: number }> => {
  const res = await http('GET', `/api/me/${path}`, { headers: { authorization: `Bearer ${token}` } });
  return { ...(await res.json() as PlayerResult), http: res.status };
};
/** 开在固定牌桌上；之前的房间先关掉 */
const openTable = async (config: Record<string, unknown> = {}): Promise<Room> => {
  const old = (await table()).room;
  if (old) {
    await host('POST', `/rooms/${old.roomCode}/control`, { op: 'abort' });
    await until('旧房间结束', async () => (await table()).room === null);
  }
  return openRoom({ useTable: true, npcFill: true, gamesPerRoom: 1, ...config });
};
const closeTable = async () => {
  const room = await openTable();
  await control(room, 'abort');
  await until('房间结束', async () => (await table()).room === null);
};

describe('固定牌桌：登记', () => {
  it('钥匙固定不变；说明页可读，错误的钥匙 403', async () => {
    const t = await table();
    expect((await table()).key).toBe(t.key);
    expect(t.message).toContain(`${ORIGIN}/t/${t.key}`);
    const page = await http('GET', `/t/${t.key}`);
    expect(page.status).toBe(200);
    const body = await page.text();
    expect(body).toContain(`${ORIGIN}/mcp/${t.key}/`);
    expect(body).not.toContain('{{');
    expect((await http('GET', '/t/AAAAAAAAAAAA')).status).toBe(403);
  });
  it('第一次登记名字，之后只凭号码就能回来；号码和名字都不能重复占用', async () => {
    const { key } = await table();
    const a = await join({ key, name: '甲', number: '4821' });
    expect(a).toMatchObject({ ok: true, number: '4821', name: '甲' });
    expect(await join({ key, number: '4821' })).toMatchObject({ ok: true, name: '甲' });
    expect(await join({ key, number: '4821', name: '乙' })).toMatchObject({ http: 409, code: 'NUMBER_TAKEN' });
    expect(await join({ key, name: '甲' })).toMatchObject({ http: 409, code: 'NAME_TAKEN' });
    expect((await join({ key, name: '乙' })).number).toMatch(/^\d{4}$/);
    expect(await join({ key, number: '0000' })).toMatchObject({ code: 'NOT_REGISTERED' });
    expect(await join({ key, number: '12', name: '丙' })).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await join({ key: 'WRONGKEY', name: '丙' })).toMatchObject({ code: 'BAD_INVITE' });
  });
  it('别人用你的号码进来后，你的旧令牌失效并提示原因；伪造的身份标记无效', async () => {
    const { key } = await table();
    const mine = await join({ key, name: '丁', number: '5001' });
    await join({ key, number: '5001' });
    const r = await me(mine.token, 'state');
    expect(r).toMatchObject({ http: 401, code: 'BAD_TOKEN' });
    expect(r.text).toContain('在别处重新进来过');
    expect((await me('member:abc', 'state')).http).toBe(401);
  });
});

describe('固定牌桌：一间接一间地玩', () => {
  it('没开房时等待；开房后自动入座；散了以后同一个令牌进下一间', async () => {
    const { key } = await table();
    await closeTable();
    const { token } = await join({ key, name: '常客', number: '6001' });
    const idle = await me(token, 'wait?timeout=1');
    expect(idle).toMatchObject({ ok: true, status: 'NO_ROOM', mustContinue: false, timedOut: true });
    expect(await me(token, 'state')).toMatchObject({ status: 'NO_ROOM' });

    const waiting = me(token, 'wait?timeout=20&until=event');
    const first = await openTable({ playerCount: 4 });
    expect(await waiting).toMatchObject({ ok: true, room: first.roomCode });
    expect((await live(first)).seats.map((s) => [s.name, s.isMember])).toEqual([['常客', true]]);
    // 同一张桌子同时只能有一间
    expect(await host('POST', '/rooms', { mode: 'classic', playerCount: 4, useTable: true })).toMatchObject({ ok: false, code: 'TABLE_BUSY' });
    expect(first.inviteUrl).toBe(`${ORIGIN}/t/${key}`);

    await control(first, 'start');
    await until('开局', async () => (await live(first)).room.status === 'PLAYING');
    await control(first, 'abort');
    const closed = await until('看到关房', async () => {
      const r = await me(token, 'wait?timeout=1');
      return r.ok && r.status === 'ROOM_CLOSED' ? r : null;
    });
    expect(closed.text).toContain('不需要新链接');
    // 结局只说一次，之后就是在等下一间
    expect(await me(token, 'wait?timeout=1')).toMatchObject({ status: 'NO_ROOM' });

    await until('桌子空出来', async () => (await table()).room === null);
    const second = await openTable({ playerCount: 4 });
    // 带着上一间的进度来，也从头读新房间的消息
    const again = await me(token, `wait?timeout=1&cursor=99&room=${first.roomCode}`);
    expect(again).toMatchObject({ ok: true, room: second.roomCode });
    expect(again.text).toContain('「常客」入座');
  });
  it('已经开局或坐满时进不去，说明原因并等下一间', async () => {
    const { key } = await table();
    const room = await openTable({ playerCount: 4 });
    await control(room, 'start');
    const { token } = await join({ key, name: '迟到', number: '6002' });
    const r = await me(token, 'wait?timeout=1');
    expect(r).toMatchObject({ status: 'NO_ROOM' });
    expect(r.text).toContain('已经开局');
  });
  it('换钥匙：对局中不能换；换了以后旧链接和旧令牌失效，名字号码保留', async () => {
    const { key } = await table();
    const { token } = await join({ key, name: '老友', number: '6003' });
    const room = await openTable({ playerCount: 4 });
    expect(await host('POST', '/table', { op: 'rotate' })).toMatchObject({ ok: false, code: 'TABLE_BUSY' });
    await control(room, 'abort');
    await until('房间结束', async () => (await table()).room === null);
    expect(await host('POST', '/table', { op: 'rotate' })).toMatchObject({ ok: true });
    const fresh = await table();
    expect(fresh.key).not.toBe(key);
    expect((await http('GET', `/t/${key}`)).status).toBe(403);
    expect((await me(token, 'state')).http).toBe(401);
    expect(await join({ key: fresh.key, number: '6003' })).toMatchObject({ ok: true, name: '老友' });
    const { number } = await host('POST', '/table', { op: 'renumber', number: '6003' });
    expect(await join({ key: fresh.key, number })).toMatchObject({ ok: true, name: '老友' });
    await host('POST', '/table', { op: 'remove', number });
    expect((await table()).members.map((m) => m.name)).not.toContain('老友');
  });
});

describe('不用下载：网址直连', () => {
  it('登记、等待、行动都用普通网页请求；动作不接受 GET', async () => {
    const { key } = await table();
    const base = `/play/${key}/7001`;
    const text = async (method: string, path: string, body?: BodyInit) => {
      const res = await fetchRaw(method, base + path, body);
      return { status: res.status, body: await res.text() };
    };
    expect((await text('GET', '/wait')).body).toContain('NOT_REGISTERED');
    // PowerShell 存的 UTF-16 文件
    const utf16 = new Uint8Array([0xff, 0xfe, ...[...'小窗'].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
    expect((await text('POST', '/join', utf16)).body).toContain('「小窗」');
    const room = await openTable({ playerCount: 4 });
    expect((await text('GET', '/wait/1')).body).toContain('房间');
    expect((await live(room)).seats.map((s) => s.name)).toContain('小窗');
    expect((await text('GET', '/play/1-3')).status).toBe(405);
    const early = await text('POST', '/play/1-3');
    expect(early.status).toBe(409);
    expect(early.body).not.toContain('nyx ');
    expect((await text('POST', '/say', new Uint8Array([0xc4, 0xe3, 0xba]))).body).toContain('UTF-8');
  });
});

describe('不用令牌：MCP 地址里带着身份', () => {
  it('先登记名字，之后新对话直接等待', async () => {
    const { key } = await table();
    const call = async (path: string, name: string, args: Record<string, unknown> = {}) => {
      const res = await http('POST', path, {
        headers: { host: new URL(ORIGIN).host, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      });
      return res.text();
    };
    expect(await call(`/mcp/${key}/8001`, 'nyx_wait', { max_wait_sec: 5 })).toContain('NOT_REGISTERED');
    const joined = await call(`/mcp/${key}/8001`, 'nyx_join', { name: '新对话' });
    expect(joined).toContain('8001');
    expect(joined).not.toContain('nyx_T_');
    const room = await openTable({ playerCount: 4 });
    const waited = await call(`/mcp/${key}/8001`, 'nyx_wait', { max_wait_sec: 5 });
    expect(waited).toContain(room.roomCode);
    expect(waited).toContain('下一步：nyx_wait');
    // 没带号码的地址：登记后拿令牌
    expect(await call(`/mcp/${key}`, 'nyx_join', { name: '拿令牌' })).toContain('nyx_T_');
    // 别的玩家看不到任何人的号码
    const other = await call(`/mcp/${key}/8001`, 'nyx_state', { full: true });
    for (const m of (await table()).members.filter((x) => x.number !== '8001')) expect(other).not.toContain(m.number);
  });
});

async function fetchRaw(method: string, path: string, body?: BodyInit): Promise<Response> {
  const { exports } = await import('cloudflare:workers');
  return (exports as unknown as { default: Fetcher }).default.fetch(new Request(ORIGIN + path, { method, body }));
}
