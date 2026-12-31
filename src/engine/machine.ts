// 纯规则：给一个局面和一个输入，算出新局面和要公布的消息。不碰网络、存储和时钟。
import {
  cardName, DEVIL_MIN_ALIVE, DIAL_SIZE, GRACE_MS, HAND_SIZE, isDevil, isTrue, KIND_NAME, MAX_PLAY, PACE_MS, scaled, SUIT_COPIES, SUITS, TIMING_SECONDS,
} from './constants.ts';
import { Rng } from './rng.ts';
import type { Card, EngineEvent, ErrorCode, EventType, GameState, Input, Move, Phase, ReduceCtx, ReduceResult, Seat, Suit, Verdict, Visibility } from './types.ts';

/** 20 张：日、星、月各 6 张，加 Nyx 和 Hemera。恶魔牌生效的那一轮，本轮牌型里有一张带恶魔印。 */
export function buildDeck(devil: Suit | null): Card[] {
  const suits = SUITS.flatMap((kind) => Array.from({ length: SUIT_COPIES }, (_, i): Card => (kind === devil && i === 0 ? { kind, mark: true } : { kind })));
  return [...suits, { kind: 'nyx' }, { kind: 'hemera' }];
}

export function setupGame(seats: Seat[], seed: number, gameNo: number, ctx: ReduceCtx): ReduceResult {
  const rng = new Rng(seed);
  const order = [...seats].sort((a, b) => a - b);
  const state: GameState = {
    gameNo, rngState: 0, seats: order,
    alive: Object.fromEntries(order.map((s) => [s, true])),
    dials: Object.fromEntries(order.map((s) => [s, { fate: rng.int(1, DIAL_SIZE), used: 0 }])),
    round: 0, move: 0, suit: 'sun', devil: false, hands: {}, phase: 'DEAL', phaseEndsAt: 0, turn: null, last: null, pile: 0, queue: [], fallen: [],
  };
  const starter = rng.pick(order);
  state.rngState = rng.state;
  const run = new Run(state, ctx);
  run.emit('game_start', 'public', { game: gameNo, seats: order },
    `【荷官】第 ${gameNo} 局开始。每人面前一面蚀盘，六个月亮里有一个会全食。`);
  run.deal(starter);
  return run.done();
}

export function reduce(prev: GameState, input: Input, ctx: ReduceCtx): ReduceResult {
  const fail = (code: ErrorCode, message: string): ReduceResult => ({ state: prev, events: [], timeouts: [], error: { code, message } });
  const run = new Run(structuredClone(prev), ctx);
  if (input.kind === 'tick') {
    run.tick();
    return run.done();
  }
  if (prev.pausedRemainingMs !== undefined) return fail('PAUSED', '房主暂停了游戏，请继续等待');
  if (prev.alive[input.seat] !== true) return fail('DEAD', '你已经出局，不能再出牌，但还可以在牌桌上说话');
  if (prev.phase !== 'TURN') return fail('WRONG_PHASE', '现在不是出牌的时候，请继续等待');
  if (prev.turn !== input.seat) return fail('NOT_YOUR_TURN', `现在轮到 ${prev.turn} 号，请继续等待`);
  const problem = checkMove(prev, input.seat, input.act);
  if (problem) return fail(...problem);
  run.move(input.seat, input.act);
  return run.done();
}

/** 只剩一个人手里有牌时，他必须质疑上一手 */
export const mustCall = (s: GameState): boolean => s.last !== null && s.seats.filter((x) => (s.hands[x]?.length ?? 0) > 0).length === 1;

function checkMove(s: GameState, seat: Seat, act: Move): [ErrorCode, string] | null {
  const hand = s.hands[seat] ?? [];
  if (act.action === 'call') return s.last ? null : ['CANNOT_CALL', '这一轮还没有人出过牌，没有可以质疑的对象，请先出牌'];
  if (mustCall(s)) return ['MUST_CALL', '只剩你手里还有牌，这一手只能质疑'];
  const picks = act.cards;
  if (picks.length < 1 || picks.length > MAX_PLAY) return ['BAD_CARDS', `每次要出 1–${MAX_PLAY} 张牌`];
  if (new Set(picks).size !== picks.length) return ['BAD_CARDS', '同一张牌写了两次'];
  const bad = picks.find((n) => !Number.isInteger(n) || n < 1 || n > hand.length);
  if (bad !== undefined) return ['BAD_CARDS', `你没有第 ${bad} 张牌，手牌编号是 1–${hand.length}`];
  if (picks.length > 1 && picks.some((n) => isDevil(hand[n - 1] as Card, s.suit, s.devil))) return ['BAD_CARDS', '恶魔牌只能单独出，不能和别的牌一起出'];
  return null;
}

export function nextAlive(s: GameState, from: Seat, ok: (seat: Seat) => boolean = (x) => s.alive[x] === true): Seat {
  const start = s.seats.indexOf(from);
  for (let i = 1; i <= s.seats.length; i++) {
    const seat = s.seats[(start + i) % s.seats.length] as Seat;
    if (ok(seat)) return seat;
  }
  throw new Error('没有符合条件的座位');
}

