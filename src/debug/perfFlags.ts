// Lab-only fps hunt (11/12, Tyson: Library feels stuck at ~40 fps even with frost everywhere).
// One switch per suspect. Turn them off one at a time on the Library tab and watch the fps meter: the switch that brings
// the number back up is the culprit. Every change is written to the log. Temporary: remove once the cause is fixed.
import { useSyncExternalStore } from 'react';
import { makeMutable } from 'react-native-reanimated';
import { kvGet, kvSet } from '../data/db';
import { log } from '../data/applog';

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
function save() {
  dockShrinkOn.value = flags.dockShrink ? 1 : 0;
  try {
    kvSet(KEY, flags);
  } catch {}
  subs.forEach((f) => f());
}
export function setPerfFlag(k: PerfFlag, on: boolean) {
  flags = { ...flags, [k]: on };
  const name = k === 'meter' ? 'Đồng hồ fps' : PERF_FLAGS.find(([id]) => id === k)?.[1] ?? k;
  const off = PERF_FLAGS.filter(([id]) => !flags[id]).map(([, n]) => n);
  log('ui', `dò fps: ${on ? 'BẬT' : 'TẮT'} ${name} · đang tắt: ${off.length ? off.join(', ') : 'không'}`);
  save();
}
export function resetPerfFlags() {
  flags = { ...DEFAULTS, meter: flags.meter };
  log('ui', 'dò fps: bật lại tất cả');
  save();
}
export const perfFlag = (k: PerfFlag) => flags[k];
export const getPerfFlags = () => flags;
// the benchmark flips switches many times: no log line per flip
export function setPerfFlagsQuiet(next: Partial<Flags>) {
  flags = { ...flags, ...next };
  save();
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
