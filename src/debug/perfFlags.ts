// Lab-only fps hunt (11/12, Tyson: Library feels stuck at ~40 fps even with frost everywhere).
// One switch per suspect. Turn them off one at a time on the Library tab and watch the fps meter: the switch that brings
// the number back up is the culprit. Every change is written to the log. Temporary: remove once the cause is fixed.
import { useSyncExternalStore } from 'react';
import { makeMutable } from 'react-native-reanimated';
import { kvGet } from '../data/db';

export const PERF_FLAGS = [
  ['headerBlur', 'Dải blur đầu trang khi cuộn (ScrollEdge)'],
  ['heroMask', 'Góc khuyết thẻ hồ sơ (mask SVG)'],
  ['frostBlur', 'Lớp blur của mọi ô frosted (giữ màu, bỏ blur)'],
  ['ambient', 'Hiệu ứng nền chạy liên tục (tuyết, lá, cảnh)'],
  ['dockShrink', 'Dock tự thu nhỏ khi cuộn'],
] as const;
export type PerfFlag = (typeof PERF_FLAGS)[number][0] | 'meter';
type Flags = Record<PerfFlag, boolean>;

const KEY = 'debug:perfFlags';
const DEFAULTS = { ...(Object.fromEntries(PERF_FLAGS.map(([k]) => [k, true])) as Record<string, boolean>), meter: false } as Flags;
let flags: Flags = { ...DEFAULTS, ...(safeGet() ?? {}) };
const subs = new Set<() => void>();

function safeGet(): Partial<Flags> | null {
  try {
    return kvGet<Partial<Flags>>(KEY);
  } catch {
    return null;
  }
}
// read on the UI thread (dockCollapse.ts): 1 = the dock may shrink while a page scrolls
export const dockShrinkOn = makeMutable(flags.dockShrink ? 1 : 0);
export function usePerfFlags(): Flags {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => flags
  );
}
