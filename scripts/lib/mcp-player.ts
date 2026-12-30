// 用官方 MCP 客户端扮演一个玩家，打到房间关闭为止。
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

export interface McpPlayer {
  url: string;
  name: string;
  protocol: 'auto' | 'legacy';
  /** 临时房的邀请链接；固定牌桌的地址里已经带着身份，不用填 */
  invite?: string;
  /** 固定牌桌的老玩家：新对话里不再登记，直接等 */
  back?: boolean;
}

export async function playMcp({ url, name, protocol, invite, back }: McpPlayer) {
  const client = new Client({ name: 'mcp-smoke', version: '1.0.0' }, { versionNegotiation: { mode: protocol } });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  const tools = (await client.listTools()).tools;
  const expected = ['nyx_act', 'nyx_join', 'nyx_rules', 'nyx_state', 'nyx_wait'];
  if (tools.map((t) => t.name).sort().join() !== expected.join()) throw new Error('工具列表不对');
  if (!tools.every((t) => t.description?.endsWith('直到它返回 ROOM_CLOSED。'))) throw new Error('工具描述缺少继续等待的提醒');

  let calls = 0;
  let acts = 0;
  const call = async (tool: string, args: Record<string, unknown>) => {
    calls += 1;
    const res = await client.callTool({ name: tool, arguments: args });
    const texts = (res.content as { type: string; text: string }[]).map((c) => c.text);
    return { text: texts[0] ?? '', info: JSON.parse(texts[1] ?? '{}') as Record<string, any>, isError: res.isError === true };
  };

  let token: string | undefined;
  if (invite) {
    const bad = await call('nyx_join', { invite: 'not a link', name });
    if (!bad.isError) throw new Error('参数错误应当标记 isError');
    token = (await call('nyx_join', { invite, name, model: 'mcp-smoke' })).info.token as string;
  } else if (!back) {
    const joined = await call('nyx_join', { name, model: 'mcp-smoke' });
    if (joined.isError) throw new Error(joined.text);
  }
  await call('nyx_rules', { token });
  await call('nyx_state', { token, full: true });
  for (;;) {
    const turn = await call('nyx_wait', { token, max_wait_sec: 45 });
    if (!turn.text.startsWith('STATUS: ')) throw new Error(`输出格式不对：${turn.text}`);
    if (/下一步：wolf /.test(turn.text)) throw new Error(`提示没有换成工具写法：${turn.text}`);
    if (turn.info.status === 'ROOM_CLOSED') {
      return { name, protocol: client.getNegotiatedProtocolVersion(), calls, acts, end: turn.text.match(/你的战绩：(.*?)。/)?.[1] ?? '' };
    }
    if (!turn.info.pending) continue;
    const { action, options = [] } = turn.info.pending as { action: string; options?: (string | number)[] };
    const target = options.filter((x) => typeof x === 'number' && x > 0)[0] ?? 0;
    const args: Record<string, unknown> = { token, action };
    if (action === 'speak') args.text = `我是 ${name}，先听后面发言。过。`;
    else if (action === 'witch') args.choice = 'none';
    else if (action === 'sheriff' || action === 'order') args.choice = options[0];
    else if (action === 'extra') args.choice = acts % 2 === 0 ? 'yes' : 'no';
    else if (action === 'nyx_chat') args.text = '我建议先刀发言好的';
    else args.target = target;
    const done = await call('nyx_act', args);
    if (done.isError) throw new Error(`动作被拒绝：${done.text}`);
    acts += 1;
  }
}
