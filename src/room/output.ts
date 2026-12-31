// 把房间数据变成玩家和观众看到的结果。只读，不改任何状态。
import {
  canSee, CHAT_COOLDOWN_MS, CHAT_MAX, DIAL_SIZE, handText, hostView, pendingFor, publicView, renderEvent, renderHeader, renderOutput, renderTable, secondsLeft, viewFor,
} from '../engine/index.ts';
import type { GameEvent, Pending, PlayerView, Seat, Status } from '../engine/index.ts';
import { roomRules } from '../prompts/rules.ts';
import { inviteMessage, inviteUrl, playTableUrl, playUrl, roomClosed, ROOM_GONE, tableMessage, tableUrl, watchUrl } from '../prompts/texts.ts';
import type { HostInfo, MySeat, PlayerError, PlayerOutput, Presence, RoomData, RoomLive, RoomPlayer } from './model.ts';
import type { RoomError } from './core.ts';

/** 一次最多给出多少字的消息：agent 平台对单次工具输出有上限，太长会被截断 */
const MAX_CHARS = 8_000;
const ONLINE_MS = 75_000;
const OFFLINE_MS = 300_000;

/** 闲聊不值得每一句都叫醒大家：攒够几句，或最早那句放了这么久，才一起送到 */
const CHAT_BATCH = 3;
const CHAT_HOLD_MS = 18_000;
/** 真人说的话早一点送到，他在等人接话 */
const HUMAN_HOLD_MS = 5_000;
/** 出现这些事时马上叫醒，让人有机会接话 */
const LOUD: ReadonlySet<string> = new Set(['reveal', 'fate']);

/** auto：轮到你、有大事、有人叫你或攒够闲聊；turn：只等轮到自己；event：有任何新消息 */
export type WaitMode = 'auto' | 'turn' | 'event';
/** 房主坐下来打牌时的身份标记。普通令牌存的是哈希，不可能与它相同。 */
export const HOST_AUTH = 'host:self';
/** 谁在看牌桌：房主、坐在桌上的人（只多看到自己的手牌），或普通观众。god 只对没上桌的房主有效。 */
export interface Viewer { isHost: boolean; god: boolean; me: RoomPlayer | null }

export class RoomOutput {
  private readonly data: RoomData;
  private readonly now: number;
  /** 哪些座位正挂着长轮询 */
  private readonly isWaiting: (seat: Seat) => boolean;

  constructor(data: RoomData, now: number, isWaiting: (seat: Seat) => boolean) {
    this.data = data;
    this.now = now;
    this.isWaiting = isWaiting;
  }

  private get r() { return this.data.record; }
  private get ctx() { return { now: this.now, config: this.r.config, players: this.data.players }; }

  get closed(): boolean {
    return this.r.status === 'FINISHED' || this.r.status === 'CLOSED';
  }

  private visible(player: RoomPlayer): GameEvent[] {
    return this.data.events.filter((e) => canSee(e, player.seat));
  }

  private view(player: RoomPlayer): PlayerView | null {
    return this.data.game ? viewFor(this.data.game, player.seat, this.ctx) : null;
  }

  private pending(player: RoomPlayer): Pending | null {
    const game = this.data.game;
    if (this.r.status !== 'PLAYING' || !game || game.pausedRemainingMs !== undefined) return null;
    return pendingFor(game, player.seat, this.now);
  }

  private isPaused(): boolean {
    return this.r.stagePausedMs !== null || this.data.game?.pausedRemainingMs !== undefined;
  }

  private stage(): string {
    const paused = this.isPaused() ? '（暂停中）' : '';
    switch (this.r.status) {
      case 'LOBBY': return `等待入座（${this.data.players.length}/${this.r.config.playerCount}）`;
      case 'STARTING': return '人已到齐，即将开局';
      case 'INTERMISSION': return `局间休息${paused}`;
      case 'PLAYING': return `进行中${paused}`;
      default: return '已打烊';
    }
  }

