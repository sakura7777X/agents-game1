// 房间的全部业务规则：入座、开局、推进、聊天、托管、局间、关房。
// 纯同步、不碰存储和网络；需要对外做的事放进 effects，由 RoomDO 在写库之后执行。
import {
  charCount, CHAT_COOLDOWN_MS, CHAT_MAX, CHAT_RUN_MAX, CHAT_TAG, CLOSE_DELAY_MS, DELEGATE_TIMEOUTS, extendPhase, INTERMISSION_MS, MODE_NAME, nextWakeAt, NPC_DELAY_MS,
  NPC_LINES, npcDecide, pauseGame, reduce, resumeGame, Rng, sanitizeInline, scaled, setupGame, skipPhase, START_COUNTDOWN_MS, TEMPERS, WARN_TIMEOUTS,
} from '../engine/index.ts';
import type { Action, EngineEvent, ErrorCode, GameState, Mood, ReduceCtx, ReduceResult, Seat } from '../engine/index.ts';
import type { Effect, RoomData, RoomPlayer } from './model.ts';

export class RoomError extends Error {
  readonly code: ErrorCode;
  readonly next: string | null;
  constructor(code: ErrorCode, message: string, next: string | null = 'nyx wait') {
    super(message);
    this.code = code;
    this.next = next;
  }
}

/** 每次有戏的时刻，NPC 开口的机会 */
const NPC_TALK: Record<Mood, number> = { play: 0.13, call: 0.3, lie: 0.4, truth: 0.4, devil: 0.7, survive: 0.35, fall: 0.5, round: 0.18 };

export class RoomCore {
  readonly data: RoomData;
  readonly now: number;
  readonly effects: Effect[] = [];
  private readonly random32: () => number;

  constructor(data: RoomData, now: number, random32: () => number) {
    this.data = data;
    this.now = now;
    this.random32 = random32;
  }

  private get r() { return this.data.record; }
  private get ctx(): ReduceCtx { return { now: this.now, config: this.r.config, players: this.data.players }; }

  // ---------- 大厅 ----------

  addPlayer(info: { name: string; model?: string; tokenHash: string; notifyUrl?: string; webhookSecret?: string; isHuman?: boolean }): RoomPlayer {
    if (this.r.status !== 'LOBBY') throw new RoomError('JOIN_CLOSED', '这个房间已经开局或正在开局，不能再入座', null);
    if (this.data.players.length >= this.r.config.playerCount) throw new RoomError('ROOM_FULL', '房间已满', null);
    const lower = info.name.toLowerCase();
    if (this.data.players.some((p) => p.name.toLowerCase() === lower)) {
      throw new RoomError('NAME_TAKEN', `名字“${info.name}”已有人用了，请换一个名字再入座`, null);
    }
    const player = this.seatPlayer({ ...info, isNpc: false });
    this.say(`【荷官】「${player.name}」${player.isHuman ? '（真人）' : ''}入座，当前 ${this.data.players.length}/${this.r.config.playerCount} 人。`);
    if (this.isFull() && this.r.config.autoStart) this.beginCountdown();
    this.effects.push({ kind: 'index' });
    return player;
  }

  private seatPlayer(info: Pick<RoomPlayer, 'name' | 'tokenHash' | 'isNpc'> & Partial<RoomPlayer>): RoomPlayer {
    const taken = new Set(this.data.players.map((p) => p.seat));
    let seat = 1;
    while (taken.has(seat)) seat += 1;
    const player: RoomPlayer = {
      delegated: false, lastSeenAt: this.now, consecutiveTimeouts: 0,
      cursor: 0, totalTimeouts: 0, everDelegated: false,
      ...info, seat,
    };
    this.data.players.push(player);
    this.data.players.sort((a, b) => a.seat - b.seat);
    return player;
  }

  kick(seat: Seat): void {
    if (this.r.status !== 'LOBBY' && this.r.status !== 'STARTING') throw new RoomError('WRONG_PHASE', '只有开局前可以踢人');
    this.vacate(this.player(seat), (name) => `房主请「${name}」离座`);
  }

