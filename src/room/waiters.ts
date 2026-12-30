// 长轮询等待队列。房间有任何变化就全部叫醒，由各自重新判断该不该返回。
/** who：座位号、玩家编号，或 null（房主直播页） */
type Who = string | number | null;

export class Waiters {
  private readonly items = new Set<{ who: Who; wake: () => void }>();

  /** 等到有变化或到点 */
  wait(who: Who, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const item = {
        who,
        wake: () => {
          clearTimeout(timer);
          this.items.delete(item);
          resolve();
        },
      };
      const timer = setTimeout(item.wake, Math.max(0, ms));
      this.items.add(item);
    });
  }

  wakeAll(): void {
    for (const item of [...this.items]) item.wake();
  }

  has(who: Who): boolean {
    return [...this.items].some((x) => x.who === who);
  }
}
