import { afterEach, expect, it, vi } from 'vitest';
import { savedSeat, saveSeat } from '../../web/src/lib/seat.ts';

afterEach(() => vi.unstubAllGlobals());

it('浏览器不让存东西时，座位留在内存里', () => {
  const deny = () => { throw new Error('SecurityError'); };
  vi.stubGlobal('localStorage', { getItem: deny, setItem: deny, removeItem: deny });
  saveSeat('AAAAAA', { token: 't', back: '/join/t/K' });
  expect(savedSeat('AAAAAA')).toEqual({ token: 't', back: '/join/t/K' });
  expect(savedSeat('BBBBBB')).toBeNull();
  saveSeat('AAAAAA', null);
  expect(savedSeat('AAAAAA')).toBeNull();
});