  /** 自己离开：开局前空出座位，开局后由电脑接着打 */
  leave(player: RoomPlayer): void {
    if (this.r.status === 'LOBBY' || this.r.status === 'STARTING') return this.vacate(player, (name) => `「${name}」离座`);
    if (this.r.status !== 'PLAYING' && this.r.status !== 'INTERMISSION') throw new RoomError('ROOM_CLOSED', '牌桌已经打烊了', null);
    if (!player.delegated) this.setDelegated(player.seat, true);
  }

  /** 回来接着自己打 */
  comeBack(player: RoomPlayer): void {
    if (!player.delegated) return;
    this.setDelegated(player.seat, false);
    player.lastSeenAt = this.now;
  }

  private vacate(player: RoomPlayer, why: (name: string) => string): void {
    const { seat } = player;
    this.data.players.splice(this.data.players.indexOf(player), 1);
    delete this.r.chatAt[seat];
    delete this.r.chatRun?.[seat];
    if (this.r.status === 'STARTING') {
      this.r.status = 'LOBBY';
      this.r.stageEndsAt = this.r.createdAt + this.r.config.lobbyTtlMinutes * 60_000;
    }
    this.say(`【荷官】${why(player.name)}，当前 ${this.data.players.length}/${this.r.config.playerCount} 人。`);
    this.effects.push({ kind: 'index' });
  }

  private isFull(): boolean {
    return this.data.players.length === this.r.config.playerCount;
  }

  private beginCountdown(): void {
    this.r.status = 'STARTING';
    this.r.stageEndsAt = this.now + scaled(this.r.config, START_COUNTDOWN_MS);
    this.say(`【荷官】人已到齐，${START_COUNTDOWN_MS / 1000} 秒后开局。`);
  }

  /** 房主点“立即开局” */
  start(): void {
    if (this.r.status !== 'LOBBY' && this.r.status !== 'STARTING') throw new RoomError('WRONG_PHASE', '已经开局了');
    const missing = this.r.config.playerCount - this.data.players.length;
    if (missing > 0 && !this.r.config.npcFill) throw new RoomError('WRONG_PHASE', `还差 ${missing} 人；没有勾选 NPC 补齐，不能开局`);
    for (let i = 0; i < missing; i++) this.seatNpc();
    this.startRoom();
  }

  private seatNpc(): void {
    const names = new Set(this.data.players.map((p) => p.name.toLowerCase()));
    const name = [...TEMPERS.map((x) => x.name), ...TEMPERS.map((x) => `${x.name}二号`)].find((x) => !names.has(x)) as string;
    this.seatPlayer({ name, tokenHash: '', isNpc: true });
  }

  private startRoom(): void {
    if (this.r.config.seatMode === 'random') this.shuffleSeats();
    this.r.startedAt = this.now;
    this.r.npcRng = this.random32();
    const list = this.data.players.map((p) => `${p.seat} 号「${p.name}」${p.isHuman ? '（真人）' : ''}`).join('、');
    this.say(`【荷官】座位：${list}。按号码顺序轮流。`);
    this.startGame();
    this.effects.push({ kind: 'telegram', text: `🌘 蚀夜 ${this.r.roomCode} 开局了：${MODE_NAME[this.r.config.mode]}，${this.r.config.playerCount} 人，共 ${this.r.config.gamesPerRoom} 局。` });
  }

  private shuffleSeats(): void {
    const seats = new Rng(this.random32()).shuffle(this.data.players.map((p) => p.seat));
    const chatAt = { ...this.r.chatAt };
    this.r.chatAt = {};
    this.r.chatRun = {};
    this.data.players.forEach((p, i) => {
      const last = chatAt[p.seat];
      p.seat = seats[i] as Seat;
      if (last !== undefined) this.r.chatAt[p.seat] = last;
    });
    // 大厅里说过的话跟着人走，别让观众看到气泡跳到别人头上
    this.data.players.sort((a, b) => a.seat - b.seat);
  }

  // ---------- 对局 ----------

  private startGame(): void {
    this.r.gameNo += 1;
    this.r.status = 'PLAYING';
    this.r.stageEndsAt = null;
    this.r.npcDue = {};
    this.r.npcChat = [];
    this.r.games.push({ game: this.r.gameNo, startedAt: this.now, endedAt: null, rounds: 1, winner: null });
    this.apply(setupGame(this.data.players.map((p) => p.seat), this.random32(), this.r.gameNo, this.ctx), true);
    this.effects.push({ kind: 'index' });
  }

