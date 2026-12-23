// Lab-only scroll benchmark (11/12). Scrolling by hand gave numbers that could not be compared (each run a different
// speed and length). This scrolls a page by itself, the same way every time — down and up, one sweep every 2 s, for 6 s —
// once per configuration: everything on, then each fps-hunt switch off in turn, then all off. It counts the frames the
// UI thread lost in each run, shows the table in the fps meter and writes it to the log. Temporary, like perfFlags.
import { useSyncExternalStore } from 'react';
import { makeMutable } from 'react-native-reanimated';

export const lostFrames = makeMutable(0); // counted by the fps meter on the UI thread

type Target = (y: number) => void;
const targets: Record<string, Target> = {};
export function registerBenchScroll(name: string, fn: Target) {
  targets[name] = fn;
  return () => {
    if (targets[name] === fn) delete targets[name];
  };
}

export type BenchState = { phase: 'idle' | 'wait' | 'run' | 'done'; note: string; rows: { name: string; lost: number; pct: number }[] };
let state: BenchState = { phase: 'idle', note: '', rows: [] };
const subs = new Set<() => void>();
const set = (s: Partial<BenchState>) => {
  state = { ...state, ...s };
  subs.forEach((f) => f());
};
export function useBench(): BenchState {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state
  );
}
export const clearBench = () => set({ phase: 'idle', note: '', rows: [] });
