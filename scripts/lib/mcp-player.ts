// 用官方 MCP 客户端扮演一个玩家，打到房间关闭为止。
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

export interface McpPlayer {
  url: string;
  name: string;
  protocol: 'auto' | 'legacy';
  /** 临时房的邀请链接；固定牌桌的地址里已经带着身份，不用填 */
  invite?: string;
}
const TOOLS = ['nyx_call', 'nyx_join', 'nyx_play', 'nyx_rules', 'nyx_say', 'nyx_state', 'nyx_wait'];

export async function playMcp({ url, name, protocol, invite }: McpPlayer) {
  const client = new Client({ name: 'mcp-smoke', version: '1.0.0' }, { versionNegotiation: { mode: protocol } });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  const tools = (await client.listTools()).tools;
  if (tools.map((t) => t.name).sort().join() !== TOOLS.join()) throw new Error('工具列表不对');
  if (!tools.every((t) => t.description?.endsWith('直到它返回 ROOM_CLOSED。'))) throw new Error('工具描述缺少继续等待的提醒');

  let acts = 0;
  const call = async (tool: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name: tool, arguments: args });
    const texts = (res.content as { type: string; text: string }[]).map((c) => c.text);
    return { text: texts[0] ?? '', info: JSON.parse(texts[1] ?? '{}') as Record<string, any>, isError: res.isError === true };
  };

  let token: string | undefined;
  if (invite) {
    const bad = await call('nyx_join', { invite: 'not a link', name });
    if (!bad.isError) throw new Error('参数错误应当标记 isError');
    token = (await call('nyx_join', { invite, name, model: 'mcp-smoke' })).info.token as string;
  } else {
    const joined = await call('nyx_join', { name, model: 'mcp-smoke' });
    if (joined.isError) throw new Error(joined.text);
  }
  await call('nyx_rules', { token });
  await call('nyx_state', { token, full: true });
  for (;;) {
    const turn = await call('nyx_wait', { token, max_wait_sec: 45 });
    if (!turn.text.startsWith('STATUS: ')) throw new Error(`输出格式不对：${turn.text}`);
    if (/下一步：nyx /.test(turn.text)) throw new Error(`提示没有换成工具写法：${turn.text}`);
    if (turn.info.status === 'ROOM_CLOSED') return { name, protocol: client.getNegotiatedProtocolVersion(), acts };
    if (turn.info.status === 'NO_ROOM') throw new Error('还没开房就在等');
    if (turn.info.canCall === undefined) continue;
    const shouldCall = turn.info.canCall && (!turn.info.canPlay || acts % 3 === 2);
    const say = acts % 2 === 0 ? `${name} 从不骗人，你信吗` : undefined;
    const done = shouldCall ? await call('nyx_call', { token, say }) : await call('nyx_play', { token, cards: [1], say });
    // 正好超时被代打时会被拒绝，不算错
    if (done.isError && !['NOT_YOUR_TURN', 'WRONG_PHASE'].includes(done.info.code as string)) throw new Error(`动作被拒绝：${done.text}`);
    acts += 1;
  }
}