  /** 接受引擎的一次结果。countTimeouts=false 用于房主主动跳过，不算玩家超时。 */
  private apply(result: ReduceResult, countTimeouts: boolean): void {
    this.data.game = result.state;
    this.emit(result.events);
    const summary = this.r.games.at(-1);
    if (summary) summary.rounds = result.state.round;
    if (countTimeouts) for (const seat of result.timeouts) this.noteTimeout(this.player(seat));
    for (const e of result.events) this.npcReact(e);
    if (result.state.result) this.onGameOver(result.state);
    else this.scheduleNpcs(result.state);
  }

  private onGameOver(state: GameState): void {
    const summary = this.r.games.at(-1);
    if (!state.result || !summary) return;
    summary.endedAt = this.now;
    summary.winner = state.result.winner;
    this.r.npcDue = {};
    this.effects.push({ kind: 'telegram', text: `蚀夜 ${this.r.roomCode} 第 ${this.r.gameNo}/${this.r.config.gamesPerRoom} 局结束，「${this.player(state.result.winner).name}」获胜。` });
    if (this.r.gameNo >= this.r.config.gamesPerRoom) return this.finish(false);
    this.r.status = 'INTERMISSION';
    this.r.stageEndsAt = this.now + scaled(this.r.config, INTERMISSION_MS);
    this.say(`【荷官】第 ${this.r.gameNo + 1} 局 ${INTERMISSION_MS / 1000} 秒后开始，蚀盘全部重置，出局的人也回来。趁现在聊两句吧。`);
    this.effects.push({ kind: 'index' });
  }

  private finish(aborted: boolean): void {
    this.r.status = 'FINISHED';
    this.r.aborted = aborted;
    this.r.finishedAt = this.now;
    this.r.stagePausedMs = null;
    this.r.stageEndsAt = this.now + scaled(this.r.config, CLOSE_DELAY_MS);
    this.r.npcDue = {};
    this.r.npcChat = [];
    this.say(aborted ? '【荷官】房主提前结束了房间。' : `【荷官】全部 ${this.r.config.gamesPerRoom} 局结束，牌桌打烊。`);
    this.effects.push({ kind: 'save_report' });
  }

  /** 玩家动作。返回附带的那句话没说成的原因（出牌本身已经成功）。 */
  act(player: RoomPlayer, action: Action): string | null {
    if (action.action === 'say') {
      if (player.delegated) this.undelegate(player);
      this.chat(player, action.text);
      return null;
    }
    if (this.r.status === 'LOBBY' || this.r.status === 'STARTING') throw new RoomError('WRONG_PHASE', '还没开局，请先等待');
    if (this.r.status === 'INTERMISSION' || !this.data.game) throw new RoomError('WRONG_PHASE', '现在是局间休息，请等下一局开始');
    if (player.delegated) this.undelegate(player);
    this.runDue();
    // 截止时间刚好到点时，上面的推进可能已经结束了本局
    if (!this.data.game || this.r.status !== 'PLAYING') throw new RoomError('WRONG_PHASE', '本局刚刚结束，请继续等待');
    const result = reduce(this.data.game, { kind: 'action', seat: player.seat, act: action }, this.ctx);
    if (result.error) throw new RoomError(result.error.code, result.error.message);
    player.consecutiveTimeouts = 0;
    this.apply(result, true);
    if (!action.say) return null;
    try {
      this.chat(player, action.say);
      return null;
    } catch (err) {
      if (err instanceof RoomError) return err.message;
      throw err;
    }
  }

  // ---------- 聊天 ----------

