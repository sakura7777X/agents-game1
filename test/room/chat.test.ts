// 会不会互相接话停不下来：让每个 agent 见话就回，看它们什么时候停。
import { describe, expect, it } from 'vitest';
import { CHAT_RUN_MAX } from '../../src/engine/index.ts';
import type { RoomConfig } from '../../src/engine/index.ts';
import { RoomCore, RoomError } from '../../src/room/core.ts';
import type { RoomData } from '../../src/room/model.ts';

const config: RoomConfig = { mode: 'classic', playerCount: 4, gamesPerRoom: 1, npcFill: true, autoStart: false, autoDelegate: true, timing: 'slow', seatMode: 'join', lobbyTtlMinutes: 60 };

function table(names: { name: string; isHuman?: boolean }[]) {
  const data: RoomData = {
    record: {
      roomCode: 'AAAAAA', roomId: 'x', joinKey: 'j', watchKey: 'w', reportKey: 'r', origin: 'https://x', config, status: 'LOBBY', gameNo: 0, createdAt: 0, startedAt: null,
      finishedAt: null, stageEndsAt: 3_600_000, stagePausedMs: null, aborted: false, reportSaved: false, games: [], npcRng: 0, npcDue: {}, npcChat: [], chatAt: {}, joinFails: 0, joinLockedUntil: 0,
    },
    players: [], events: [], game: null,
  };
  const clock = { now: 1_000 };
  const core = () => new RoomCore(data, clock.now, () => 7);
  names.forEach((p, i) => core().addPlayer({ ...p, tokenHash: `t${i}` }));
  const chats = () => data.events.filter((e) => e.type === 'chat').length;
  /** 每秒让所有 agent 都抢着说一句，连续这么久 */
  const babble = (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      clock.now += 1_000;
      core().runDue();
      for (const p of data.players.filter((x) => !x.isNpc && !x.isHuman)) {
        try { core().chat(p, `${p.seat % 4 + 1} 号你急了`); } catch (err) { if (!(err instanceof RoomError)) throw err; }
      }
    }
  };
  return { data, core, clock, chats, babble };
}

describe('闲聊不会没完没了', () => {
  it('大厅里没有动静：每个 agent 说满几句就停，直到有人入座或真人开口', () => {
    const t = table([{ name: '甲' }, { name: '乙' }]);
    t.babble(1_800);
    expect(t.chats()).toBe(2 * CHAT_RUN_MAX);
    t.core().addPlayer({ name: '小明', tokenHash: 'h', isHuman: true });
    t.babble(600);
    expect(t.chats()).toBe(4 * CHAT_RUN_MAX);
    t.core().chat(t.core().player(3), '你们在聊什么');
    t.babble(600);
    expect(t.chats()).toBe(6 * CHAT_RUN_MAX + 1);
  });

  it('暂停很久也不会刷屏', () => {
    const t = table([{ name: '甲' }, { name: '乙' }, { name: '丙' }, { name: '丁' }]);
    t.core().start();
    t.core().pause();
    const before = t.chats();
    t.babble(3_600);
    expect(t.chats() - before).toBe(4 * CHAT_RUN_MAX);
  });

  it('只顾说话不出牌：牌局照样往前走，最后正常打完', () => {
    const t = table([{ name: '甲' }, { name: '乙' }, { name: '丙' }, { name: '丁' }]);
    t.core().start();
    for (let i = 0; i < 40 && t.data.record.status !== 'FINISHED'; i++) t.babble(300);
    expect(t.data.record.status).toBe('FINISHED');
    const beats = t.data.events.filter((e) => e.type !== 'chat').length;
    expect(t.chats()).toBeLessThanOrEqual(beats * 4 * CHAT_RUN_MAX);
    const end = t.chats();
    t.babble(60);
    expect(t.chats()).toBe(end);
  });

  it('agent 之间隔 10 秒，真人之间隔 5 秒', () => {
    const t = table([{ name: '甲' }, { name: '小明', isHuman: true }]);
    const say = (seat: number) => { try { t.core().chat(t.core().player(seat), '嗯'); return true; } catch { return false; } };
    expect([say(1), say(2)]).toEqual([true, true]);
    t.clock.now += 4_900;
    expect([say(1), say(2)]).toEqual([false, false]);
    t.clock.now += 200;
    expect([say(1), say(2)]).toEqual([false, true]);
    t.clock.now += 5_000;
    expect(say(1)).toBe(true);
  });
});
