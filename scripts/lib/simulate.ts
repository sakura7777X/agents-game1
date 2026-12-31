// 不经过网络，直接用房间规则打完整间房，同时检查：会不会卡死、规则对不对、有没有泄露。
import { CHAT_COOLDOWN_MS, KIND_NAME, Rng, verdictOf } from '../../src/engine/index.ts';
import type { Card, GameState, Mode, RoomConfig } from '../../src/engine/index.ts';
import { RoomCore, RoomError } from '../../src/room/core.ts';
import type { RoomData, RoomPlayer } from '../../src/room/model.ts';
import { HOST_AUTH, RoomOutput } from '../../src/room/output.ts';

export interface SimResult { rounds: number; moves: number; chats: number; devils: number; minutes: number; winners: number[]; timeouts: number }

/** 玩家风格：真人里混着会超时的、乱点的和正常的 */
type Style = 'normal' | 'sloppy' | 'silent';

export function simulateRoom(seed: number, mode: Mode, playerCount: number, humans: number, gamesPerRoom = 1): SimResult {
  const rng = new Rng(seed);
  const random32 = () => rng.int(0, 0xffffffff);
  const config: RoomConfig = { mode, playerCount, gamesPerRoom, npcFill: true, autoStart: false, autoDelegate: true, timing: 'normal', seatMode: 'random', lobbyTtlMinutes: 60 };
  const data: RoomData = {
    record: {
      roomCode: 'AAAAAA', roomId: 'x', joinKey: 'j', watchKey: 'w', reportKey: 'r', origin: 'https://x', config, status: 'LOBBY', gameNo: 0, createdAt: 0, startedAt: null,
      finishedAt: null, stageEndsAt: 3_600_000, stagePausedMs: null, aborted: false, reportSaved: false, games: [], npcRng: 0, npcDue: {}, npcChat: [], chatAt: {},
    },
    players: [], events: [], game: null,
  };
  let now = 1_000;
  let moves = 0;
  let timeouts = 0;
  const core = () => new RoomCore(data, now, random32);
  const styles = new Map<string, Style>();
  for (let i = 0; i < humans; i++) {
    // 真人和 agent 混着来；有时房主自己也坐下
    core().addPlayer({ name: `A${i + 1}`, tokenHash: i === 0 && seed % 3 === 0 ? HOST_AUTH : `t${i}`, isHuman: (seed + i) % 3 === 0 });
    styles.set(`A${i + 1}`, rng.pick<Style>(['normal', 'normal', 'sloppy', 'silent']));
  }
  core().start();

  for (let step = 0; ; step++) {
    if (step > 60_000) throw new Error(`种子 ${seed}：走了太多步还没结束`);
    check(data, now, seed);
    if (data.record.status === 'FINISHED') break;
    const actor = turnOf(data);
    const style = actor ? styles.get(actor.name) : undefined;
    if (actor && style && style !== 'silent') {
      now += rng.int(2_000, 20_000);
      const c = core();
      c.runDue();
      try {
        humanMove(c, actor, data.game as GameState, rng, style);
        moves += 1;
      } catch (err) {
        if (!(err instanceof RoomError)) throw err;
        if (style === 'normal' && data.game?.turn === actor.seat && data.game.phase === 'TURN' && err.code !== 'COOLDOWN') throw err;
      }
    } else {
      const next = core().nextAlarm();
      if (next === null) throw new Error(`种子 ${seed}：没有下一次唤醒，会卡死`);
      now = Math.max(now, next);
      core().runDue();
    }
    if (rng.next() < 0.1) {
      const p = rng.pick(data.players.filter((x) => !x.isNpc).concat(data.players.slice(0, 1)));
      try { core().chat(p, `随便说说 ${step}`); } catch (err) { if (!(err instanceof RoomError)) throw err; }
    }
  }
  timeouts = data.players.reduce((n, p) => n + p.totalTimeouts, 0);
  return {
    rounds: data.record.games.reduce((n, g) => n + g.rounds, 0), moves, timeouts,
    chats: data.events.filter((e) => e.type === 'chat').length,
    devils: data.events.filter((e) => e.type === 'reveal' && e.data.verdict === 'devil').length,
    minutes: (now - 1_000) / 60_000, winners: data.record.games.map((g) => g.winner as number),
  };
}

