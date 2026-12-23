// Crash catcher: on the launch after the app crashed or was closed by the system while on screen (the previous run's
// log stopped without "app → background"), the clues go into this run's log, where Settings › Log shows them: where
// the app was, how much JS memory it used, and its last steps. Logs are scrubbed of IP addresses and stream URL
// tokens before they are shown or shared.
import type { LogLine } from './applog';

export function scrubLog(text: string): string {
  return text
    .replace(/(https?:\/\/[^\s?]*googlevideo\.com[^\s?]*)\?\S*/g, '$1?…') // stream URLs carry ip=, signatures, tokens
    .replace(/([?&](?:ip|ipbits|sig|signature|lsig|key|token|pot)=)[^&\s]*/gi, '$1•')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '•.•.•.•') // IPv4
    .replace(/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, '•:•:•'); // IPv6
}

// previousSession = the persisted log lines of the run before this one (captured by installAppLog)
export function reportPreviousRun(previousSession: LogLine[]) {
  if (__DEV__ || !previousSession.length) return;
  const last = previousSession[previousSession.length - 1];
  // the last thing the previous run logged was not going to the background: it crashed or was closed by the system
  if (/app → (background|inactive|reload)/.test(last.msg) || last.bg) return;
  try {
    const L = require('./applog') as typeof import('./applog');
    L.markCrash(last.t); // shows a crash badge on that day in Settings › Log
    L.log('error', `previous run crashed or was closed by the system after ${L.fmtTime(last.t)}`);
    const a = L.previousAlive;
    if (a) L.log('error', `  it was on: ${a.on || '?'}${a.heapMb != null ? ` · JS memory ${a.heapMb} MB` : ''}`);
    L.log('error', '  its last steps:');
    for (const l of previousSession.slice(-20)) L.log('error', `  ↳ ${L.fmtTime(l.t)} [${l.tag}] ${scrubLog(l.msg).slice(0, 160)}`);
  } catch {}
}
