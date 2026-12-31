import { describe, expect, it } from 'vitest';
import { buildDeck, canSee, cardName, hostView, publicView, verdictOf, viewFor } from '../../src/engine/index.ts';
import { call, cards, play, Table } from './helpers.ts';

/** 把所有人的蚀盘摆成“第 n 次才全食” */
const fates = (t: Table, list: Record<number, [fate: number, used: number]>) => {
  for (const [seat, [fate, used]] of Object.entries(list)) t.state.dials[Number(seat)] = { fate, used };
};

describe('牌', () => {
  it('20 张：日星月各 6，Nyx、Hemera 各 1；恶魔牌生效时，只有本轮牌型里的一张带印', () => {
    const count = (deck: ReturnType<typeof buildDeck>, k: string) => deck.filter((c) => c.kind === k).length;
    const deck = buildDeck('star');
    expect(deck).toHaveLength(20);
    expect(['sun', 'star', 'moon', 'nyx', 'hemera'].map((k) => count(deck, k))).toEqual([6, 6, 6, 1, 1]);
    expect(deck.filter((c) => c.mark).map((c) => c.kind)).toEqual(['star']);
    expect(buildDeck(null).some((c) => c.mark)).toBe(false);
  });
  it('每人 5 张，牌型随机，第一手不能质疑', () => {
    const t = new Table();
    expect(Object.values(t.state.hands).map((h) => h.length)).toEqual([5, 5, 5, 5]);
    t.tick();
    expect(t.do(t.state.turn as number, call).error?.code).toBe('CANNOT_CALL');
  });
  it('真假判定：万能牌算真；掺一张假的就算假；恶魔牌单独算', () => {
    expect(verdictOf(cards('snh'), 'sun', false)).toBe('truth');
    expect(verdictOf(cards('sm'), 'sun', false)).toBe('lie');
    expect(verdictOf(cards('S'), 'sun', true)).toBe('devil');
    expect(verdictOf(cards('S'), 'sun', false)).toBe('truth');
    expect(verdictOf(cards('M'), 'sun', true)).toBe('lie');
  });
});

describe('出牌', () => {
  it('只收 1–3 张、不重复、在手牌范围内，且要轮到自己', () => {
    const t = new Table().arrange('sun', { 1: 'sssss', 2: 'mmmmm', 3: 'ttttt', 4: 'nhsmt' }, 1);
    expect(t.do(2, play(1)).error?.code).toBe('NOT_YOUR_TURN');
    for (const bad of [play(), play(1, 2, 3, 4), play(1, 1), play(6), play(0)]) expect(t.do(1, bad).error?.code).toBe('BAD_CARDS');
    expect(t.do(1, play(1, 3)).error).toBeUndefined();
    expect(t.state.hands[1]).toHaveLength(3);
    expect(t.state.turn).toBe(2);
  });
  it('没牌的人跳过；只剩一人有牌时必须质疑', () => {
    const t = new Table().arrange('sun', { 1: 's', 2: '', 3: 'mm', 4: '' }, 1);
    t.do(1, play(1));
    expect(t.state.turn).toBe(3);
    expect(t.do(3, play(1)).error?.code).toBe('MUST_CALL');
    expect(t.do(3, call).error).toBeUndefined();
  });
  it('超时：系统随机扣一张；必须质疑时替他质疑', () => {
    const t = new Table().arrange('sun', { 1: 'sm', 2: 'mm', 3: '', 4: '' }, 1);
    t.tick();
    expect(t.state.last).toMatchObject({ seat: 1 });
    expect(t.state.last?.cards).toHaveLength(1);
    t.arrange('sun', { 1: '', 2: 'mm', 3: '', 4: '' }, 2);
    t.tick();
    expect(t.state.call).toMatchObject({ caller: 2, accused: 1 });
  });
});

describe('质疑与蚀盘', () => {
  it('抓到说谎：说谎的人拨盘，活下来并先出', () => {
    const t = new Table().arrange('sun', { 1: 'ssm', 2: 'mmm', 3: 'ttt', 4: 'nnn' }, 1);
    fates(t, { 1: [6, 0], 2: [6, 0], 3: [6, 0], 4: [6, 0] });
    t.do(1, play(1, 3));
    t.do(2, call);
    t.settle();
    expect(t.find('reveal')[0]?.data).toMatchObject({ verdict: 'lie', queue: [1] });
    expect(t.state.dials[1]?.used).toBe(1);
    expect(t.state).toMatchObject({ round: 2, turn: 1 });
  });
  it('只翻上一手：更早的假牌不算', () => {
    const t = new Table().arrange('sun', { 1: 'mmm', 2: 'sss', 3: 'ttt', 4: 'nnn' }, 1);
    fates(t, { 1: [6, 0], 2: [6, 0], 3: [6, 0], 4: [6, 0] });
    t.do(1, play(1));
    t.do(2, play(1));
    t.do(3, call);
    t.settle();
    expect(t.find('reveal')[0]?.data).toMatchObject({ verdict: 'truth', accused: 2, queue: [3] });
    expect(t.state.turn).toBe(3);
  });
  it('进度跨轮保留；拨到全食就出局，由下一位先出', () => {
    const t = new Table().arrange('sun', { 1: 'mmm', 2: 'sss', 3: 'ttt', 4: 'nnn' }, 1);
    fates(t, { 1: [3, 2], 2: [6, 0], 3: [6, 0], 4: [6, 0] });
    t.do(1, play(1));
    t.do(2, call);
    t.settle();
    expect(t.state.alive[1]).toBe(false);
    expect(t.state.turn).toBe(2);
    expect(Object.keys(t.state.hands)).toEqual(['2', '3', '4']);
  });
  it('只剩一人就结束，蚀盘位置这时才公布', () => {
    const t = new Table('classic', 2).arrange('sun', { 1: 'mmm', 2: 'sss' }, 1);
    fates(t, { 1: [1, 0], 2: [6, 0] });
    t.do(1, play(1));
    t.do(2, call);
    expect(JSON.stringify(t.events)).not.toContain('fate"');
    t.settle();
    expect(t.state.result?.winner).toBe(2);
    expect(t.find('game_over')[0]?.data).toMatchObject({ winner: 2, dials: { 1: { fate: 1 } } });
  });
});

