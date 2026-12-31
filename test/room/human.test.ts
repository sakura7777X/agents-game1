import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { PlayerView } from '../../src/engine/index.ts';
import type { Env } from '../../src/env.ts';
import type { RoomLive } from '../../src/room/model.ts';
import { RoomStore } from '../../src/room/store.ts';
import { Agent, control, host, http, live, openRoom, sleep, until, type Room } from './helpers.ts';

/** 网页前的真人：用令牌看直播、出牌 */
class Human {
  constructor(readonly token: string) {}
  static async join(room: Room, name: string): Promise<Human> { return new Human((await Agent.join(room, name, { human: true })).token); }
  private get headers() { return { authorization: `Bearer ${this.token}` }; }
  async live(query = 'cursor=0&timeout=0'): Promise<RoomLive & { http: number }> {
    const res = await http('GET', `/api/me/live?${query}`, { headers: this.headers });
    return { ...(await res.json() as RoomLive), http: res.status };
  }
  async post(path: string, body: unknown = {}): Promise<any> { return (await http('POST', `/api/me/${path}`, { body, headers: this.headers })).json(); }
}
const hostSeat = (room: Room, body: object) => host('POST', `/rooms/${room.roomCode}/seat`, body);
const hostAct = (room: Room, body: object) => host('POST', `/rooms/${room.roomCode}/act`, body);
/** 去掉自己那一份之后，还剩多少张露着的牌。消息里的 mine 只准出现在发牌和自己出的牌上 */
const ownOnly = (x: RoomLive) => x.events.map((e) => (e.type === 'round' || (e.type === 'play' && e.data.seat === x.me?.seat) ? { ...e, data: { ...e.data, mine: null } } : e));
const others = (x: RoomLive) => (JSON.stringify({ ...x, me: null, view: { ...x.view, me: null }, events: ownOnly(x) }).match(/"kind"/g) ?? []).length;