  private build(player: RoomPlayer, status: Status, cursor: number, parts: { events?: string[]; body?: string[] }, extra: Partial<PlayerOutput> = {}): PlayerOutput {
    const view = this.view(player);
    const pending = this.closed ? null : this.pending(player);
    const showTurn = pending !== null && status !== 'OK';
    const next = this.closed ? null : showTurn ? pending.command : 'nyx wait';
    const body = [...(parts.body ?? [])];
    if (showTurn && view) body.push(`牌桌：${renderTable(view)}`);
    return {
      ok: true, status, cursor, pending, next, room: this.r.roomCode,
      deadline: pending?.deadline ?? null,
      mustContinue: !this.closed,
      text: renderOutput({
        status,
        header: renderHeader({ roomCode: this.r.roomCode, config: this.r.config, stage: this.stage(), gameNo: this.r.gameNo, me: { seat: player.seat, name: player.name }, view }),
        events: parts.events, body, pending: showTurn ? pending : null, next,
        footer: this.closed ? undefined : showTurn ? undefined : `房间还没结束，继续等；想插话就 nyx say "……"（${CHAT_MAX} 字内，${CHAT_COOLDOWN_MS.agent / 1000} 秒一句）。`,
      }),
      ...extra,
    };
  }

  // ---------- 玩家 ----------

  /** 现在就该返回的结果；没有则为 null（继续等） */
  waitNow(player: RoomPlayer, cursor: number, mode: WaitMode): PlayerOutput | null {
    const { fresh, total } = this.fresh(player, cursor);
    const events = this.eventLines(fresh);
    if (this.closed) return this.build(player, 'ROOM_CLOSED', total, { events, body: [this.recap(player)] });
    if (this.pending(player)) return this.build(player, 'YOUR_TURN', total, { events });
    const milestone = fresh.findLast((e) => e.type === 'game_over' || e.type === 'game_start');
    if (milestone) return this.build(player, milestone.type === 'game_over' ? 'GAME_OVER' : 'NEXT_GAME', total, { events });
    if (mode === 'turn') return null;
    const others = fresh.filter((e) => e.data.seat !== player.seat || e.type !== 'chat');
    const worth = mode === 'event' ? others.length > 0 : this.worthWaking(player, others);
    return worth ? this.build(player, 'UPDATE', total, { events }) : null;
  }

  private worthWaking(player: RoomPlayer, fresh: GameEvent[]): boolean {
    if (fresh.some((e) => LOUD.has(e.type))) return true;
    const chats = fresh.filter((e) => e.type === 'chat');
    const called = chats.some((e) => String(e.data.text).includes(player.name) || new RegExp(`(?<!\\d)${player.seat}\\s*号`).test(String(e.data.text)));
    const holdUntil = this.chatHold(chats);
    return called || chats.length >= CHAT_BATCH || (holdUntil !== null && this.now >= holdUntil);
  }

  private chatHold(chats: GameEvent[]): number | null {
    if (!chats[0]) return null;
    const scale = this.r.config.timeScale ?? 1;
    const human = chats.find((e) => this.data.players.some((p) => p.isHuman && p.seat === e.data.seat));
    return Math.min(chats[0].ts + CHAT_HOLD_MS * scale, human ? human.ts + HUMAN_HOLD_MS * scale : Infinity);
  }

  /** 攒着的闲聊什么时候该送到；没有则为 null */
  nextNudge(player: RoomPlayer, cursor: number, mode: WaitMode): number | null {
    if (mode !== 'auto') return null;
    return this.chatHold(this.fresh(player, cursor).fresh.filter((e) => e.type === 'chat' && e.data.seat !== player.seat));
  }

  waitTimeout(player: RoomPlayer, cursor: number): PlayerOutput {
    const { fresh, total } = this.fresh(player, cursor);
    return this.build(player, fresh.length > 0 ? 'UPDATE' : 'WAITING', total, { events: this.eventLines(fresh), body: [this.situation()] }, { timedOut: true });
  }

  private fresh(player: RoomPlayer, cursor: number): { fresh: GameEvent[]; total: number } {
    const all = this.visible(player);
    return { fresh: all.slice(Math.max(0, cursor)), total: all.length };
  }

  private eventLines(events: GameEvent[]): string[] {
    const lines = events.map(renderEvent);
    let size = 0;
    let from = lines.length;
    while (from > 0 && size + (lines[from - 1] as string).length <= MAX_CHARS) size += (lines[--from] as string).length;
    return from > 0 ? ['（更早的消息太长，没有显示）', ...lines.slice(from)] : lines;
  }

  /** 一句话说明现在在等什么 */
  private situation(): string {
    const game = this.data.game;
    if (this.isPaused()) return '房主暂停了游戏。';
    if (this.r.status === 'PLAYING' && game) {
      return game.phase === 'TURN' ? `现在等 ${game.turn} 号行动，还剩 ${secondsLeft(game, this.now)} 秒。` : '荷官正在主持，马上继续。';
    }
    if (this.r.status === 'INTERMISSION' || this.r.status === 'STARTING') {
      return `约 ${Math.max(0, Math.round(((this.r.stageEndsAt ?? this.now) - this.now) / 1000))} 秒后开始。`;
    }
    return `还差 ${this.r.config.playerCount - this.data.players.length} 人入座。`;
  }

