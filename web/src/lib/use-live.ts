// 直播数据：不断长轮询，把新事件接到已有列表后面。
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type Live, type LiveSource } from './api.ts';

export interface LiveState {
  live: Live | null;
  events: Live['events'];
  /** 服务器时间减本机时间，用来算准倒计时 */
  clockOffset: number;
  error: ApiError | null;
}

const RETRY_MS = 2_000;

/** source 为 null：没有可看的，什么也不请求 */
export function useLive(source: LiveSource | null): LiveState {
  const { code = '', watchKey = null, god = false, token } = source ?? {};
  const off = source === null;
  const [state, setState] = useState<LiveState>({ live: null, events: [], clockOffset: 0, error: null });
  const events = useRef<Live['events']>([]);
  const room = useRef('');

  useEffect(() => {
    if (off) return;
    const abort = new AbortController();
    // 只是切换上帝视角时，已有的消息不用重来
    if (room.current !== code) { events.current = []; room.current = code; }
    void (async () => {
      let revision = 0;
      while (!abort.signal.aborted) {
        try {
          const live = await api.live({ code, watchKey, god, token }, events.current.at(-1)?.seq ?? 0, revision, abort.signal);
          revision = live.revision;
          const last = events.current.at(-1)?.seq ?? 0;
          const fresh = live.events.filter((e) => e.seq > last);
          if (fresh.length > 0) events.current = [...events.current, ...fresh];
          setState({ live, events: events.current, clockOffset: live.now - Date.now(), error: null });
        } catch (err) {
          if (abort.signal.aborted) return;
          const error = err instanceof ApiError ? err : new ApiError(0, String(err));
          setState((s) => ({ ...s, error }));
          if (error.status === 401 || error.status === 403 || error.status === 404) return;
          await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
        }
      }
    })();
    return () => abort.abort();
  }, [off, code, watchKey, god, token]);

  return state;
}

/** 每半秒刷新一次的当前服务器时间 */
export function useServerNow(clockOffset: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  return now + clockOffset;
}