export function verdictOf(cards: readonly Card[], suit: Suit, devil: boolean): Verdict {
  if (cards.some((c) => isDevil(c, suit, devil))) return 'devil';
  return cards.every((c) => isTrue(c, suit)) ? 'truth' : 'lie';
}

/** 一次推进：就地修改复制出来的局面，并收集消息 */
class Run {
  private readonly events: EngineEvent[] = [];
  private readonly timeouts: Seat[] = [];
  private readonly s: GameState;
  private readonly ctx: ReduceCtx;

  constructor(s: GameState, ctx: ReduceCtx) {
    this.s = s;
    this.ctx = ctx;
  }

  done(): ReduceResult {
    return { state: this.s, events: this.events, timeouts: this.timeouts };
  }

  emit(type: EventType, visibility: Visibility, data: Record<string, unknown>, text: string): void {
    this.events.push({ game: this.s.gameNo, round: this.s.round, phase: this.s.phase, type, visibility, data, text });
  }

  private name(seat: Seat): string {
    return `${seat} 号「${this.ctx.players.find((p) => p.seat === seat)?.name ?? ''}」`;
  }

  private enter(phase: Phase, ms: number): void {
    this.s.phase = phase;
    this.s.phaseEndsAt = this.ctx.now + scaled(this.ctx.config, ms);
  }

  // ---------- 发牌 ----------

  deal(starter: Seat): void {
    const { s } = this;
    const rng = new Rng(s.rngState);
    const alive = s.seats.filter((x) => s.alive[x]);
    s.round += 1;
    s.suit = rng.pick(SUITS);
    s.devil = this.ctx.config.mode === 'devil' && alive.length >= DEVIL_MIN_ALIVE;
    const deck = rng.shuffle(buildDeck(s.devil ? s.suit : null));
    s.rngState = rng.state;
    s.hands = Object.fromEntries(alive.map((seat, i) => [seat, deck.slice(i * HAND_SIZE, (i + 1) * HAND_SIZE)]));
    s.last = null;
    s.pile = 0;
    s.queue = [];
    delete s.call;
    s.turn = starter;
    this.enter('DEAL', PACE_MS.DEAL);
    this.emit('round', 'public', { round: s.round, suit: s.suit, starter, devil: s.devil, alive },
      `【荷官】第 ${s.round} 轮，牌型是「${KIND_NAME[s.suit]}」，每人 5 张，${starter} 号先出。${s.devil ? '恶魔牌就在某个人手里，或者还在牌堆里。' : ''}`);
    for (const seat of alive) {
      const hand = s.hands[seat] as Card[];
      this.emit('hand', `seat:${seat}`, { seat, cards: hand }, `【仅你可见】你的手牌：${handText(hand, s.suit, s.devil)}`);
    }
  }

  // ---------- 出牌与质疑 ----------

  move(seat: Seat, act: Move): void {
    if (act.action === 'call') this.callLiar(seat);
    else this.play(seat, act.cards);
  }

  private play(seat: Seat, picks: number[]): void {
    const { s } = this;
    const hand = s.hands[seat] as Card[];
    const cards = picks.map((n) => hand[n - 1] as Card);
    s.hands[seat] = hand.filter((_, i) => !picks.includes(i + 1));
    s.last = { seat, cards };
    s.pile += cards.length;
    s.move += 1;
    const left = (s.hands[seat] as Card[]).length;
    this.emit('play', 'public', { seat, count: cards.length, left, pile: s.pile }, `${this.name(seat)}扣下 ${cards.length} 张，声称都是「${KIND_NAME[s.suit]}」，手里还剩 ${left} 张。`);
    this.emit('play_detail', 'host', { seat, cards, verdict: verdictOf(cards, s.suit, s.devil) }, `（${seat} 号实际出的是：${cards.map((c) => cardName(c, s.suit, s.devil)).join('、')}）`);
    s.turn = nextAlive(s, seat, (x) => (s.hands[x]?.length ?? 0) > 0);
    this.enter('TURN', TIMING_SECONDS[this.ctx.config.timing] * 1000);
  }

  private callLiar(caller: Seat): void {
    const { s } = this;
    const { seat: accused, cards } = s.last as NonNullable<GameState['last']>;
    s.call = { caller, accused, verdict: verdictOf(cards, s.suit, s.devil) };
    s.move += 1;
    s.turn = null;
    this.enter('CALL', PACE_MS.CALL);
    this.emit('call', 'public', { caller, accused, count: cards.length }, `${this.name(caller)}质疑 ${this.name(accused)}：你在说谎！`);
  }