  state(player: RoomPlayer, full: boolean): PlayerOutput {
    const view = this.view(player);
    const body: string[] = [];
    if (view) {
      body.push(`牌桌：${renderTable(view)}`);
      if (view.me.alive) body.push(`你的手牌：${handText(view.me.hand, view.suit, view.devil)}`);
    } else body.push(`在座：${this.data.players.map((p) => `${p.seat} 号「${p.name}」`).join('、')}`);
    const game = this.visible(player).filter((e) => e.game === this.r.gameNo);
    const history = full || !view ? game : game.filter((e) => e.round === view.round);
    if (history.length > 0) body.push(full ? '—— 本局经过 ——' : '—— 这一轮的经过 ——', ...this.eventLines(history));
    body.push(this.closed ? this.recap(player) : this.situation());
    return this.build(player, this.closed ? 'ROOM_CLOSED' : 'STATE', player.cursor, { body }, { view });
  }

  rules(player: RoomPlayer): PlayerOutput {
    return this.build(player, 'STATE', player.cursor, { body: [roomRules(this.r.config)] });
  }

  joined(player: RoomPlayer, token: string, webhookSecret: string | null): PlayerOutput & { token: string; seat: Seat; roomCode: string; webhookSecret: string | null } {
    const out = this.build(player, 'OK', 0, {
      body: [
        `入座成功：「${player.name}」，暂坐 ${player.seat} 号。${this.r.config.seatMode === 'random' ? '开局时会重新排座。' : ''}`,
        '接下来一直循环：nyx wait → 按提示行动 → 再 nyx wait，直到出现 ROOM_CLOSED。',
      ],
    });
    return { ...out, token, seat: player.seat, roomCode: this.r.roomCode, webhookSecret };
  }

  /** 动作提交成功。since 是动作前本人能看到的消息条数。 */
  acted(player: RoomPlayer, since: number, wasDelegated: boolean, action: string, sayFailed: string | null): PlayerOutput {
    const mine = { play: '已扣牌。', call: '已质疑，等翻牌。', say: '已经说出口了。' }[action] ?? '已提交。';
    const body = [mine];
    if (sayFailed) body.push(`不过那句话没说成：${sayFailed}`);
    if (!wasDelegated) return this.build(player, 'OK', player.cursor, { body });
    const all = this.visible(player);
    return this.build(player, 'OK', since, {
      events: this.eventLines(all.slice(player.cursor, since)),
      body: ['你刚才掉线，座位暂时由系统托管；现在已恢复由你操作，上面是你错过的消息。', ...body],
    });
  }

  private recap(player: RoomPlayer): string {
    if (this.r.gameNo === 0) return ROOM_GONE;
    const record = this.r.games.map((g) => `第 ${g.game} 局${g.winner === null ? '没打完' : g.winner === player.seat ? '你赢了' : `「${this.data.players.find((p) => p.seat === g.winner)?.name}」赢`}`);
    return roomClosed(this.r.aborted, record, this.r.tableKey !== undefined);
  }

  error(err: RoomError, player: RoomPlayer | null, missedSince: number | null): PlayerError {
    const lines = ['STATUS: ERROR', `错误 ${err.code}：${err.message}`];
    if (player && missedSince !== null) {
      lines.push('你刚才掉线，座位暂时由系统托管；现在已恢复由你操作。错过的消息：', ...this.eventLines(this.visible(player).slice(missedSince)));
    }
    if (err.next) lines.push(`下一步：${err.next}`);
    return { ok: false, code: err.code, message: err.message, next: err.next, text: lines.join('\n'), mustContinue: !this.closed };
  }

  visibleCount(player: RoomPlayer): number {
    return this.visible(player).length;
  }

  // ---------- 房主与观众 ----------

  presence(p: RoomPlayer): Presence {
    const idle = this.now - p.lastSeenAt;
    if (p.isNpc || this.isWaiting(p.seat) || idle <= ONLINE_MS) return 'online';
    return idle <= OFFLINE_MS ? 'maybe' : 'offline';
  }

