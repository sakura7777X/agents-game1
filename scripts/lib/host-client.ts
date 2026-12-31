// 脚本用的房主客户端：登录、开房、看直播、取报告。
import type { RoomLive } from '../../src/room/model.ts';
import type { HumanSeat } from './human-player.ts';
import type { Report } from '../../src/report/types.ts';

export interface CreatedRoom { roomCode: string; roomId: string; joinKey: string; inviteUrl: string; inviteMessage: string; watchUrl: string; reportKey: string }

export class HostClient {
  private readonly base: string;
  private cookie = '';

  constructor(base: string) {
    this.base = base;
  }

  async login(key: string): Promise<void> {
    const res = await fetch(`${this.base}/api/host/login`, { method: 'POST', body: JSON.stringify({ key }) });
    if (!res.ok) throw new Error(`登录失败：${await res.text()}`);
    this.cookie = (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}/api/host${path}`, {
      method, headers: { cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json() as { ok: boolean; message?: string };
    if (!data.ok) throw new Error(data.message ?? `HTTP ${res.status}`);
    return data as T;
  }

  createRoom(config: Record<string, unknown>): Promise<CreatedRoom> { return this.call('POST', '/rooms', config); }
  control(code: string, op: string, seat?: number): Promise<{ token?: string }> { return this.call('POST', `/rooms/${code}/control`, { op, seat }); }
  async table(): Promise<{ key: string; url: string; members: { number: string; name: string; online: boolean }[] }> { return (await this.call<{ table: never }>('GET', '/table')).table; }
  live(code: string): Promise<RoomLive> { return this.call('GET', `/rooms/${code}/live?cursor=0&timeout=0`); }
  /** 房主自己坐下来打牌 */
  async sit(code: string, name: string): Promise<HumanSeat> {
    await this.call('POST', `/rooms/${code}/seat`, { name });
    const headers = { cookie: this.cookie };
    // 故意每次都要上帝视角，检查服务器给不给
    return {
      live: (query) => fetch(`${this.base}/api/host/rooms/${code}/live?god=1&${query}`, { headers }),
      act: (body) => fetch(`${this.base}/api/host/rooms/${code}/act`, { method: 'POST', headers, body: JSON.stringify(body) }),
    };
  }
  async report(roomId: string): Promise<Report> { return (await this.call<{ report: Report }>('GET', `/reports/${roomId}`)).report; }

  /** 等到报告生成；期间每秒看一次直播，把结果交给 onLive */
  async waitForReport(room: CreatedRoom, onLive: (live: RoomLive) => void = () => {}): Promise<Report> {
    for (;;) {
      const live = await this.live(room.roomCode).catch(() => null);
      if (live) onLive(live);
      if (!live || live.host?.reportSaved) return this.report(room.roomId);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}