function turnOf(data: RoomData): RoomPlayer | null {
  const g = data.game;
  if (data.record.status !== 'PLAYING' || !g || g.phase !== 'TURN') return null;
  const p = data.players.find((x) => x.seat === g.turn);
  return p && !p.isNpc && !p.delegated ? p : null;
}

function humanMove(core: RoomCore, p: RoomPlayer, g: GameState, rng: Rng, style: Style): void {
  const hand = core.data.game?.hands[p.seat] ?? [];
  const holders = Object.values(g.hands).filter((h) => h.length > 0).length;
  if (style === 'sloppy' && rng.next() < 0.3) {
    core.act(p, { action: 'play', cards: [rng.int(0, 7), rng.int(0, 7)] });
    return;
  }
  if (g.last && (holders === 1 || rng.next() < 0.25)) { core.act(p, { action: 'call', say: '不信' }); return; }
  const devil = hand.findIndex((c) => g.devil && c.mark && c.kind === g.suit) + 1;
  const ids = rng.shuffle(hand.map((_, i) => i + 1).filter((n) => n !== devil));
  core.act(p, { action: 'play', cards: ids.length === 0 ? [devil] : ids.slice(0, rng.int(1, Math.min(3, ids.length))) });
}

/** 每一步都查：牌数守恒、只有该看的人能看到 */
function check(data: RoomData, now: number, seed: number): void {
  const fail = (what: string): never => { throw new Error(`种子 ${seed}：${what}`); };
  const g = data.game;
  if (!g) return;
  const alive = g.seats.filter((s) => g.alive[s]);
  const held = alive.reduce((n, s) => n + (g.hands[s]?.length ?? 0), 0);
  if (g.round > 0 && ['DEAL', 'TURN', 'CALL', 'REVEAL'].includes(g.phase) && held + g.pile !== alive.length * 5) fail('牌数对不上');
  for (const s of g.seats) if ((g.dials[s]?.used ?? 0) > (g.dials[s]?.fate ?? 0)) fail('拨过了全食还活着');

  const out = new RoomOutput(data, now, () => false);
  const watching = { isHost: false, god: false, me: null };
  const pub = JSON.stringify(out.live(0, watching));
  // 公开消息里允许出现牌面的只有翻牌；蚀盘位置只在一局结束时公布
  const open = data.events.filter((e) => e.visibility === 'public' && (e.type === 'reveal' || e.type === 'game_over'));
  const allowed = open.reduce((n, e) => n + (JSON.stringify(e.data).match(/"kind"/g)?.length ?? 0), 0);
  if ((pub.match(/"kind"/g)?.length ?? 0) !== allowed) fail('公开直播里多出了牌面');
  if ((pub.match(/"fate":/g)?.length ?? 0) !== data.events.filter((e) => e.type === 'game_over').length * g.seats.length) fail('蚀盘位置提前泄露');
  if (/"verdict"/.test(JSON.stringify(out.live(0, watching).view))) fail('结果提前泄露');
  // 非房主即使要上帝视角也拿不到
  if (JSON.stringify(out.live(0, { ...watching, god: true }).view) !== JSON.stringify(out.live(0, watching).view)) fail('观众拿到了上帝视角');

  // 坐下来打牌的房主，要了上帝视角也只有自己的手牌
  const boss = data.players.find((p) => p.tokenHash === HOST_AUTH) ?? null;
  const byHost = out.live(0, { isHost: true, god: true, me: boss });
  if (boss && /"hands"|"lastCards"/.test(JSON.stringify(byHost.view))) fail('坐在桌上的房主看到了别人的手牌');
  // 印记只会出现在本轮牌型上
  for (const c of [...Object.values(g.hands).flat(), ...(g.last?.cards ?? [])]) if (c.mark && (!g.devil || c.kind !== g.suit)) fail('不是恶魔牌却带着印');

  for (const p of data.players) {
    const seen = out.live(0, { isHost: false, god: true, me: p });
    if (JSON.stringify(seen.me?.hand) !== JSON.stringify(g.hands[p.seat] ?? [])) fail('网页上自己的手牌不对');
    // 发牌和出牌的消息上附着他自己的牌：这一轮摸到的减去打掉的，必须正好是手里剩下的
    const left: string[] = [];
    const events = seen.events.map((e) => {
      const own = e.data.mine as unknown[] | undefined;
      if (e.type === 'round') left.splice(0, left.length, ...(own ?? []).map((c) => JSON.stringify(c)));
      else if (e.type === 'play' && e.data.seat === p.seat) for (const c of own ?? []) { const i = left.indexOf(JSON.stringify(c)); if (i < 0) fail('说他打出了手里没有的牌'); left.splice(i, 1); }
      else return e;
      return { ...e, data: { ...e.data, mine: null } };
    });
    if (g.alive[p.seat] && g.phase !== 'GAME_OVER' && left.sort().join() !== (g.hands[p.seat] ?? []).map((c) => JSON.stringify(c)).sort().join()) fail('附带的牌和手牌对不上');
    const spare = JSON.stringify({ ...seen, me: null, view: { ...seen.view, me: null }, events });
    if ((spare.match(/"kind"/g)?.length ?? 0) !== allowed) fail('网页上看到了别人的牌');
    const text = out.state(p, false).text;
    const mine = data.events.filter((e) => e.type === 'hand' && e.visibility === `seat:${p.seat}`).length;
    const hands = (text.match(/【仅你可见】你的手牌/g) ?? []).length;
    if (hands > Math.min(1, mine)) fail('看到了别人的发牌');
    if (/实际出的是/.test(text)) fail('看到了扣下的牌');
    const view = out.state(p, false).view;
    if (view && JSON.stringify(view.me.hand) !== JSON.stringify(g.hands[p.seat] ?? [])) fail('手牌不对');
    if (view && /"kind"/.test(JSON.stringify({ ...view, me: null }))) fail('视图里有别人的牌');
  }
  checkEvents(data, fail);
}

