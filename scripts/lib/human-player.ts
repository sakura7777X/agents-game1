// 扮演坐在网页前的真人：和网页走同样的接口，边打边检查有没有多看到别人的牌。
import { isTrue } from '../../src/engine/constants.ts';
import type { RoomLive } from '../../src/room/model.ts';

export interface HumanSeat { live: (query: string) => Promise<Response>; act: (body: unknown) => Promise<Response> }

export async function joinHuman(base: string, room: { roomCode: string; joinKey: string }, name: string): Promise<HumanSeat> {
  const res = await fetch(`${base}/api/join`, { method: 'POST', body: JSON.stringify({ room: room.roomCode, key: room.joinKey, name, human: true }) });
  const seat = await res.json() as { ok: boolean; token: string; message?: string };
  if (!seat.ok) throw new Error(`${name} 坐不下：${seat.message}`);
  const headers = { authorization: `Bearer ${seat.token}` };
  return { live: (query) => fetch(`${base}/api/me/live?${query}`, { headers }), act: (body) => fetch(`${base}/api/me/act`, { method: 'POST', headers, body: JSON.stringify(body) }) };
}

const SAY = ['你手抖了', '我从来不骗人', '有本事就翻开', '继续演', '这手稳得很'];

export async function playHuman(name: string, seat: HumanSeat): Promise<{ name: string; acts: number }> {
  let [cursor, rev, acts, said] = [0, 0, 0, 0];
  for (;;) {
    const res = await seat.live(`cursor=${cursor}&rev=${rev}&timeout=5`);
    const live = await res.json() as RoomLive & { revision: number };
    if (!res.ok || live.room.status === 'FINISHED' || live.room.status === 'CLOSED') return { name, acts };
    cursor = live.cursor;
    rev = live.revision;
    const { me, view } = live;
    if (!me) throw new Error(`${name}：没有自己的座位`);
    if (view && ('hands' in view || 'lastCards' in view)) throw new Error(`${name}：看到了所有人的手牌`);
    if (live.events.some((e) => ['hand', 'play_detail'].includes(e.type) || (e.type === 'play' && 'cards' in e.data))) throw new Error(`${name}：看到了暗牌`);
    if (me.hand.some((c) => c.mark && (!view?.devil || c.kind !== view.suit))) throw new Error(`${name}：不是恶魔牌却带着印`);
    if (me.chatFrom <= live.now && Math.random() < 0.12) await seat.act({ action: 'say', text: SAY[said++ % SAY.length] });
    if (!me.can || !view) continue;
    const devil = me.hand.findIndex((c) => c.mark);
    const picks = me.hand.map((c, i) => ({ c, i })).filter((x) => x.i !== devil && (isTrue(x.c, view.suit) || Math.random() < 0.4)).slice(0, 2).map((x) => x.i + 1);
    const body = me.can.call && (!me.can.play || Math.random() < 0.3) ? { action: 'call' } : { action: 'play', cards: picks.length > 0 ? picks : [1] };
    const done = await (await seat.act(body)).json() as { ok: boolean; code?: string; message?: string };
    // 测试把时间压缩了很多倍，偶尔会碰到限流；真人点不了这么快
    if (done.code === 'RATE_LIMITED') { await new Promise((r) => setTimeout(r, 1_500)); continue; }
    if (!done.ok && !['NOT_YOUR_TURN', 'WRONG_PHASE'].includes(done.code ?? '')) throw new Error(`${name}：动作被拒绝：${done.message}`);
    acts += 1;
  }
}