describe('恶魔模式', () => {
  const setup = (hands: Record<number, string>) => {
    const t = new Table('devil').arrange('sun', hands, 1, true);
    fates(t, { 1: [6, 0], 2: [6, 0], 3: [6, 0], 4: [6, 0] });
    return t;
  };
  it('恶魔牌只能单独出；别的牌型带印的是普通牌', () => {
    const t = setup({ 1: 'SsM', 2: 'mmm', 3: 'ttt', 4: 'nnn' });
    expect(t.do(1, play(1, 2)).error?.code).toBe('BAD_CARDS');
    expect(t.do(1, play(2, 3)).error).toBeUndefined();
  });
  it('被翻开：出牌的人不罚，其他活着的人各拨一次，手里没牌的也算', () => {
    const t = setup({ 1: 'Ss', 2: 'mmm', 3: '', 4: 'nnn' });
    t.do(1, play(1));
    t.do(2, call);
    t.settle();
    expect(t.find('reveal')[0]?.data).toMatchObject({ verdict: 'devil', queue: [2, 3, 4] });
    expect([1, 2, 3, 4].map((x) => t.state.dials[x]?.used)).toEqual([0, 1, 1, 1]);
    expect(t.state.turn).toBe(2);
  });
  it('发牌时只有本轮牌型带印；文字里只有它叫恶魔牌', () => {
    for (let seed = 1; seed < 60; seed++) {
      const t = new Table('devil', 4, seed);
      const all = Object.values(t.state.hands).flat();
      expect(all.filter((c) => c.mark).every((c) => c.kind === t.state.suit)).toBe(true);
      const text = t.events.map((e) => e.text).join();
      expect(text).not.toContain('带印');
      expect((text.match(/（恶魔牌）/g) ?? []).length).toBe(all.filter((c) => c.mark).length);
    }
    // 旧版本留下的局面：别的牌型上的印记不再显示
    expect(cardName({ kind: 'moon', mark: true }, 'sun', true)).toBe('月亮');
  });
  it('没人质疑就什么都不发生', () => {
    const t = setup({ 1: 'Ss', 2: 'sss', 3: 'ttt', 4: 'nnn' });
    t.do(1, play(1));
    t.do(2, play(1));
    t.do(3, call);
    t.settle();
    expect(t.find('reveal')[0]?.data).toMatchObject({ verdict: 'truth', queue: [3] });
  });
  it('其他人同时被带走，出恶魔牌的人获胜', () => {
    const t = setup({ 1: 'Ss', 2: 'mmm', 3: 'ttt', 4: 'nnn' });
    fates(t, { 2: [1, 0], 3: [2, 1], 4: [6, 5] });
    t.do(1, play(1));
    t.do(2, call);
    t.settle();
    expect(t.state.result?.winner).toBe(1);
  });
  it('不足 3 人存活时失效', () => {
    const t = new Table('devil', 2);
    expect(t.state.devil).toBe(false);
    expect(Object.values(t.state.hands).flat().some((c) => c.mark)).toBe(false);
  });
});

describe('谁能看到什么', () => {
  it('公开视图没有任何手牌、扣下的牌和蚀盘位置', () => {
    const t = new Table('devil').arrange('sun', { 1: 'Ssm', 2: 'mmm', 3: 'ttt', 4: 'nnn' }, 1, true);
    t.do(1, play(3));
    const pub = JSON.stringify(publicView(t.state, t.ctx()));
    expect(pub).not.toMatch(/kind|fate|mark|verdict/);
    expect(viewFor(t.state, 2, t.ctx()).me.hand).toEqual(cards('mmm'));
    expect(JSON.stringify(hostView(t.state, t.ctx()))).not.toContain('fate');
    t.do(2, call);
    // 喊出质疑、还没翻牌时，结果也不能提前泄露
    expect(JSON.stringify(publicView(t.state, t.ctx()))).not.toMatch(/verdict|lie|truth/);
    expect(t.events.filter((e) => e.type === 'play_detail').every((e) => !canSee(e, 1))).toBe(true);
  });
});