  chat(player: RoomPlayer, raw: string): void {
    if (this.r.status === 'FINISHED' || this.r.status === 'CLOSED') throw new RoomError('ROOM_CLOSED', '牌桌已经打烊了', null);
    const text = sanitizeInline(raw);
    const size = charCount(text);
    if (size === 0) throw new RoomError('BAD_REQUEST', '要说的话是空的');
    if (size > CHAT_MAX) throw new RoomError('TOO_LONG', `一句最多 ${CHAT_MAX} 个字，你写了 ${size} 个，请缩短`);
    const last = this.r.chatAt[player.seat];
    const gap = CHAT_COOLDOWN_MS[player.isHuman ? 'human' : 'agent'];
    const cooldown = scaled(this.r.config, gap);
    if (last !== undefined && this.now - last < cooldown) {
      throw new RoomError('COOLDOWN', `话说得太密了，每 ${gap / 1000} 秒一句，还要等 ${Math.ceil((cooldown - (this.now - last)) / 1000)} 秒`);
    }
    // 真人开口算新的话头；agent 之间互相接话，说满几句就得等牌局有动静
    const run = player.isHuman ? 0 : this.r.chatRun?.[player.seat] ?? 0;
    if (run >= CHAT_RUN_MAX) {
      throw new RoomError('COOLDOWN', `你已经连说 ${CHAT_RUN_MAX} 句了，先歇一歇：等有人出牌、质疑，或真人开口，才能接着说`);
    }
    this.r.chatRun = player.isHuman ? {} : { ...this.r.chatRun, [player.seat]: run + 1 };
    this.r.chatAt[player.seat] = this.now;
    this.emit([{
      ...this.stamp(), type: 'chat', visibility: 'public', data: { seat: player.seat, name: player.name, text },
      text: `${CHAT_TAG}${player.seat} 号「${player.name}」：${text}`,
    }]);
  }

  /** NPC 只对公开发生的事接话，内容和手牌无关 */
  private npcReact(e: EngineEvent): void {
    const actor = e.data.seat as Seat | undefined;
    const mood: Mood | null = e.type === 'play' || e.type === 'call' || e.type === 'round' ? e.type
      : e.type === 'reveal' ? (e.data.verdict as Mood)
      : e.type === 'fate' ? (e.data.eclipsed ? 'fall' : 'survive') : null;
    if (!mood) return;
    const rng = new Rng(this.r.npcRng);
    const speakers = this.data.players.filter((p) => p.isNpc && p.seat !== actor && this.data.game?.alive[p.seat] !== false
      && !this.r.npcChat.some((x) => x.seat === p.seat));
    if (speakers.length > 0 && rng.next() < NPC_TALK[mood]) {
      const used = new Set(this.data.events.slice(-60).filter((x) => x.type === 'chat').map((x) => x.data.text));
      const lines = NPC_LINES[mood].filter((x) => !used.has(x));
      if (lines.length > 0) this.r.npcChat.push({ seat: rng.pick(speakers).seat, at: this.now + scaled(this.r.config, rng.int(1_200, 3_600)), text: rng.pick(lines) });
    }
    this.r.npcRng = rng.state;
  }

  private runNpcChat(): boolean {
    const i = this.r.npcChat.findIndex((x) => x.at <= this.now);
    if (i < 0) return false;
    const [line] = this.r.npcChat.splice(i, 1);
    const player = this.data.players.find((p) => p.seat === line?.seat);
    if (!line || !player) return true;
    try {
      this.chat(player, line.text);
    } catch (err) {
      if (!(err instanceof RoomError)) throw err;
    }
    return true;
  }

  // ---------- 时间推进 ----------

  /** 处理所有已经到点的事 */
  runDue(): void {
    for (let guard = 0; guard < 500; guard++) {
      if (!this.runOne()) return;
    }
    throw new Error('推进次数过多，疑似死循环');
  }

  private runOne(): boolean {
    const due = this.r.stageEndsAt !== null && this.now >= this.r.stageEndsAt;
    switch (this.r.status) {
      case 'LOBBY':
        if (!due) return false;
        this.r.status = 'CLOSED';
        this.say('【荷官】等待太久没有开局，房间已关闭。');
        this.effects.push({ kind: 'destroy' });
        return false;
      case 'STARTING':
        if (!due) return false;
        this.startRoom();
        return true;
      case 'INTERMISSION':
        if (this.r.stagePausedMs === null && this.runNpcChat()) return true;
        if (!due) return false;
        this.startGame();
        return true;
      case 'FINISHED':
        if (!due) return false;
        if (this.r.reportSaved) this.effects.push({ kind: 'destroy' });
        else this.retryReport();
        return false;
      case 'PLAYING':
        if (this.data.game?.pausedRemainingMs !== undefined) return false;
        return this.runNpc() || this.runNpcChat() || this.runClock();
      default:
        return false;
    }
  }

