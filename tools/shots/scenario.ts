// 一段写死的牌局，覆盖每个关键画面。
import type { HostView, PublicView } from '../../src/engine/views.ts';
import type { LiveEvent } from '../../src/room/model.ts';

export type Beat = { sync: PublicView | HostView } | { event: LiveEvent } | { turn: number } | { run: number } | { snap: string } | { cam: [[number, number, number], [number, number, number], number] };
let seq = 0;
const ev = (type: string, data: Record<string, unknown>): Beat => ({ event: { seq: ++seq, game: 1, round: 1, type, data, text: '', ts: 0 } });
const NAMES = ['守夜人', 'Claude', '小满', '掌灯人'];

export const viewOf = (n: number, patch: Partial<PublicView> = {}, seat: (s: number) => Partial<PublicView['seats'][number]> = () => ({})): PublicView => ({
  gameNo: 1, round: 3, suit: 'moon', mode: 'devil', devil: true, phase: 'TURN', turn: 1, mustCall: false, pile: 0, last: null, call: null, facing: null, dialSize: 6, winner: null,
  seats: Array.from({ length: n }, (_, i) => ({ seat: i + 1, name: NAMES[i] as string, alive: true, isNpc: false, delegated: false, cards: 5, used: 0, ...seat(i + 1) })),
  ...patch,
});

export const scenario: Beat[] = [
  { sync: viewOf(4, { suit: 'sun', pile: 7, last: { seat: 1, count: 2 }, turn: 2 }, (s) => ({ cards: [3, 4, 3, 3][s - 1], used: [1, 3, 0, 2][s - 1] })) },
  { turn: 2 }, { run: 1.5 }, { snap: '01-wide' },
  { cam: [[-1.2, 1.9, 4.6], [-3.0, 1.0, 1.4], 40] }, { run: 0.1 }, { snap: '00-back' }, { cam: [[-0.6, 1.5, 0.2], [-2.2, 1.3, -2.6], 36] }, { run: 0.1 }, { snap: '00-front' },
  ev('round', { round: 4, suit: 'moon', starter: 2, devil: true, alive: [1, 2, 3, 4] }), { run: 2.2 }, { snap: '02-deal' }, { run: 2.6 },
  ev('play', { seat: 2, count: 2, left: 3 }), { run: 0.55 }, { snap: '03-play' }, { run: 1.2 },
  ev('play', { seat: 3, count: 3, left: 2 }), { run: 1.6 },
  ev('call', { caller: 4, accused: 3 }), { run: 2.7 }, { snap: '04-call' }, { run: 0.6 },
  ev('reveal', { caller: 4, accused: 3, cards: [{ kind: 'moon' }, { kind: 'nyx' }, { kind: 'sun' }], verdict: 'lie', queue: [3] }), { run: 1.45 }, { snap: '05-flip' }, { run: 1.75 }, { snap: '06-verdict' }, { run: 1.2 },
  ev('face', { seat: 3, slot: 1 }), { run: 2.4 }, { snap: '07-face' }, { run: 2.6 }, { snap: '08-shadow' },
  ev('fate', { seat: 3, slot: 1, eclipsed: false }), { run: 0.45 }, { snap: '09-survive' }, { run: 3 },
  ev('round', { round: 5, suit: 'star', starter: 3, devil: true, alive: [1, 2, 3, 4] }), { run: 5 },
  ev('play', { seat: 3, count: 1, left: 4 }), { run: 1.5 },
  ev('call', { caller: 4, accused: 3 }), { run: 3.2 },
  ev('reveal', { caller: 4, accused: 3, cards: [{ kind: 'star', mark: true }], verdict: 'devil', queue: [4, 1, 2] }), { run: 2.2 }, { snap: '10-devil' }, { run: 2 },
  ev('face', { seat: 4, slot: 3 }), { run: 5 }, { snap: '11-face4' },
  ev('fate', { seat: 4, slot: 3, eclipsed: true }), { run: 1.15 }, { snap: '12-eclipse' }, { run: 0.85 }, { snap: '13-burn' }, { run: 0.9 }, { snap: '14-mask' }, { run: 1 },
  ev('face', { seat: 1, slot: 2 }), { run: 5 }, ev('fate', { seat: 1, slot: 2, eclipsed: true }), { run: 4.4 },
  ev('face', { seat: 2, slot: 4 }), { run: 5 }, ev('fate', { seat: 2, slot: 4, eclipsed: true }), { run: 4.6 }, { snap: '15-after' },
  ev('game_over', { winner: 3 }), { run: 3.6 }, { snap: '16-winner' },
  { sync: viewOf(3, { suit: 'star' }, (s) => ({ used: s })) }, { run: 1 }, { snap: '17-three' },
  { sync: viewOf(2, { suit: 'moon', pile: 4, last: { seat: 1, count: 2 } }, () => ({ cards: 3, used: 4 })) }, { run: 1 }, { snap: '18-two' },
];
