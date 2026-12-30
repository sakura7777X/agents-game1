// 只用普通网页请求（网址直连）扮演一个玩家，并且只照“下一步”里写的网址做，用来检查提示是否写得够清楚。
export async function playPlain(base: string, name: string, back = false): Promise<{ name: string; acts: number }> {
  const call = async (method: string, path: string, body?: string) => {
    const res = await fetch(base + path, { method, body });
    return res.text();
  };
  if (!back) {
    const joined = await call('POST', '/join', name);
    if (!joined.startsWith('STATUS: OK')) throw new Error(joined);
  }
  let acts = 0;
  for (;;) {
    const turn = await call('GET', '/wait/45');
    if (turn.startsWith('STATUS: ROOM_CLOSED')) return { name, acts };
    if (!turn.startsWith('STATUS: YOUR_TURN')) continue;
    const next = turn.split('下一步：').at(-1)?.split('\n')[0] ?? '';
    // 有几种选择时取最后一种（none / no / stay / pass 等保守选项）
    const step = [...next.matchAll(/POST 你的地址(\/[\w/]+(?:座位号)?)(（正文写)?/g)].at(-1);
    if (!step?.[1]) throw new Error(`看不懂的下一步：${turn}`);
    const target = /(?:可选|可投|可刀)：(\d+)/.exec(turn)?.[1] ?? '0';
    const done = await call('POST', step[1].replace('座位号', target), step[2] ? `我是 ${name}，先听听大家的。过。` : undefined);
    if (!done.startsWith('STATUS: OK')) throw new Error(`动作被拒绝：${step[1]}\n${done}`);
    acts += 1;
  }
}
