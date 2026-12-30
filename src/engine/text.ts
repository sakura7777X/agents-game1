// 玩家文字的清洗与计数。目的：玩家写的任何内容都不能冒充荷官消息或系统输出。
const INVISIBLE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
/** 开头出现这些字样会被误认为系统输出，加前缀转义 */
const SYSTEM_LIKE = /^(?:STATUS\s*[:：]|下一步|[[［(（]\s*(?:荷官|仅你可见|闲聊)|——)/iu;

/** 压成一行，去掉看不见的字符和专用括号 */
export function sanitizeInline(raw: string): string {
  const line = raw.replace(/[\r\n\t\u0085\u2028\u2029]+/g, ' ').replace(INVISIBLE, '')
    .replace(/[【〔]/g, '[').replace(/[】〕]/g, ']').replace(/「/g, '『').replace(/」/g, '』')
    .replace(/\s+/g, ' ').trim();
  return line.replace(SYSTEM_LIKE, '＞$&');
}

export function charCount(text: string): number {
  return [...text].length;
}
