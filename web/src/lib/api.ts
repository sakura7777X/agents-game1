// 与服务器通信。类型直接引用服务端定义，两边不会对不上。
import type { RoomConfig } from '@shared/engine/types.ts';
import type { RoomIndex, TableInfo } from '@shared/registry/types.ts';
import type { Report } from '@shared/report/types.ts';
import type { HostOp, RoomLive } from '@shared/room/model.ts';

export type { Report, RoomIndex };
export type Live = RoomLive & { revision: number };
/** 房主按登录身份看；观众按链接里的钥匙看 */
export interface LiveSource { code: string; watchKey: string | null; god: boolean }
export type NewRoom = Omit<RoomConfig, 'timeScale'> & { useTable: boolean };
export type Table = TableInfo & { url: string; message: string; callMessage: string };
export interface CreatedRoom { roomCode: string; roomId: string; inviteUrl: string; inviteMessage: string; callMessage?: string; watchUrl: string; reportKey: string }

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method, signal,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError(0, '连不上服务器，请检查网络');
  }
  const data = (await res.json().catch(() => null)) as { ok: boolean; message?: string } | null;
  if (!data?.ok) throw new ApiError(res.status, data?.message ?? `服务器返回 ${res.status}`);
  return data as T;
}

export const api = {
  login: (key: string) => request('POST', '/api/host/login', { key }),
  logout: () => request('POST', '/api/host/logout'),
  rooms: () => request<{ rooms: RoomIndex[] }>('GET', '/api/host/rooms').then((r) => r.rooms),
  table: () => request<{ table: Table }>('GET', '/api/host/table').then((r) => r.table),
  tableControl: (op: 'rotate' | 'renumber' | 'remove', number: string) => request('POST', '/api/host/table', { op, number }),
  createRoom: (config: NewRoom) => request<CreatedRoom>('POST', '/api/host/rooms', config),
  live: ({ code, watchKey, god }: LiveSource, cursor: number, revision: number, signal: AbortSignal) => {
    const query = new URLSearchParams({ cursor: String(cursor), rev: String(revision), timeout: '20' });
    if (watchKey !== null) query.set('k', watchKey);
    else if (god) query.set('god', '1');
    return request<Live>('GET', `${watchKey === null ? `/api/host/rooms/${code}/live` : `/api/watch/${code}`}?${query}`, undefined, signal);
  },
  control: (code: string, op: HostOp, seat?: number) => request<{ token?: string }>('POST', `/api/host/rooms/${code}/control`, { op, seat }),
  report: (roomId: string, shareKey: string | null) =>
    request<{ report: Report }>('GET', reportPath(roomId, shareKey)).then((r) => r.report),
};

export function reportPath(roomId: string, shareKey: string | null, format?: 'md'): string {
  const path = shareKey ? `/api/reports/${roomId}` : `/api/host/reports/${roomId}`;
  const query = new URLSearchParams();
  if (shareKey) query.set('k', shareKey);
  if (format) query.set('format', format);
  return query.size > 0 ? `${path}?${query}` : path;
}
