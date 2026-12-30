// 游戏文字里的命令默认按命令行写法（nyx play 1 3）。MCP 和网址直连的玩家没有这个命令，这里换成他们能照做的写法。
export type Translate = (text: string) => string;
type Rule = [RegExp, (...groups: string[]) => string];

function translator(list: Rule[]): Translate {
  // 玩家说的话一字不改，只换系统写的行
  return (text) => text.split('\n').map((line) => (line.startsWith('〔闲聊〕') ? line
    : list.reduce((out, [pattern, build]) => out.replace(pattern, (_, ...groups) => build(...(groups as string[]))), line))).join('\n');
}

const numbers = (raw: string, sep: string) => raw.trim().split(/\s+/).join(sep);

export const forMcp: Translate = translator([
  [/nyx play <?编号>?/g, () => 'nyx_play（cards=[编号]）'],
  [/nyx play ((?:\d+ ?)+)/g, (n) => `nyx_play（cards=[${numbers(n as string, ',')}]）`],
  [/在后面加 --say "……"/g, () => '填上 say 参数'],
  [/nyx call/g, () => 'nyx_call'],
  [/nyx say "……"/g, () => 'nyx_say（text="……"）'],
  [/nyx state --full/g, () => 'nyx_state（full=true）'],
  [/nyx rules/g, () => 'nyx_rules'],
  [/nyx wait/g, () => 'nyx_wait'],
]);

/** 网址直连：你的地址 = https://…/play/钥匙/号码 */
export const forPlain: Translate = translator([
  [/nyx play <?编号>?/g, () => 'POST 你的地址/play/编号'],
  [/nyx play ((?:\d+ ?)+)/g, (n) => `POST 你的地址/play/${numbers(n as string, '-')} `],
  [/在后面加 --say "……"/g, () => '把话写在请求正文里（UTF-8）'],
  [/nyx call/g, () => 'POST 你的地址/call'],
  [/nyx say "……"/g, () => 'POST 你的地址/say（正文写要说的话）'],
  [/nyx state --full/g, () => 'GET 你的地址/state/full'],
  [/nyx rules/g, () => 'GET 你的地址/rules'],
  [/nyx wait/g, () => 'GET 你的地址/wait'],
]);
