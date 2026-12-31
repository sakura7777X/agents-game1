// 全局唯一：固定牌桌、房间索引、已销毁房间码（墓碑）、报告存档、登录错误次数和拉黑名单、每日清理。
import { DurableObject } from 'cloudflare:workers';
import type { ErrorCode, Mode, RoomConfig } from '../engine/index.ts';
import type { Env } from '../env.ts';
import type { RoomStatus } from '../room/model.ts';
import { SlidingWindow } from '../api/ratelimit.ts';
import { Waiters } from '../room/waiters.ts';
import { sendRoomOpen } from '../room/notify.ts';
import { CODE_ALPHABET, randomString } from '../room/ids.ts';
import { publicMember, TableError, TableStore, type Credential } from './table.ts';
import type { LoginResult, Member, NewRoom, RegisterRequest, RegistryResult, RoomIndex, TableInfo } from './types.ts';

const DAY_MS = 24 * 60 * 60_000;
export const KEEP_MS = 90 * DAY_MS;
const ONLINE_MS = 75_000;
/** 管理密码第几次输错就拉黑 */
const LOGIN_CHANCES = 2;
/** 算作“在猜钥匙或号码”的错误 */
const GUESS_ERRORS: ReadonlySet<ErrorCode> = new Set(['BAD_INVITE', 'NOT_REGISTERED', 'NUMBER_TAKEN']);