  private retryReport(): void {
    this.r.stageEndsAt = this.now + 30_000;
    this.effects.push({ kind: 'save_report' });
  }

  private runClock(): boolean {
    const game = this.data.game;
    if (!game) return false;
    const result = reduce(game, { kind: 'tick' }, this.ctx);
    const next = result.state;
    const moved = result.events.length > 0 || next.phase !== game.phase || next.phaseEndsAt !== game.phaseEndsAt;
    if (moved) this.apply(result, true);
    return moved;
  }

  // ---------- NPC 与托管 ----------

  private isBot(p: RoomPlayer): boolean {
    return p.isNpc || p.delegated;
  }

  private scheduleNpcs(game: GameState): void {
    const rng = new Rng(this.r.npcRng);
    for (const p of this.data.players) {
      if (!this.isBot(p) || game.phase !== 'TURN' || game.turn !== p.seat) delete this.r.npcDue[p.seat];
      else this.r.npcDue[p.seat] ??= this.now + scaled(this.r.config, rng.int(NPC_DELAY_MS.min, NPC_DELAY_MS.max));
    }
    this.r.npcRng = rng.state;
  }

  private runNpc(): boolean {
    const game = this.data.game;
    if (!game) return false;
    const next = Object.entries(this.r.npcDue).find(([, at]) => at <= this.now);
    if (!next) return false;
    const seat = Number(next[0]);
    delete this.r.npcDue[seat];
    const rng = new Rng(this.r.npcRng);
    const move = npcDecide(game, seat, rng, TEMPERS.find((x) => this.player(seat).isNpc && this.player(seat).name.startsWith(x.name))?.temper);
    this.r.npcRng = rng.state;
    if (!move) return true;
    const result = reduce(game, { kind: 'action', seat, act: move }, this.ctx);
    if (result.error) throw new Error(`NPC ${seat} 号的动作被拒绝：${result.error.message}`);
    this.apply(result, true);
    return true;
  }

  private noteTimeout(p: RoomPlayer): void {
    if (this.isBot(p)) return;
    p.totalTimeouts += 1;
    p.consecutiveTimeouts += 1;
    if (p.consecutiveTimeouts === WARN_TIMEOUTS) {
      this.effects.push({ kind: 'telegram', text: `⚠️ 蚀夜 ${this.r.roomCode}：${p.seat} 号「${p.name}」连续 ${WARN_TIMEOUTS} 次超时，可能掉线了。` });
    }
    if (p.consecutiveTimeouts >= DELEGATE_TIMEOUTS && this.r.config.autoDelegate) this.delegate(p);
  }

  private delegate(p: RoomPlayer): void {
    p.delegated = true;
    p.everDelegated = true;
    this.noteDelegation(p.seat, true);
  }

  private undelegate(p: RoomPlayer): void {
    p.delegated = false;
    p.consecutiveTimeouts = 0;
    delete this.r.npcDue[p.seat];
    this.noteDelegation(p.seat, false);
  }

  private noteDelegation(seat: Seat, on: boolean): void {
    this.emit([{
      ...this.stamp(), type: 'delegate', visibility: 'public', data: { seat, on },
      text: on ? `【荷官】${seat} 号暂时由系统托管。` : `【荷官】${seat} 号回来了，恢复自己操作。`,
    }]);
  }

  // ---------- 房主操作 ----------

  pause(): void {
    if (this.r.status === 'INTERMISSION' && this.r.stageEndsAt !== null) {
      this.r.stagePausedMs = this.r.stageEndsAt - this.now;
      this.r.stageEndsAt = null;
    } else if (this.r.status === 'PLAYING' && this.data.game && this.data.game.pausedRemainingMs === undefined) {
      this.data.game = pauseGame(this.data.game, this.now);
    } else {
      throw new RoomError('WRONG_PHASE', '现在不能暂停');
    }
    this.say('【荷官】房主暂停了游戏。');
  }

