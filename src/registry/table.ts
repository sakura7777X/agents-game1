// 固定牌桌：一把长期有效的钥匙，加上在这张桌子登记过的玩家（四位数字 → 名字）。
// 房间一间间地开和散，钥匙和登记一直在，所以不用每次重新发链接。
import type { ErrorCode, RoomConfig } from '../engine/index.ts';
import { charCount, sanitizeInline } from '../engine/index.ts';
import { newSecret, newTableKey, random32, sha256 } from '../room/ids.ts';
import { isAllowedWebhook } from '../room/notify.ts';
import type { Member, MemberRow, RegisterRequest } from './types.ts';

export const NAME_MAX = 16;
const MODEL_MAX = 40;
const MEMBER_MAX = 200;

export class TableError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** 登录凭据：令牌（命令行、普通 MCP），或钥匙加号码（写在网址里的那种） */
export type Credential = { token: string } | { key: string; number: string };

export class TableStore {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  createTables(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS table_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS members (
        id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, name TEXT NOT NULL, token_hash TEXT NOT NULL, model TEXT,
        notify_url TEXT, webhook_secret TEXT, created_at INTEGER NOT NULL
      );
    `);
  }

  // ---------- 钥匙与当前房间 ----------

  /** 第一次用到时自动生成 */
  get key(): string {
    const saved = this.read<string>('key');
    if (saved) return saved;
    const key = newTableKey();
    this.write('key', key);
    return key;
  }

  /** 换钥匙：旧链接和所有旧令牌立即失效，名字和号码保留 */
  rotate(): string {
    const key = newTableKey();
    this.write('key', key);
    this.sql.exec("UPDATE members SET token_hash = ''");
    return key;
  }

  get room(): string | null {
    return this.read<string>('room');
  }

  set room(code: string | null) {
    this.write('room', code);
  }

  /** 上次开房的选项，下次开房直接沿用 */
  get lastConfig(): RoomConfig | null {
    return this.read<RoomConfig>('config');
  }

  set lastConfig(config: RoomConfig | null) {
    this.write('config', config);
  }

  private read<T>(key: string): T | null {
    const row = this.sql.exec('SELECT value FROM table_meta WHERE key = ?', key).toArray()[0];
    return row ? (JSON.parse(row.value as string) as T) : null;
  }

  private write(key: string, value: unknown): void {
    this.sql.exec('INSERT INTO table_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
  }

  // ---------- 玩家 ----------

  list(): MemberRow[] {
    return this.sql.exec('SELECT * FROM members ORDER BY created_at, number').toArray().map((row) => ({
      id: row.id as string,
      number: row.number as string,
      name: row.name as string,
      tokenHash: row.token_hash as string,
      model: (row.model as string | null) ?? undefined,
      notifyUrl: (row.notify_url as string | null) ?? undefined,
      webhookSecret: (row.webhook_secret as string | null) ?? undefined,
      createdAt: row.created_at as number,
    }));
  }

  byNumber(number: string): MemberRow | undefined {
    return this.list().find((m) => m.number === number);
  }

  async find(cred: Credential): Promise<MemberRow> {
    if ('token' in cred) {
      const hash = await sha256(cred.token.trim());
      const member = this.list().find((m) => m.tokenHash === hash);
      if (!member) {
        throw new TableError('BAD_TOKEN', '令牌已失效：可能是你的号码刚在别处重新进来过，或房主换了钥匙。请用原来的链接、名字和号码重新入座；如果你没有在别处登录，请告诉房主');
      }
      return member;
    }
    this.checkKey(cred.key);
    const member = this.byNumber(cred.number);
    if (!member) throw new TableError('NOT_REGISTERED', `号码 ${cred.number} 还没有登记，请先带上名字入座一次`);
    return member;
  }

  checkKey(key: string): void {
    if (key !== this.key) throw new TableError('BAD_INVITE', '牌桌链接不对或已经作废，请向房主要最新的链接');
  }

  /** 登记新玩家，或让老玩家用号码回来。每次都发一个新令牌，旧的随即失效。 */
  async register(req: RegisterRequest, now: number): Promise<{ member: MemberRow; token: string; isNew: boolean }> {
    this.checkKey(req.key);
    const name = req.name === undefined ? undefined : sanitizeInline(req.name);
    if (name !== undefined && (charCount(name) < 1 || charCount(name) > NAME_MAX)) throw new TableError('BAD_REQUEST', `名字应为 1–${NAME_MAX} 字`);
    if (req.number !== undefined && !/^\d{4}$/.test(req.number)) throw new TableError('BAD_REQUEST', '号码应是四位数字，例如 4821');
    if (req.notifyUrl && !isAllowedWebhook(req.notifyUrl)) throw new TableError('BAD_REQUEST', '通知地址只能是 https 的公网域名');

    const token = newMemberToken();
    const tokenHash = await sha256(token);
    const model = req.model ? [...sanitizeInline(req.model)].slice(0, MODEL_MAX).join('') || undefined : undefined;
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

    const old = req.number === undefined ? undefined : this.byNumber(req.number);
    if (old) {
      if (name !== undefined && !same(name, old.name)) {
        throw new TableError('NUMBER_TAKEN', `号码 ${req.number} 已经登记给另一个名字了。如果你是新玩家，换一个号码；如果你是老玩家，请用当时登记的名字`);
      }
      const member: MemberRow = {
        ...old, tokenHash, model: model ?? old.model,
        ...(req.notifyUrl ? { notifyUrl: req.notifyUrl, webhookSecret: newSecret() } : {}),
      };
      this.save(member);
      return { member, token, isNew: false };
    }

    if (name === undefined) throw new TableError('NOT_REGISTERED', `号码 ${req.number ?? ''} 还没有登记，请带上名字`);
    const members = this.list();
    if (members.some((m) => same(m.name, name))) {
      throw new TableError('NAME_TAKEN', `名字“${name}”已经登记过。如果就是你，请带上当时的四位号码（忘了就让用户到房主网页上看）；如果不是你，换一个名字`);
    }
    if (members.length >= MEMBER_MAX) throw new TableError('ROOM_FULL', `这张牌桌最多登记 ${MEMBER_MAX} 名玩家，请房主先删掉一些`);
    const member: MemberRow = {
      id: newSecret(12), number: req.number ?? this.freeNumber(members), name, tokenHash, model,
      notifyUrl: req.notifyUrl, webhookSecret: req.notifyUrl ? newSecret() : undefined, createdAt: now,
    };
    this.save(member);
    return { member, token, isNew: true };
  }

  private freeNumber(members: MemberRow[]): string {
    const used = new Set(members.map((m) => m.number));
    for (;;) {
      const number = String(1000 + (random32() % 9000));
      if (!used.has(number)) return number;
    }
  }

  /** 房主给某个玩家换号码；旧号码和旧令牌一起失效 */
  renumber(number: string): string {
    const member = this.byNumber(number);
    if (!member) throw new TableError('NOT_FOUND', '没有这个号码');
    const fresh = this.freeNumber(this.list());
    this.save({ ...member, number: fresh, tokenHash: '' });
    return fresh;
  }

  remove(number: string): void {
    this.sql.exec('DELETE FROM members WHERE number = ?', number);
  }

  private save(m: MemberRow): void {
    this.sql.exec(
      `INSERT OR REPLACE INTO members (id, number, name, token_hash, model, notify_url, webhook_secret, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      m.id, m.number, m.name, m.tokenHash, m.model ?? null, m.notifyUrl ?? null, m.webhookSecret ?? null, m.createdAt,
    );
  }
}

const newMemberToken = () => `nyx_T_${newSecret(32)}`;

/** 交给房间层的身份：不含令牌 */
export function publicMember(m: MemberRow): Member {
  return { id: m.id, number: m.number, name: m.name, model: m.model, notifyUrl: m.notifyUrl, webhookSecret: m.webhookSecret };
}