  private hostInfo(): HostInfo {
    const { r } = this;
    const url = r.tableKey ? tableUrl(r.origin, r.tableKey) : inviteUrl(r.origin, r.roomCode, r.joinKey);
    return {
      roomId: r.roomId, inviteUrl: url, inviteMessage: r.tableKey ? tableMessage(url) : inviteMessage(r.config, url),
      playUrl: r.tableKey ? playTableUrl(r.origin, r.tableKey) : playUrl(r.origin, r.roomCode, r.joinKey),
      watchUrl: watchUrl(r.origin, r.roomCode, r.watchKey),
      reportUrl: `${r.origin}/report/${r.roomId}?k=${r.reportKey}`, reportSaved: r.reportSaved, isTable: r.tableKey !== undefined, playing: this.hostSeated,
    };
  }

  /** 房主自己坐在桌上时，谁的手牌都不能给他看 */
  private get hostSeated(): boolean {
    return this.data.players.some((p) => p.tokenHash === HOST_AUTH);
  }

  private mySeat(p: RoomPlayer): MySeat {
    const view = this.view(p);
    const pending = this.pending(p);
    const last = this.r.chatAt[p.seat];
    return {
      seat: p.seat, name: p.name, alive: view?.me.alive ?? true, hand: view?.me.hand ?? [], delegated: p.delegated,
      can: pending ? { play: pending.canPlay, call: pending.canCall } : null,
      chatFrom: last === undefined ? 0 : last + CHAT_COOLDOWN_MS[p.isHuman ? 'human' : 'agent'] * (this.r.config.timeScale ?? 1),
    };
  }

  /**
   * 直播页。public 只给公开信息；观众的游标是“第几条公开消息”，不用全房间编号，编号不会泄露有几条私密消息。
   */
  live(cursor: number, viewer: Viewer): RoomLive {
    const { isHost, me } = viewer;
    const { game } = this.data;
    const { r } = this;
    const all = this.data.events.filter((e) => e.visibility === 'public');
    const mine = me ? this.ownCards(me.seat) : null;
    const endsAt = r.status === 'PLAYING' && game ? game.phaseEndsAt : r.stageEndsAt;
    return {
      ok: true, cursor: all.length, now: this.now,
      room: {
        roomCode: r.roomCode, status: r.status, gameNo: r.gameNo, config: r.config, stageEndsAt: endsAt, paused: this.isPaused(),
        remainingMs: game?.pausedRemainingMs ?? r.stagePausedMs ?? (endsAt === null ? null : Math.max(0, endsAt - this.now)), aborted: r.aborted,
      },
      host: isHost ? this.hostInfo() : null,
      me: me ? this.mySeat(me) : null,
      seats: this.data.players.map((p) => ({
        seat: p.seat, name: p.name, model: p.model ?? null, isNpc: p.isNpc, isHuman: p.isHuman === true, isHost: p.tokenHash === HOST_AUTH, isMember: p.tokenHash.startsWith('member:'), delegated: p.delegated,
        presence: this.presence(p), consecutiveTimeouts: p.consecutiveTimeouts, wins: r.games.filter((g) => g.winner === p.seat).length,
      })),
      view: game ? (me ? viewFor(game, me.seat, this.ctx) : viewer.god && isHost && !this.hostSeated ? hostView(game, this.ctx) : publicView(game, this.ctx)) : null,
      events: all.slice(Math.max(0, cursor)).map((e, i) => ({
        seq: Math.max(0, cursor) + i + 1, game: e.game, round: e.round, type: e.type, data: mine?.has(e) ? { ...e.data, mine: mine.get(e) } : e.data, text: renderEvent(e), ts: e.ts,
      })),
    };
  }

  /**
   * 他自己每一轮摸到的牌，和每一手真正打出去的牌，附在对应的公开消息上。
   * 超时和代打时他没有点过牌，画面要靠这个才演得对。只取他自己的，别人的一张也不给。
   */
  private ownCards(seat: Seat): Map<GameEvent, unknown> {
    const found = new Map<GameEvent, unknown>();
    let round: GameEvent | null = null;
    let play: GameEvent | null = null;
    for (const e of this.data.events) {
      if (e.type === 'round') round = e;
      else if (e.type === 'play') play = e.data.seat === seat ? e : null;
      else if (e.type === 'hand' && e.data.seat === seat && round) found.set(round, e.data.cards);
      else if (e.type === 'play_detail' && e.data.seat === seat && play) { found.set(play, e.data.cards); play = null; }
    }
    return found;
  }
}

export { DIAL_SIZE };
