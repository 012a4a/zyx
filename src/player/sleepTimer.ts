// Sleep timer (feedback from Danvez, 05/12): stop the music after N minutes, or when the current song ends.
//  - 'at': the last 30 s fade out, then playback pauses and the volume comes back for next time.
//  - 'endOfTrack': pauses as the current song ends (crossfade is skipped so the next song never starts).
// Driven by the player's own status updates (every 0.5 s while playing, also in the background), so it does not depend
// on JS timers that the OS may throttle. Nothing to do while paused: a timer that ran out while paused is just cleared.
import { useSyncExternalStore } from 'react';
import { audio } from '../music/lazy';

export type SleepTimer = { kind: 'off' } | { kind: 'at'; endsAt: number; minutes: number } | { kind: 'endOfTrack' };

const FADE_MS = 30_000;
let lastPlaying = false; // playing state at the previous status update
let state: SleepTimer = { kind: 'off' };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function setFade(f: number) {
  try {
    audio().setSleepFade(f);
  } catch {}
}

export function setSleepTimer(next: SleepTimer) {
  state = next;
  setFade(1);
  emit();
}
export function sleepMinutes(minutes: number) {
  setSleepTimer({ kind: 'at', endsAt: Date.now() + minutes * 60_000, minutes });
}
export function sleepAtEndOfTrack() {
  setSleepTimer({ kind: 'endOfTrack' });
}
export function cancelSleepTimer() {
  if (state.kind !== 'off') setSleepTimer({ kind: 'off' });
}
export function getSleepTimer() {
  return state;
}
// Crossfade would start the next song 6 s early; the end-of-track timer has to let the song end alone
export function sleepBlocksCrossfade() {
  return state.kind === 'endOfTrack';
}

// Called on every player status. Returns a short reason when it paused, for the log
export function sleepTick(playing: boolean, time: number, duration: number, pause: () => void): string | null {
  const wasPlaying = lastPlaying;
  lastPlaying = playing;
  const s = state;
  if (s.kind === 'off') return null;
  if (s.kind === 'at') {
    const left = s.endsAt - Date.now();
    if (left <= 0) {
      // Only stop when it ran out during playback. If it ran out while paused (no status updates then), the first
      // update after pressing play would otherwise pause the song again right away
      const stop = playing && wasPlaying;
      if (stop) pause();
      setSleepTimer({ kind: 'off' });
      return stop ? `sleep timer ${s.minutes} min: time up → pause` : null;
    }
    setFade(playing && left < FADE_MS ? left / FADE_MS : 1);
    return null;
  }
  // endOfTrack
  if (playing && duration > 1 && duration - time < 1.1) {
    pause();
    setSleepTimer({ kind: 'off' });
    return 'sleep timer end of song: song ended → pause';
  }
  return null;
}

export function useSleepTimer(): SleepTimer {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state
  );
}
