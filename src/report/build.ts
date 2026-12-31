// 从房间的全部消息整理出战报。
import type { Card, GameEvent, Seat, Suit, Verdict } from '../engine/types.ts';
import type { RoomData } from '../room/model.ts';
import type { Award, Report, ReportGame, ReportRound, ReportStep, SeatStats } from './types.ts';

/** 早期版本的战报里，三种牌型都留着印记；只保留当轮真正生效的那张 */
export function tidyMarks(report: Report): Report {
  for (const round of report.games.flatMap((g) => g.rounds)) {
    const cards = [...Object.values(round.hands).flat(), ...round.steps.flatMap((x) => ('cards' in x ? x.cards : []))];
    for (const c of cards) if (!round.devil || c.kind !== round.suit) delete c.mark;
  }
  return report;
}

export function buildReport(data: RoomData): Report {
  const { record, players, events } = data;
  const games = record.games.map((g): ReportGame => {
    const own = events.filter((e) => e.game === g.game);
    const over = own.find((e) => e.type === 'game_over');
    const fallen = own.filter((e) => e.type === 'fate' && e.data.eclipsed).map((e) => e.data.seat as Seat);
    const alive = players.map((p) => p.seat).filter((s) => !fallen.includes(s));
    const dials = (over?.data.dials ?? (g.game === record.gameNo ? data.game?.dials : undefined) ?? {}) as ReportGame['dials'];
    return { game: g.game, startedAt: g.startedAt, endedAt: g.endedAt, winner: g.winner, ranking: [...alive, ...fallen.toReversed()], dials, rounds: buildRounds(own) };
  });
  const stats = Object.fromEntries(players.map((p) => [p.seat, seatStats(p.seat, games, events)]));
  return {
    roomCode: record.roomCode, mode: record.config.mode, config: record.config, aborted: record.aborted,
    startedAt: record.startedAt, finishedAt: record.finishedAt,
    players: players.map((p) => ({ seat: p.seat, name: p.name, model: p.model ?? null, isNpc: p.isNpc, ...(p.isHuman ? { isHuman: true } : {}), everDelegated: p.everDelegated, timeouts: p.totalTimeouts })),
    stats, awards: awards(stats), games,
  };
}

function buildRounds(events: GameEvent[]): ReportRound[] {
  const rounds: ReportRound[] = [];
  let left = 0;
  for (const e of events) {
    const { data, ts } = e;
    if (e.type === 'round') {
      rounds.push({ round: data.round as number, suit: data.suit as Suit, starter: data.starter as Seat, devil: data.devil === true, hands: {}, steps: [] });
      continue;
    }
    const round = rounds.at(-1);
    if (!round) continue;
    if (e.type === 'hand') round.hands[data.seat as Seat] = data.cards as Card[];
    if (e.type === 'play') left = data.left as number;
    const step = toStep(e.type, data, left, ts);
    if (step) round.steps.push(step);
  }
  return rounds;
}

function toStep(type: string, d: Record<string, unknown>, left: number, ts: number): ReportStep | null {
  const seat = d.seat as Seat;
  switch (type) {
    case 'play_detail': return { kind: 'play', seat, cards: d.cards as Card[], verdict: d.verdict as Verdict, left, ts };
    case 'reveal': return { kind: 'call', caller: d.caller as Seat, accused: d.accused as Seat, verdict: d.verdict as Verdict, cards: d.cards as Card[], ts };
    case 'fate': return { kind: 'fate', seat, slot: d.slot as number, eclipsed: d.eclipsed === true, ts };
    case 'timeout': return { kind: 'timeout', seat, ts };
    case 'chat': return { kind: 'chat', seat, text: d.text as string, ts };
    default: return null;
  }
}

function seatStats(seat: Seat, games: ReportGame[], events: GameEvent[]): SeatStats {
  const steps = games.flatMap((g) => g.rounds.flatMap((r) => r.steps));
  const plays = steps.filter((x) => x.kind === 'play' && x.seat === seat) as Extract<ReportStep, { kind: 'play' }>[];
  const calls = steps.filter((x) => x.kind === 'call' && x.caller === seat) as Extract<ReportStep, { kind: 'call' }>[];
  const caught = steps.filter((x) => x.kind === 'call' && x.accused === seat && x.verdict === 'lie').length;
  const bluffs = plays.filter((x) => x.verdict === 'lie').length;
  return {
    plays: plays.length, bluffs, bluffsSafe: Math.max(0, bluffs - caught),
    calls: calls.length, callsRight: calls.filter((x) => x.verdict === 'lie').length,
    faced: steps.filter((x) => x.kind === 'fate' && x.seat === seat).length,
    // 局间和大厅里说的话也算
    chats: events.filter((e) => e.type === 'chat' && e.data.seat === seat).length,
    wins: games.filter((g) => g.winner === seat).length,
  };
}

function awards(stats: Record<Seat, SeatStats>): Award[] {
  const best = (title: string, score: (s: SeatStats) => number, detail: (s: SeatStats) => string): Award[] => {
    const top = Object.entries(stats).map(([seat, s]) => ({ seat: Number(seat), s, score: score(s) })).sort((a, b) => b.score - a.score)[0];
    return top && top.score > 0 ? [{ title, seat: top.seat, detail: detail(top.s) }] : [];
  };
  return [
    ...best('夜的宠儿', (s) => s.wins, (s) => `赢了 ${s.wins} 局`),
    ...best('最会骗人', (s) => s.bluffsSafe, (s) => `${s.bluffs} 次说谎，${s.bluffsSafe} 次蒙混过关`),
    ...best('火眼金睛', (s) => (s.calls > 0 ? s.callsRight + s.callsRight / s.calls : 0), (s) => `质疑 ${s.calls} 次，抓对 ${s.callsRight} 次`),
    ...best('嘴最硬', (s) => s.chats, (s) => `说了 ${s.chats} 句话`),
    ...best('命最大', (s) => s.faced, (s) => `拨了 ${s.faced} 次蚀盘`),
  ];
}
