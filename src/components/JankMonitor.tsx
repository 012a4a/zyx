import React from 'react';

// ZYX measured its own speed here (slow renders, dropped frames, how smooth each animation was) and wrote it to the
// log as [jank] / [perf] / [motion] lines. Seas does not need that debugging, and it cost a little battery, so these
// are now empty: the calls spread through the app stay, and do nothing.

export function markRender(_name: string) {}
export function useRenderProbe(_name: string, _deps: Record<string, unknown>) {}
export function beginMotion(_label: string, _note = '') {}
export function endMotion(_extra = '') {}
export function beginMotionAny(_label: string, _note = '') {}
export function endMotionAny(_extra = '') {}
export function setPerfInfo(_s: string) {}

// How much memory the JS engine uses, for the app log's startup line
export function heapMB() {
  try {
    const st = (globalThis as any).HermesInternal?.getInstrumentedStats?.();
    const b = st?.js_heapSize ?? st?.js_allocatedBytes;
    return typeof b === 'number' ? `${Math.round(b / 1048576)}MB` : '';
  } catch {
    return '';
  }
}

export function JankMonitor() {
  return null;
}

export function Prof({ children }: { id: string; children: React.ReactNode }) {
  return <>{children}</>;
}