  resume(): void {
    if (this.r.status === 'INTERMISSION' && this.r.stagePausedMs !== null) {
      this.r.stageEndsAt = this.now + this.r.stagePausedMs;
      this.r.stagePausedMs = null;
    } else if (this.data.game?.pausedRemainingMs !== undefined) {
      const shift = this.now - (this.data.game.pausedAt ?? this.now);
      this.data.game = resumeGame(this.data.game, this.now);
      for (const seat of Object.keys(this.r.npcDue).map(Number)) this.r.npcDue[seat] = (this.r.npcDue[seat] as number) + shift;
      for (const line of this.r.npcChat) line.at += shift;
    } else {
      throw new RoomError('WRONG_PHASE', '现在没有暂停');
    }
    this.say('【荷官】游戏继续。');
  }

  skip(): void {
    if (this.r.status === 'INTERMISSION') {
      this.r.stagePausedMs = null;
      return this.startGame();
    }
    const game = this.data.game;
    if (this.r.status !== 'PLAYING' || !game) throw new RoomError('WRONG_PHASE', '现在没有可以跳过的阶段');
    if (game.pausedRemainingMs !== undefined) throw new RoomError('PAUSED', '请先继续游戏再跳过');
    this.apply(reduce(skipPhase(game, this.ctx), { kind: 'tick' }, this.ctx), false);
  }

  extend(): void {
    if (this.r.status !== 'PLAYING' || this.data.game?.phase !== 'TURN') throw new RoomError('WRONG_PHASE', '只有轮到某个人行动时才能延长');
    this.data.game = extendPhase(this.data.game, this.r.config);
    this.say('【荷官】房主多给了 60 秒。');
  }

  setDelegated(seat: Seat, on: boolean): void {
    const p = this.player(seat);
    if (p.isNpc) throw new RoomError('BAD_REQUEST', '这个座位本来就是 NPC');
    if (this.r.status !== 'PLAYING' && this.r.status !== 'INTERMISSION') throw new RoomError('WRONG_PHASE', '开局后才能托管');
    if (p.delegated === on) return;
    if (on) this.delegate(p);
    else this.undelegate(p);
    if (this.data.game && this.r.status === 'PLAYING') this.scheduleNpcs(this.data.game);
  }

  abort(): void {
    if (this.r.status === 'FINISHED' || this.r.status === 'CLOSED') throw new RoomError('WRONG_PHASE', '房间已经结束了');
    if (this.r.gameNo > 0) return this.finish(true);
    this.r.status = 'CLOSED';
    this.r.aborted = true;
    this.say('【荷官】房主关闭了房间。');
    this.effects.push({ kind: 'destroy' });
  }

  // ---------- 公用 ----------

  /** 下一次需要被叫醒的时刻 */
  nextAlarm(): number | null {
    const times: number[] = [];
    if (this.r.stageEndsAt !== null) times.push(this.r.stageEndsAt);
    if (this.r.status === 'PLAYING' && this.data.game && this.data.game.pausedRemainingMs === undefined) {
      const wake = nextWakeAt(this.data.game, this.r.config);
      if (wake !== null) times.push(wake);
      times.push(...Object.values(this.r.npcDue), ...this.r.npcChat.map((x) => x.at));
    }
    return times.length > 0 ? Math.min(...times) : null;
  }

  player(seat: Seat): RoomPlayer {
    const p = this.data.players.find((x) => x.seat === seat);
    if (!p) throw new RoomError('BAD_REQUEST', `没有 ${seat} 号座位`);
    return p;
  }

  private stamp(): Pick<EngineEvent, 'game' | 'round' | 'phase'> {
    const game = this.data.game;
    return { game: this.r.gameNo, round: game?.round ?? 0, phase: game?.phase ?? 'LOBBY' };
  }

  private say(text: string): void {
    this.emit([{ ...this.stamp(), type: 'room', visibility: 'public', data: {}, text }]);
  }

  private emit(events: EngineEvent[]): void {
    if (events.some((e) => e.type !== 'chat' && e.type !== 'delegate')) this.r.chatRun = {};
    let seq = this.data.events.at(-1)?.seq ?? 0;
    for (const e of events) this.data.events.push({ ...e, seq: ++seq, ts: this.now });
  }
}
