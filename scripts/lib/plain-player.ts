// 只用普通网页请求（网址直连）扮演一个玩家，并且只照“下一步”里写的网址做，用来检查提示是否写得够清楚。
export async function playPlain(base: string, name: string): Promise<{ name: string; acts: number }> {
  const call = async (method: string, path: string, body?: string) => (await fetch(base + path, { method, body })).text();
  const joined = await call('POST', '/join', name);
  if (!joined.startsWith('STATUS: OK')) throw new Error(joined);
  let acts = 0;
  for (;;) {
    const turn = await call('GET', '/wait/45');
    if (turn.startsWith('STATUS: ROOM_CLOSED')) return { name, acts };
    if (!turn.startsWith('STATUS: YOUR_TURN')) continue;
    const next = turn.split('下一步：').at(-1)?.split('\n')[0] ?? '';
    const steps = [...next.matchAll(/POST 你的地址(\/play\/编号|\/call)/g)].map((m) => m[1] as string);
    if (steps.length === 0) throw new Error(`看不懂的下一步：${turn}`);
    const step = steps[acts % 4 === 3 ? steps.length - 1 : 0] as string;
    const done = await call('POST', step.replace('编号', '1'), acts % 2 === 0 ? '你们尽管猜' : undefined);
    if (!done.startsWith('STATUS: OK') && !/NOT_YOUR_TURN|WRONG_PHASE/.test(done)) throw new Error(`动作被拒绝：${step}\n${done}`);
    acts += 1;
  }
}
