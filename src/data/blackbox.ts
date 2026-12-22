// BLACK BOX: makes sure the app's own log reaches Sentry when something goes wrong, without the user doing anything.
//
//  1. Right away, when the app shows warning signs (iOS low-memory warning, a freeze of 2 s or more, a fatal JS
//     error): a snapshot of the last 300 log lines is sent immediately, so we have it even if the app then dies
//     and the user never opens it again. At most one snapshot per reason every 5 minutes, and freeze / memory /
//     killed reports at most once per day per phone (29/11: they were most of Sentry's weekly error count).
//     Freeze, killed and memory reports are also sampled (2/12: the free Sentry quota ran out in two days with ~1,500
//     phones a day). The full log of every phone still reaches Supabase; crashes and fatal errors are never sampled.
//  2. On the next launch after a crash (Sentry.crashedLastRun) or after the app was killed while it was in the
//     foreground (no "app → background" before the log stopped): the whole previous session's log is sent.
//
// Native crashes cannot send anything at the moment of the crash (the OS is killing the process), which is why
// point 2 exists. Logs are scrubbed of IP addresses and stream URL tokens before they leave the phone.
import * as Sentry from '@sentry/react-native';
import { getLog, logToText, type LogLine } from './applog';

const SNAPSHOT_LINES = 300;
const SESSION_LINES = 800;
const THROTTLE_MS = 5 * 60 * 1000;
const lastSent = new Map<string, number>();
// Warning-level reports: one per reason per day on each phone. Crashes and fatal JS errors are always sent
const DAILY = new Set(['memory', 'freeze', 'killed']);
const DAILY_KEY = 'zyx.blackboxDay';
// Share of phones that send each warning-level report (anything not listed here is always sent)
const SAMPLE_RATE: Record<string, number> = { freeze: 0.05, killed: 0.2, memory: 0.2 };

// True when this report must not be sent: already decided today, or this phone is sampled out.
// The first report of the day decides for the whole day, so a phone that is sampled out stays out until
// tomorrow instead of getting a new chance at every freeze.
function skipReport(reason: string): boolean {
  if (!DAILY.has(reason)) return false;
  try {
    const db = require('./db') as typeof import('./db');
    const day = new Date().toDateString();
    const seen = db.kvGet<Record<string, string>>(DAILY_KEY) ?? {};
    if (seen[reason] === day) return true;
    db.kvSet(DAILY_KEY, { ...seen, [reason]: day });
  } catch {}
  return Math.random() >= (SAMPLE_RATE[reason] ?? 1);
}

export function scrubLog(text: string): string {
  return text
    .replace(/(https?:\/\/[^\s?]*googlevideo\.com[^\s?]*)\?\S*/g, '$1?…') // stream URLs carry ip=, signatures, tokens
    .replace(/([?&](?:ip|ipbits|sig|signature|lsig|key|token|pot)=)[^&\s]*/gi, '$1•')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '•.•.•.•') // IPv4
    .replace(/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, '•:•:•'); // IPv6
}

function send(reason: string, title: string, lines: LogLine[], level: Sentry.SeverityLevel) {
  try {
    if (!lines.length || skipReport(reason)) return;
    const text = scrubLog(logToText(lines));
    Sentry.withScope((scope) => {
      scope.setTag('blackbox', reason);
      // One Sentry issue per kind of report (the title carries the details, which used to split them into many)
      scope.setFingerprint(['zyx-blackbox', reason]);
      scope.setExtra('log_lines', lines.length);
      scope.setExtra('sample_rate', SAMPLE_RATE[reason] ?? 1); // to scale the counts back up when reading Sentry
      scope.addAttachment({ filename: `zyx-log-${reason}.txt`, data: text, contentType: 'text/plain' });
      Sentry.captureMessage(`Seas log · ${title}`, level);
    });
  } catch {}
}

// Point 1: called by the app log when a warning sign is logged
export function blackBoxSnapshot(reason: 'memory' | 'freeze' | 'fatal' | 'test', detail: string) {
  if (__DEV__) return;
  const now = Date.now();
  if (reason !== 'test' && now - (lastSent.get(reason) ?? 0) < THROTTLE_MS) return;
  lastSent.set(reason, now);
  send(reason, `${reason}: ${detail.slice(0, 80)}`, getLog().slice(-SNAPSHOT_LINES), reason === 'fatal' ? 'error' : 'warning');
}

// Point 2: previousSession = the persisted log lines of the run before this one (captured by installAppLog)
export async function reportPreviousRun(previousSession: LogLine[]) {
  if (__DEV__ || !previousSession.length) return;
  let crashed: boolean | null = null;
  try {
    crashed = await Sentry.crashedLastRun();
  } catch {}
  const last = previousSession[previousSession.length - 1];
  // killed in the foreground: the last thing the previous run logged was not going to the background
  const killed = !/app → (background|inactive|reload)/.test(last.msg) && !last.bg;
  if (!crashed && !killed) return;
  try {
    const L = require('./applog') as typeof import('./applog');
    L.markCrash(last.t); // shows a crash badge on that day in Settings › Log
    L.log('error', `previous run ${crashed ? 'crashed' : 'was closed by the system'} after ${L.fmtTime(last.t)}`);
    // Crash catcher (Seas, 22/12): Sentry is off in Seas, so the clues go into this run's log, where Settings › Log
    // shows them: where the app was, how much JS memory it used, and its last steps
    const a = L.previousAlive;
    if (a) L.log('error', `  it was on: ${a.on || '?'}${a.heapMb != null ? ` · JS memory ${a.heapMb} MB` : ''}`);
    L.log('error', '  its last steps:');
    for (const l of previousSession.slice(-20)) L.log('error', `  ↳ ${L.fmtTime(l.t)} [${l.tag}] ${scrubLog(l.msg).slice(0, 160)}`);
  } catch {}
  send(
    crashed ? 'crash' : 'killed',
    crashed ? 'log before the crash (previous run)' : 'log before the app was closed by the system (previous run)',
    previousSession.slice(-SESSION_LINES),
    crashed ? 'error' : 'warning'
  );
}
