// 谁能进、试错几次会怎样、过了时间的房间怎么办。
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../src/env.ts';
import type { RoomDO } from '../../src/room/RoomDO.ts';
import { host, http, openRoom, sleep, until, type Room } from './helpers.ts';

const from = (ip: string) => ({ 'cf-connecting-ip': ip });
const login = async (key: string, ip: string, headers: Record<string, string> = {}) => {
  const res = await http('POST', '/api/host/login', { body: { key }, headers: { ...from(ip), ...headers } });
  return { http: res.status, cookie: res.headers.get('set-cookie'), ...(await res.json() as { ok: boolean; code?: string; unbanCode?: string; message?: string }) };
};
const RIGHT = 'test-admin';
/** 相当于房主在 Cloudflare 后台填好 UNBAN_CODE 并点了 Deploy */
const setUnban = (value: string | undefined) => { (env as { UNBAN_CODE?: string | undefined }).UNBAN_CODE = value; };

describe('管理密码输错两次就拉黑', () => {
  it('第一次错给机会，第二次错拉黑；之后密码对了也不行，而且不会自己解除', async () => {
    const first = await login('猜一个', '1.1.1.1');
    expect(first).toMatchObject({ http: 401, code: 'BAD_KEY' });
    expect(first.message).toContain('再错一次');
    const second = await login('再猜', '1.1.1.1');
    expect(second).toMatchObject({ http: 403, code: 'IP_BANNED' });
    expect(second.unbanCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const third = await login(RIGHT, '1.1.1.1');
    expect(third).toMatchObject({ http: 403, code: 'IP_BANNED', unbanCode: second.unbanCode });
    expect(third.cookie).toBeNull();
    const registry = (env as unknown as Env).REGISTRY.get((env as unknown as Env).REGISTRY.idFromName('global'));
    await runInDurableObject(registry, (d) => d.cleanup(Date.now() + 1000 * 86_400_000));
    expect((await login(RIGHT, '1.1.1.1')).code).toBe('IP_BANNED');
  });

  it('输对了就清零；别的网络不受影响；空密码不算', async () => {
    await login('错', '2.2.2.2');
    expect((await login(RIGHT, '2.2.2.2')).http).toBe(200);
    expect((await login('错', '2.2.2.2')).code).toBe('BAD_KEY');
    for (let i = 0; i < 5; i++) expect((await login('', '3.3.3.3')).http).toBe(401);
    expect((await login(RIGHT, '3.3.3.3')).http).toBe(200);
  });

  it('同时猜一百次，也只有一次能知道对错', async () => {
    const all = await Promise.all(Array.from({ length: 100 }, (_, i) => login(i === 60 ? RIGHT : `猜${i}`, '4.4.4.4')));
    expect(all.filter((r) => r.code === 'BAD_KEY')).toHaveLength(1);
    expect(all.filter((r) => r.code === 'IP_BANNED')).toHaveLength(99);
  });

  it('在后台填上解除码就放出来；旧码留在那里也放不出下一次', async () => {
    await login('错', '5.5.5.5');
    const { unbanCode } = await login('错', '5.5.5.5');
    await login('错', '5.5.5.6');
    await login('错', '5.5.5.6');
    setUnban(` ${unbanCode?.toLowerCase()} `);
    try {
      expect((await login(RIGHT, '5.5.5.5')).http).toBe(200);
      expect((await login(RIGHT, '5.5.5.6')).code).toBe('IP_BANNED');
      await login('错', '5.5.5.5');
      const again = await login('错', '5.5.5.5');
      expect(again.code).toBe('IP_BANNED');
      expect(again.unbanCode).not.toBe(unbanCode);
      expect((await login(RIGHT, '5.5.5.5')).code).toBe('IP_BANNED');
    } finally {
      setUnban(undefined);
    }
  });

  it('只拉黑登录：已经登录的照常用，打牌和看牌也不受影响', async () => {
    const cookie = (await login(RIGHT, '6.6.6.6')).cookie?.split(';')[0] ?? '';
    await login('错', '6.6.6.6');
    await login('错', '6.6.6.6');
    expect((await http('GET', '/api/host/rooms', { headers: { ...from('6.6.6.6'), cookie } })).status).toBe(200);
    const room = await openRoom();
    expect((await http('POST', '/api/join', { body: { room: room.roomCode, key: room.joinKey, name: '同一家的朋友' }, headers: from('6.6.6.6') })).status).toBe(200);
  });

  it('IPv6 换同一段里的地址没有用；别的网站不能替房主乱输', async () => {
    await login('错', '2001:db8:1:2:aaaa::1');
    expect((await login('错', '2001:0db8:0001:0002:bbbb::2')).code).toBe('IP_BANNED');
    expect((await login(RIGHT, '2001:db8:1:3::1')).http).toBe(200);
    await login('错', '::ffff:7.7.7.7');
    expect((await login('错', '7.7.7.7')).code).toBe('IP_BANNED');
    for (let i = 0; i < 3; i++) expect((await login('错', '8.8.8.8', { origin: 'https://evil.example' })).code).toBe('BAD_ORIGIN');
    expect((await login(RIGHT, '8.8.8.8', { origin: 'https://nyx.example.com' })).http).toBe(200);
  });
});

describe('邀请码', () => {
  const intro = (room: Room, key: string, ip: string) => http('GET', `/api/intro?room=${room.roomCode}&k=${key}`, { headers: from(ip) });
  const join = (room: Room, key: string, ip: string, name: string) => http('POST', '/api/join', { body: { room: room.roomCode, key, name, human: true }, headers: from(ip) });

  it('猜错 20 次只锁他自己，看和加入合在一起算；别的朋友照样进', async () => {
    const room = await openRoom();
    for (let i = 0; i < 10; i++) expect((await intro(room, `BAD${i}`, '9.0.0.1')).status).toBe(404);
    for (let i = 0; i < 9; i++) expect((await join(room, `BAD${i}`, '9.0.0.1', 'x')).status).toBe(403);
    expect((await http('GET', `/r/${room.roomCode}?k=BAD`, { headers: from('9.0.0.1') })).status).toBe(403);
    expect((await intro(room, room.joinKey, '9.0.0.1')).status).toBe(429);
    expect((await join(room, room.joinKey, '9.0.0.1', '坏人')).status).toBe(429);
    expect((await http('GET', `/r/${room.roomCode}?k=${room.joinKey}`, { headers: from('9.0.0.1') })).status).toBe(429);
    expect((await intro(room, room.joinKey, '9.0.0.2')).status).toBe(200);
    expect((await join(room, room.joinKey, '9.0.0.2', '真朋友')).status).toBe(200);
  });

  it('名字撞了、房间满了不算猜错', async () => {
    const room = await openRoom({ playerCount: 2 });
    await join(room, room.joinKey, '9.0.1.1', '小明');
    for (let i = 0; i < 25; i++) expect((await join(room, room.joinKey, '9.0.1.2', '小明')).status).toBe(409);
    expect((await join(room, room.joinKey, '9.0.1.2', '小红')).status).toBe(200);
  });
});

describe('过了时间还没开局的房间', () => {
  const stub = (room: Room) => { const e = env as unknown as Env; return e.ROOM.get(e.ROOM.idFromName(room.roomCode)); };
  const tries: Record<string, (d: RoomDO, room: Room) => unknown> = {
    看一眼: (d, room) => d.intro(room.joinKey, 'x'),
    打开邀请页: (d, room) => d.invitation(room.joinKey, 'x'),
    房主坐下: (d) => d.sit('房主'),
    朋友加入: (d, room) => d.join({ key: room.joinKey, name: '朋友', human: true, ip: 'x' }),
    '登记过的 agent 入座': (d) => d.enter({ id: 'm1', number: '1234', name: '老玩家', createdAt: 0 } as Parameters<RoomDO['enter']>[0]),
  };
  for (const [name, run] of Object.entries(tries)) {
    it(`闹钟还没响时${name}，也知道已经关了`, async () => {
      const room = await openRoom();
      const seen = await runInDurableObject(stub(room), async (d: RoomDO, state) => {
        await state.storage.deleteAlarm();
        (d as unknown as { data: { record: { stageEndsAt: number } } }).data.record.stageEndsAt = Date.now() - 5_000;
        const result = await run(d, room);
        return { result, players: (d as unknown as { data: { players: unknown[] } | null }).data?.players.length ?? 0 };
      });
      expect(seen.players).toBe(0);
      if (typeof seen.result === 'object' && seen.result !== null) expect(seen.result).toMatchObject({ ok: false });
      else expect([null, 'gone']).toContain(seen.result);
      await until('房间收走', async () => (await http('GET', `/api/intro?room=${room.roomCode}&k=${room.joinKey}`)).status === 404);
    });
  }
});

it('自己打出去的牌只告诉自己：超时代打也认得出是哪几张', async () => {
  const room = await openRoom({ playerCount: 2, seatMode: 'join', timing: 'fast' });
  const seat = async (name: string) => (await (await http('POST', '/api/join', { body: { room: room.roomCode, key: room.joinKey, name, human: true } })).json() as { token: string }).token;
  const tokens = [await seat('甲'), await seat('乙')];
  const see = async (token: string) => (await http('GET', '/api/me/live?cursor=0&timeout=0', { headers: { authorization: `Bearer ${token}` } })).json() as Promise<any>;
  // 谁也不动，等系统超时替他们打
  const seen = await until('两个人都被超时代打过', async () => {
    const x = await Promise.all(tokens.map(see));
    return [1, 2].every((s) => x[0].events.some((e: any) => e.type === 'play' && e.data.seat === s)) && x;
  });
  for (const [i, x] of seen.entries()) {
    const plays = x.events.filter((e: any) => e.type === 'play');
    expect(plays.length).toBeGreaterThan(0);
    for (const e of plays) {
      if (e.data.seat === i + 1) expect(e.data.mine).toHaveLength(e.data.count);
      else expect(e.data).not.toHaveProperty('mine');
    }
    expect(x.events.find((e: any) => e.type === 'round').data.mine).toHaveLength(5);
  }
  const outside = await (await http('GET', `/api/watch/${room.roomCode}?k=${room.watchKey ?? (room as any).watchUrl.split('k=')[1]}&cursor=0&timeout=0`)).json() as any;
  expect(outside.events.length).toBeGreaterThan(0);
  expect(JSON.stringify(outside.events)).not.toContain('"mine"');
  await host('POST', `/rooms/${room.roomCode}/control`, { op: 'abort' });
  await sleep(10);
});