  private reveal(): void {
    const { s } = this;
    const { caller, accused, verdict } = s.call as NonNullable<GameState['call']>;
    const { cards } = s.last as NonNullable<GameState['last']>;
    s.queue = verdict === 'lie' ? [accused] : verdict === 'truth' ? [caller] : this.othersFrom(accused);
    this.enter('REVEAL', PACE_MS.REVEAL);
    const shown = cards.map((c) => cardName(c, s.suit, s.devil)).join('、');
    const outcome = {
      lie: `${accused} 号说谎被抓，要拨动蚀盘。`,
      truth: `全是真的！${caller} 号质疑错了，要拨动蚀盘。`,
      devil: `恶魔牌！除了 ${accused} 号，其他还活着的人（${s.queue.map((x) => `${x} 号`).join('、')}）都要拨动蚀盘。`,
    }[verdict];
    this.emit('reveal', 'public', { caller, accused, cards, verdict, queue: s.queue }, `【荷官】翻开 ${accused} 号的牌：${shown}。${outcome}`);
  }

  /** 从 from 的下家开始，绕一圈，不含他自己 */
  private othersFrom(from: Seat): Seat[] {
    const { s } = this;
    const out: Seat[] = [];
    for (let seat = nextAlive(s, from); seat !== from; seat = nextAlive(s, seat)) out.push(seat);
    return out;
  }

  // ---------- 蚀盘 ----------

  private face(): void {
    const { s } = this;
    const seat = s.queue[0] as Seat;
    const { used } = s.dials[seat] as GameState['dials'][number];
    this.enter('FACE', PACE_MS.FACE);
    this.emit('face', 'public', { seat, slot: used + 1 }, `【荷官】${this.name(seat)}拨动蚀盘，第 ${used + 1} 个月亮……`);
  }

  private fate(): void {
    const { s } = this;
    const seat = s.queue.shift() as Seat;
    const dial = s.dials[seat] as GameState['dials'][number];
    dial.used += 1;
    const eclipsed = dial.used === dial.fate;
    if (eclipsed) {
      s.alive[seat] = false;
      s.hands[seat] = [];
      s.fallen.push(seat);
    }
    this.enter('FATE', PACE_MS.FATE);
    this.emit('fate', 'public', { seat, slot: dial.used, eclipsed }, eclipsed
      ? `【荷官】月全食。${this.name(seat)}被黑夜带走，出局。`
      : `【荷官】月光还在。${this.name(seat)}活了下来，下次是 ${DIAL_SIZE - dial.used} 选 1。`);
  }

  private afterFate(): void {
    const { s } = this;
    if (s.queue.length > 0) return this.face();
    const alive = s.seats.filter((x) => s.alive[x]);
    if (alive.length === 1) return this.finish(alive[0] as Seat);
    const { caller, accused, verdict } = s.call as NonNullable<GameState['call']>;
    // 说谎被抓的人先出；其他情况由质疑的人先出；先出的人已出局就轮到下一位
    const first = verdict === 'lie' ? accused : caller;
    this.deal(s.alive[first] ? first : nextAlive(s, first));
  }

  private finish(winner: Seat): void {
    const { s } = this;
    s.result = { winner, endedAt: this.ctx.now };
    s.phase = 'GAME_OVER';
    s.phaseEndsAt = this.ctx.now;
    s.turn = null;
    const fates = s.seats.map((x) => `${x} 号在第 ${s.dials[x]?.fate} 个`).join('，');
    this.emit('game_over', 'public', { winner, fallen: s.fallen, dials: s.dials }, `【荷官】第 ${s.gameNo} 局结束，${this.name(winner)}活到了天亮，获胜！蚀盘揭晓，全食的月亮：${fates}。`);
  }

  // ---------- 时间 ----------

  tick(): void {
    const { s, ctx } = this;
    if (s.result || s.pausedRemainingMs !== undefined) return;
    const grace = s.phase === 'TURN' ? scaled(ctx.config, GRACE_MS) : 0;
    if (ctx.now < s.phaseEndsAt + grace) return;
    switch (s.phase) {
      case 'DEAL': return this.enter('TURN', TIMING_SECONDS[ctx.config.timing] * 1000);
      case 'TURN': return this.timeout();
      case 'CALL': return this.reveal();
      case 'REVEAL': return this.face();
      case 'FACE': return this.fate();
      case 'FATE': return this.afterFate();
      default:
    }
  }

  /** 超时：能出就随机扣一张，只能质疑就质疑。随机是为了不向别人透露手牌。 */
  private timeout(): void {
    const { s } = this;
    const seat = s.turn as Seat;
    this.timeouts.push(seat);
    const forced = mustCall(s);
    this.emit('timeout', 'public', { seat }, `【荷官】${this.name(seat)}想得太久，系统代为${forced ? '质疑' : '随机扣下一张牌'}。`);
    if (forced) return this.callLiar(seat);
    const rng = new Rng(s.rngState);
    const pick = rng.int(1, (s.hands[seat] as Card[]).length);
    s.rngState = rng.state;
    this.play(seat, [pick]);
  }
}

export function handText(hand: readonly Card[], suit: Suit, devil: boolean): string {
  return hand.map((c, i) => `${i + 1}.${cardName(c, suit, devil)}`).join('  ') || '（没有牌了）';
}