describe('真人上桌', () => {
  it('朋友凭邀请入座，只看得到自己的手牌；离座就空出来', async () => {
    const room = await openRoom({ playerCount: 3, seatMode: 'join' });
    const intro = await (await http('GET', `/api/intro?room=${room.roomCode}&k=${room.joinKey}`)).json() as any;
    expect(intro.room).toMatchObject({ roomCode: room.roomCode, open: true, names: [] });
    expect((await http('GET', `/api/intro?room=${room.roomCode}&k=nope`)).status).toBe(404);
    const a = await Human.join(room, '小明');
    const b = await Human.join(room, '小红');
    expect((await a.live()).seats.map((s) => [s.name, s.isHuman])).toEqual([['小明', true], ['小红', true]]);
    expect((await b.post('leave')).ok).toBe(true);
    expect((await b.live()).http).toBe(401);
    await control(room, 'start');
    const seen = await until('发牌', async () => { const x = await a.live(); return x.view && x; });
    expect(seen.me?.hand).toHaveLength(5);
    // 画面靠 view 里的这一份画自己的牌
    expect((seen.view as PlayerView).me).toEqual({ seat: seen.me?.seat, alive: true, hand: seen.me?.hand });
    expect(seen.events.find((e) => e.type === 'round')?.data.mine).toEqual(seen.me?.hand);
    expect(seen.host).toBeNull();
    expect(others(seen)).toBe(0);
    await control(room, 'abort');
  });

  it('房主自己坐下后，要不到别人的手牌，也不能重发别人的钥匙', async () => {
    const room = await openRoom({ playerCount: 2, seatMode: 'join', timing: 'slow' });
    expect((await hostSeat(room, { name: '' })).ok).toBe(false);
    expect(await hostSeat(room, { name: '房主' })).toMatchObject({ ok: true, seat: 1 });
    expect(await hostSeat(room, { name: '再坐一次' })).toMatchObject({ ok: true, seat: 1 });
    await Agent.join(room, '对手');
    const seen = await until('开局', async () => { const x = await live(room, 'cursor=0&timeout=0&god=1'); return x.view && x; });
    expect(seen.host?.playing).toBe(true);
    expect(seen.me?.hand).toHaveLength(5);
    expect(JSON.stringify(seen.view)).not.toMatch(/"hands"|"lastCards"/);
    expect(others(seen)).toBe(0);
    expect((await control(room, 'reset_token', 2)).ok).toBe(false);
    const turn = await until('轮到某人', async () => { const x = await live(room); return x.view?.turn ? x : null; });
    expect((await control(room, 'skip')).ok).toBe(false);
    if (turn.view?.turn === 1) {
      expect(turn.me?.can).toEqual({ play: true, call: false });
      expect((await hostAct(room, { action: 'play', cards: [1] })).ok).toBe(true);
      expect((await live(room)).me?.hand).toHaveLength(4);
    } else expect((await hostAct(room, { action: 'play', cards: [1] })).ok).toBe(false);
    // 离桌以后也不能反过来偷看
    expect((await hostSeat(room, { op: 'leave' })).ok).toBe(true);
    const after = await live(room, 'cursor=0&timeout=0&god=1');
    expect(after.me?.delegated).toBe(true);
    expect(JSON.stringify(after.view)).not.toContain('"hands"');
    expect((await hostSeat(room, { op: 'back' })).ok).toBe(true);
    expect((await live(room)).me?.delegated).toBe(false);
    await control(room, 'abort');
  });

  it('固定牌桌的链接，真人也能用来入座', async () => {
    const { table } = await host('GET', '/table');
    const none = await (await http('GET', `/api/intro?table=${table.key}`)).json() as any;
    expect(none).toMatchObject({ ok: true, room: null });
    const room = await openRoom({ playerCount: 2, useTable: true });
    const joined = await (await http('POST', '/api/join', { body: { table: table.key, name: '老友', human: true } })).json() as any;
    expect(joined).toMatchObject({ ok: true, roomCode: room.roomCode });
    expect((await http('POST', '/api/join', { body: { table: 'WRONG', name: '路人', human: true } })).status).toBe(403);
    await control(room, 'abort');
  });

  it('浏览器打开邀请链接能看到真人入口，agent 拿到的说明不变', async () => {
    const room = await openRoom();
    const path = `/r/${room.roomCode}?k=${room.joinKey}`;
    expect(await (await http('GET', path, { headers: { accept: 'text/html' } })).text()).toContain(`/join/${room.roomCode}?k=${room.joinKey}`);
    const plain = await (await http('GET', path)).text();
    expect(plain).toContain('入场说明');
    expect(plain).not.toContain('/join/');
    await control(room, 'abort');
  });

  it('真人说话比 agent 间隔短', async () => {
    const room = await openRoom({ playerCount: 3 });
    const me = await Human.join(room, '小明');
    const bot = await Agent.join(room, '阿一');
    const say = (text: string) => me.post('act', { action: 'say', text });
    expect((await say('你好')).ok).toBe(true);
    expect((await bot.act({ action: 'say', text: '你好' })).ok).toBe(true);
    expect((await say('太快')).code).toBe('COOLDOWN');
    // 测试里时间按 0.01 缩短：真人 50 毫秒，agent 100 毫秒
    await sleep(60);
    expect((await say('又一句')).ok).toBe(true);
    await control(room, 'abort');
  });
});

describe('旧房间', () => {
  it('更新前就开着的房间还能接着用', async () => {
    const room = await openRoom({ playerCount: 3 });
    await Agent.join(room, '老玩家');
    const rooms = (env as unknown as Env).ROOM;
    await runInDurableObject(rooms.get(rooms.idFromName(room.roomCode)), (_, state) => {
      state.storage.sql.exec('ALTER TABLE players DROP COLUMN is_human');
      const loaded = new RoomStore(state.storage.sql).load();
      expect(loaded?.players.map((p) => [p.name, p.isHuman === true])).toEqual([['老玩家', false]]);
      expect(String(state.storage.sql.exec("SELECT sql FROM sqlite_master WHERE name = 'players'").one().sql)).toContain('is_human');
    });
    await control(room, 'abort');
  });
});