export class RegistryDO extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private readonly table: TableStore;
  /** 用错钥匙、猜号码的次数，按来源限制 */
  private readonly guesses = new SlidingWindow(30, 10 * 60_000);
  private readonly waiters = new Waiters();
  /** 只在内存里：玩家最近一次来访的时间 */
  private readonly seen = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.table = new TableStore(this.sql);
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS rooms (
          room_code TEXT PRIMARY KEY, room_id TEXT NOT NULL UNIQUE, report_key TEXT NOT NULL, mode TEXT NOT NULL,
          player_count INTEGER NOT NULL, games INTEGER NOT NULL, status TEXT NOT NULL, game_no INTEGER NOT NULL,
          joined INTEGER NOT NULL, created_at INTEGER NOT NULL, closed_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS reports (room_id TEXT PRIMARY KEY, room_code TEXT NOT NULL, created_at INTEGER NOT NULL, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS logins (ip TEXT PRIMARY KEY, wrong INTEGER NOT NULL, code TEXT, at INTEGER NOT NULL);
      `);
      this.table.createTables();
      if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now() + DAY_MS);
    });
  }

  /** 登记新房间；房间码 90 天内用过则返回 false */
  reserveRoom(room: NewRoom): boolean {
    const used = this.sql.exec('SELECT 1 FROM rooms WHERE room_code = ?', room.roomCode).toArray().length > 0;
    if (used) return false;
    this.sql.exec(
      `INSERT INTO rooms (room_code, room_id, report_key, mode, player_count, games, status, game_no, joined, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'LOBBY', 0, 0, ?)`,
      room.roomCode, room.roomId, room.reportKey, room.mode, room.playerCount, room.games, room.createdAt,
    );
    return true;
  }

  updateRoom(roomCode: string, patch: Pick<RoomIndex, 'status' | 'gameNo' | 'joined'>): void {
    this.sql.exec(
      'UPDATE rooms SET status = ?, game_no = ?, joined = ? WHERE room_code = ? AND closed_at IS NULL',
      patch.status, patch.gameNo, patch.joined, roomCode,
    );
  }

  /** 立墓碑：之后对这个房间码的请求都返回 410 */
  closeRoom(roomCode: string, now: number): void {
    this.sql.exec("UPDATE rooms SET status = 'CLOSED', closed_at = ? WHERE room_code = ?", now, roomCode);
    if (this.table.room === roomCode) this.table.room = null;
  }

  isKnown(roomCode: string): boolean {
    return this.sql.exec('SELECT 1 FROM rooms WHERE room_code = ?', roomCode).toArray().length > 0;
  }

  listRooms(): RoomIndex[] {
    return this.sql.exec(`
      SELECT rooms.*, reports.room_id IS NOT NULL AS has_report
      FROM rooms LEFT JOIN reports ON reports.room_id = rooms.room_id
      ORDER BY rooms.created_at DESC LIMIT 200
    `).toArray().map((row) => ({
      roomCode: row.room_code as string,
      roomId: row.room_id as string,
      reportKey: row.report_key as string,
      mode: row.mode as Mode,
      playerCount: row.player_count as number,
      games: row.games as number,
      status: row.status as RoomStatus,
      gameNo: row.game_no as number,
      joined: row.joined as number,
      createdAt: row.created_at as number,
      closedAt: row.closed_at as number | null,
      hasReport: row.has_report === 1,
    }));
  }

  saveReport(roomId: string, roomCode: string, createdAt: number, json: string): void {
    this.sql.exec('INSERT OR REPLACE INTO reports (room_id, room_code, created_at, json) VALUES (?, ?, ?, ?)', roomId, roomCode, createdAt, json);
  }

  /** 取报告 JSON 和它的分享码（由入口层比对） */
  getReport(roomId: string): { json: string; reportKey: string } | null {
    const row = this.sql.exec(
      'SELECT reports.json, rooms.report_key FROM reports JOIN rooms ON rooms.room_id = reports.room_id WHERE reports.room_id = ?', roomId,
    ).toArray()[0];
    return row ? { json: row.json as string, reportKey: row.report_key as string } : null;
  }

  // ---------- 固定牌桌：房主 ----------

  tableInfo(now: number): TableInfo {
    return {
      key: this.table.key,
      room: this.activeRoom(),
      lastConfig: this.table.lastConfig,
      members: this.table.list().map((m) => ({
        number: m.number, name: m.name, model: m.model ?? null, createdAt: m.createdAt,
        online: this.waiters.has(m.id) || now - (this.seen.get(m.id) ?? 0) <= ONLINE_MS,
      })),
    };
  }

  /** 牌桌上还没打完的房间 */
  private activeRoom(): TableInfo['room'] {
    const roomCode = this.table.room;
    if (roomCode === null) return null;
    const status = this.sql.exec('SELECT status FROM rooms WHERE room_code = ?', roomCode).toArray()[0]?.status as RoomStatus | undefined;
    return status === undefined || status === 'FINISHED' || status === 'CLOSED' ? null : { roomCode, status };
  }

  /** 新房间上桌，叫醒所有在等的玩家 */
  async seatRoom(roomCode: string, config: RoomConfig, origin: string): Promise<void> {
    this.table.room = roomCode;
    this.table.lastConfig = config;
    this.waiters.wakeAll();
    const targets = this.table.list().filter((m) => m.notifyUrl && m.webhookSecret);
    if (targets.length > 0) this.ctx.waitUntil(sendRoomOpen(roomCode, origin, targets));
  }

  async tableControl(op: 'rotate' | 'renumber' | 'remove', number: string): Promise<RegistryResult<{ number?: string }>> {
    return this.guard(async () => {
      if (this.activeRoom()) throw new TableError('TABLE_BUSY', '牌桌上还有一间没结束的房间，请先打完或关掉它');
      if (op === 'rotate') this.table.rotate();
      else if (op === 'remove') this.table.remove(number);
      else return { number: this.table.renumber(number) };
      return {};
    });
  }

  // ---------- 固定牌桌：玩家 ----------

  isTableKey(key: string): boolean {
    return key === this.table.key;
  }

  /** 拿着牌桌链接的真人：现在桌上是哪间房 */
  openTable(key: string, ip: string): Promise<RegistryResult<{ room: string | null }>> {
    return this.guard(async () => {
      this.table.checkKey(key);
      return { room: this.activeRoom()?.roomCode ?? null };
    }, ip);
  }

  register(req: RegisterRequest, ip: string): Promise<RegistryResult<{ member: Member; token: string; isNew: boolean }>> {
    return this.guard(async () => {
      const { member, token, isNew } = await this.table.register(req, Date.now());
      this.seen.set(member.id, Date.now());
      return { member: publicMember(member), token, isNew };
    }, ip);
  }

  /** 认出是谁，并告诉他现在牌桌上是哪间房 */
  identify(cred: Credential, ip: string): Promise<RegistryResult<{ member: Member; room: string | null }>> {
    return this.guard(async () => {
      const member = await this.table.find(cred);
      this.seen.set(member.id, Date.now());
      return { member: publicMember(member), room: this.table.room };
    }, 'token' in cred ? undefined : ip);
  }

  /** 等到牌桌上出现 except 以外的房间；到点仍没有则返回 null */
  async nextRoom(memberId: string, except: string | null, ms: number): Promise<string | null> {
    const deadline = Date.now() + ms;
    for (;;) {
      const room = this.table.room;
      if (room !== null && room !== except) return room;
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await this.waiters.wait(memberId, left);
      this.seen.set(memberId, Date.now());
    }
  }

  /** 把规则拒绝变成普通结果；有来源地址时，猜错太多次就先停一停 */
  private async guard<T extends object>(run: () => Promise<T>, ip?: string): Promise<RegistryResult<T>> {
    if (ip !== undefined && this.guesses.isFull(ip, Date.now())) {
      return { ok: false, code: 'JOIN_LOCKED', message: '试错次数太多，请 10 分钟后再试' };
    }
    try {
      return { ok: true, ...(await run()) };
    } catch (err) {
      if (!(err instanceof TableError)) throw err;
      if (ip !== undefined && GUESS_ERRORS.has(err.code)) this.guesses.allow(ip, Date.now());
      return { ok: false, code: err.code, message: err.message };
    }
  }

  // ---------- 房主登录 ----------

  /**
   * 判一次登录。从头到尾没有等待，所以同时来多少次都是一个一个判：
   * 第一次错给机会，第二次错就拉黑；拉黑之后密码对了也不说，直到有人在 Cloudflare 后台填上解除码。
   */
  login(ip: string, right: boolean, unban: readonly string[]): LoginResult {
    const row = this.sql.exec('SELECT wrong, code FROM logins WHERE ip = ?', ip).toArray()[0] as { wrong: number; code: string | null } | undefined;
    const freed = row?.code != null && unban.includes(row.code);
    if (row?.code != null && !freed) return { state: 'banned', code: row.code };
    if (freed) this.sql.exec('DELETE FROM logins WHERE ip = ?', ip);
    if (right) {
      this.sql.exec('DELETE FROM logins WHERE ip = ?', ip);
      return { state: 'ok' };
    }
    const wrong = (freed ? 0 : row?.wrong ?? 0) + 1;
    // 每次拉黑都是新的解除码：后台里留着用过的旧码，也放不出下一次
    const code = wrong >= LOGIN_CHANCES ? `${randomString(CODE_ALPHABET, 4)}-${randomString(CODE_ALPHABET, 4)}` : null;
    this.sql.exec('INSERT OR REPLACE INTO logins (ip, wrong, code, at) VALUES (?, ?, ?, ?)', ip, wrong, code, Date.now());
    return code === null ? { state: 'wrong' } : { state: 'banned', code };
  }

  override async alarm(): Promise<void> {
    this.cleanup(Date.now());
    await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
  }

  cleanup(now: number): void {
    this.sql.exec('DELETE FROM reports WHERE created_at < ?', now - KEEP_MS);
    this.sql.exec('DELETE FROM rooms WHERE COALESCE(closed_at, created_at) < ?', now - KEEP_MS);
  }
}
