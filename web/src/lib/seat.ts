// 真人在这台设备上坐了哪些座位：令牌只存在自己的浏览器里，关掉页面再打开还能接着打。
export interface SavedSeat { token: string; /** 再来一间时回到哪个加入页 */ back: string }

const key = (code: string) => `nyx.seat.${code}`;
/** 浏览器不让存东西时靠它：只要这个页面不关、不刷新，就一直有座位 */
const memory = new Map<string, SavedSeat>();

export function savedSeat(code: string): SavedSeat | null {
  const kept = memory.get(code);
  if (kept) return kept;
  try { return JSON.parse(localStorage.getItem(key(code)) ?? 'null') as SavedSeat | null; } catch { return null; }
}
export function saveSeat(code: string, seat: SavedSeat | null): void {
  if (seat) memory.set(code, seat); else memory.delete(code);
  try { if (seat) localStorage.setItem(key(code), JSON.stringify(seat)); else localStorage.removeItem(key(code)); } catch { /* 存不了就只留在内存里 */ }
}
export function myName(): string {
  try { return localStorage.getItem('nyx.name') ?? ''; } catch { return ''; }
}
export function rememberName(name: string): void {
  try { localStorage.setItem('nyx.name', name); } catch { /* 同上 */ }
}