let checkedUpTo = new WeakMap<RoomData, number>();
function checkEvents(data: RoomData, fail: (what: string) => never): void {
  for (const e of data.events.slice(checkedUpTo.get(data) ?? 0)) {
    if (e.type === 'reveal') {
      const g = data.game as GameState;
      const cards = e.data.cards as Card[];
      if (verdictOf(cards, g.suit, g.devil) !== e.data.verdict) fail('翻牌结果和牌面不符');
      const queue = e.data.queue as number[];
      const want = e.data.verdict === 'lie' ? [e.data.accused] : e.data.verdict === 'truth' ? [e.data.caller] : g.seats.filter((s) => g.alive[s] && s !== e.data.accused);
      if ([...queue].sort().join() !== [...want as number[]].sort().join()) fail('受罚的人不对');
      if (!e.text.includes(KIND_NAME[(cards[0] as Card).kind])) fail('翻牌文字不对');
    }
    if (e.type === 'chat') {
      const last = data.events.findLast((x) => x.type === 'chat' && x.data.seat === e.data.seat && x.seq < e.seq && x.data.name === e.data.name);
      if (last && e.ts - last.ts < CHAT_COOLDOWN_MS[data.players.find((p) => p.name === e.data.name)?.isHuman ? 'human' : 'agent']) fail('说话太密');
    }
  }
  checkedUpTo.set(data, data.events.length);
}
