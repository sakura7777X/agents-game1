// 真人在这台设备上坐了哪些座位：令牌只存在自己的浏览器里，关掉页面再打开还能接着打。
export interface SavedSeat { token: string; /** 再来一间时回到哪个加入页 */ back: string }

const key = (code: string) => `nyx.seat.${code}`;

export function savedSeat(code: string): SavedSeat | null {
  try { return JSON.parse(localStorage.getItem(key(code)) ?? 'null') as SavedSeat | null; } catch { return null; }
}
export function saveSeat(code: string, seat: SavedSeat | null): void {
  try { if (seat) localStorage.setItem(key(code), JSON.stringify(seat)); else localStorage.removeItem(key(code)); } catch { /* 无痕模式存不了，关掉页面前仍然能打 */ }
}
export function myName(): string {
  try { return localStorage.getItem('nyx.name') ?? ''; } catch { return ''; }
}
export function rememberName(name: string): void {
  try { localStorage.setItem('nyx.name', name); } catch { /* 同上 */ }
}
