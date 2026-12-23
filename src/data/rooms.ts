// Music rooms (04/12), backed by Supabase (supabase/015_music_rooms.sql).
// The exported names and types are the contract the screens were built on (they first ran on an in-memory mock).
//
// How a room stays in sync: the host's phone writes what is playing (song, position, paused) with room_set_playing;
// the server stamps the time. Every phone in the room listens to that one row over Realtime and plays the song from
// YouTube itself (RoomSync follows it). Chat rows arrive the same way. Reactions go over a broadcast channel and are
// batched (free plan: 100 Realtime messages per second for the whole project, each message counts once per receiver).
import { useEffect, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { Track } from './mock';
import { cacheGet, cacheSet } from './db';
import { log } from './applog';

const sb = () => (require('../backend/supabase') as typeof import('../backend/supabase')).supabase;

export type RoomPrivacy = 'public' | 'private';
export interface RoomPlaylist {
  source: 'local' | 'shared';
  id: string;
  title: string;
  thumb?: string;
  count: number;
}
export interface Room {
  id: string;
  code: string; // 4 digits
  name: string;
  privacy: RoomPrivacy;
  hostId: string;
  hostName: string;
  hostAvatar?: string;
  playlists: RoomPlaylist[];
  live: boolean;
  listenerCount: number;
  // at = when positionMs was true, on THIS phone's clock (converted from the server clock)
  nowPlaying?: { track: Track; positionMs: number; at: number; paused: boolean; playlistId: string };
  createdAt: number;
  coverUrl?: string; // background picked by the host (019_room_cover.sql); empty = the playing song's cover
}
export interface RoomMember {
  userId: string;
  name: string;
  avatar?: string;
  isHost: boolean;
}
export interface RoomMessage {
  id: string;
  userId: string;
  name: string;
  avatar?: string;
  text: string;
  at: number;
  kind: 'text' | 'join' | 'leave' | 'nowPlaying';
}

// ---------------------------------------------------------------------------------------------------------------
// Server clock: server time − phone time, from the last room_json the server sent (server_now)
let clockOffset = 0;
const learnClock = (serverNow?: number) => {
  if (typeof serverNow === 'number' && serverNow > 0) clockOffset = serverNow - Date.now();
};

const slimTrack = (t: Track): Track => ({ id: t.id, title: t.title, artist: t.artist, color: t.color, duration: t.duration, thumb: t.thumb, album: t.album });

function toRoom(r: any): Room {
  if (r.server_now) learnClock(Number(r.server_now));
  const np = r.now_playing;
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    privacy: r.privacy === 'private' ? 'private' : 'public',
    hostId: r.host_id,
    hostName: r.host_name,
    hostAvatar: r.host_avatar ?? undefined,
    playlists: Array.isArray(r.playlists) ? r.playlists : [],
    live: !r.ended_at,
    listenerCount: Number(r.listener_count) || 0,
    nowPlaying:
      np && np.track
        ? { track: np.track, positionMs: Number(np.positionMs) || 0, at: Number(np.at) - clockOffset, paused: !!np.paused, playlistId: np.playlistId ?? '' }
        : undefined,
    createdAt: Date.parse(r.created_at) || Date.now(),
    coverUrl: r.cover_url ?? undefined,
  };
}
const toMessage = (m: any): RoomMessage => ({
  id: String(m.id),
  userId: m.user_id,
  name: m.name,
  avatar: m.avatar ?? undefined,
  text: m.body ?? '',
  at: Date.parse(m.created_at) || Date.now(),
  kind: m.kind,
});
const toMember = (m: any): RoomMember => ({ userId: m.user_id, name: m.name, avatar: m.avatar ?? undefined, isHost: !!m.is_host });

// ---------------------------------------------------------------------------------------------------------------
// The room this phone is in (kept across app restarts, so a crash brings you back into the same room)
type Active = { id: string; host: boolean; start?: boolean } | null;
const ACTIVE_KEY = 'rooms:active';
let active: Active = null;
let activeLoaded = false;
const activeSubs = new Set<() => void>();
function setActive(a: Active) {
  active = a;
  activeLoaded = true;
  try {
    cacheSet(ACTIVE_KEY, a ? { id: a.id, host: a.host } : null);
  } catch {
    // no database (web)
  }
  activeSubs.forEach((f) => f());
}
export function getActiveRoom(): Active {
  if (!activeLoaded) {
    activeLoaded = true;
    try {
      active = cacheGet<Active>(ACTIVE_KEY)?.value ?? null;
    } catch {
      active = null;
    }
  }
  return active;
}
export function useActiveRoom(): Active {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((v) => v + 1);
    activeSubs.add(f);
    return () => {
      activeSubs.delete(f);
    };
  }, []);
  return getActiveRoom();
}
// RoomSync clears `start` once it has started the host's first song
export function markRoomStarted() {
  if (active?.start) active = { ...active, start: false };
}

// ---------------------------------------------------------------------------------------------------------------
// One entry per open room: data, the Realtime channel, heartbeat, reactions
type Status = 'loading' | 'live' | 'ended' | 'error';
interface Entry {
  room: Room | null;
  members: RoomMember[];
  messages: RoomMessage[];
  status: Status;
  subs: Set<() => void>;
  rx: Set<(emoji: string, userId: string) => void>;
  ch?: RealtimeChannel;
  hb?: ReturnType<typeof setInterval>;
  rxOut: Record<string, number>;
  rxTimer?: ReturnType<typeof setTimeout>;
  tracks: Map<string, Track[]>;
}
const entries = new Map<string, Entry>();
const notify = (e: Entry) => e.subs.forEach((f) => f());
const MAX_MESSAGES = 200;
// Any one emoji is a reaction (the picker offers the whole keyboard set). Checked loosely: short, no spaces, no letters,
// so a broadcast cannot carry a message
export const isReaction = (s: unknown): s is string => typeof s === 'string' && s.length > 0 && s.length <= 16 && !/[\sA-Za-z<>]/.test(s);

function entry(roomId: string, seed?: Room): Entry {
  let e = entries.get(roomId);
  if (e) {
    if (seed && !e.room) {
      e.room = seed;
      e.status = seed.live ? 'live' : 'ended';
    }
    return e;
  }
  e = { room: seed ?? null, members: [], messages: [], status: seed ? (seed.live ? 'live' : 'ended') : 'loading', subs: new Set(), rx: new Set(), rxOut: {}, tracks: new Map() };
  entries.set(roomId, e);
  open(roomId, e);
  return e;
}

async function loadMembers(roomId: string, e: Entry) {
  const { data } = await sb().from('room_members').select('user_id, name, avatar, is_host').eq('room_id', roomId).order('joined_at');
  if (data) {
    e.members = data.map(toMember);
    notify(e);
  }
}

function roomEnded(roomId: string, e: Entry) {
  e.status = 'ended';
  if (e.room) e.room = { ...e.room, live: false };
  if (e.hb) clearInterval(e.hb);
  e.hb = undefined;
  if (active?.id === roomId) setActive(null);
  notify(e);
}

async function open(roomId: string, e: Entry) {
  try {
    // Already a member (joined, or the app was closed while in the room): rejoin refreshes my "last seen"
    const { data: row, error } = await sb().rpc('rejoin_room', { p_room: roomId });
    if (error) throw error;
    if (row) e.room = toRoom(row);
    else {
      const { data } = await sb().from('rooms').select('*').eq('id', roomId).maybeSingle();
      if (!data) {
        e.status = 'error';
        if (active?.id === roomId) setActive(null);
        notify(e);
        return;
      }
      e.room = toRoom(data);
    }
    e.status = e.room.live ? 'live' : 'ended';
    if (!e.room.live) {
      roomEnded(roomId, e);
      return;
    }
    const { data: msgs } = await sb().from('room_messages').select('*').eq('room_id', roomId).order('id', { ascending: false }).limit(50);
    e.messages = (msgs ?? []).reverse().map(toMessage);
    await loadMembers(roomId, e);
    notify(e);
  } catch (err) {
    log('ui', `phòng nhạc: không mở được ${roomId}: ${String((err as any)?.message ?? err)}`);
    e.status = 'error';
    notify(e);
    return;
  }
  if (!entries.has(roomId)) return; // closed while loading

  // Realtime: my room's row (song, play/pause, listener count, ended) + new chat rows + reactions
  e.ch = sb()
    .channel(`room:${roomId}`, { config: { broadcast: { self: false } } })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` }, (p: any) => {
      const before = e.room;
      e.room = toRoom(p.new);
      if (!e.room.live) return roomEnded(roomId, e);
      if (before?.listenerCount !== e.room.listenerCount) loadMembers(roomId, e);
      notify(e);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'room_messages', filter: `room_id=eq.${roomId}` }, (p: any) => {
      const m = toMessage(p.new);
      if (e.messages.some((x) => x.id === m.id)) return;
      // my own message coming back: replace the temporary copy instead of showing it twice
      const tmp = e.messages.findIndex((x) => x.id.startsWith('tmp:') && x.userId === m.userId && x.text === m.text);
      if (tmp >= 0) {
        e.messages = e.messages.map((x, i) => (i === tmp ? m : x));
        notify(e);
        return;
      }
      e.messages = [...e.messages.slice(-(MAX_MESSAGES - 1)), m];
      notify(e);
    })
    .on('broadcast', { event: 'rx' }, ({ payload }: any) => {
      const counts = payload?.c as Record<string, number> | undefined;
      if (!counts) return;
      let delay = 0;
      let shown = 0;
      for (const [emoji, n] of Object.entries(counts)) {
        if (!isReaction(emoji)) continue;
        for (let i = 0; i < Math.min(4, Number(n) || 0) && shown < 12; i++, shown++) {
          setTimeout(() => e.rx.forEach((f) => f(emoji, String(payload?.u ?? ''))), delay);
          delay += 220;
        }
      }
    })
    .subscribe((status: string) => {
      // after a dropped connection the row may have changed while we were away
      if (status !== 'SUBSCRIBED' || !e.room) return;
      sb()
        .from('rooms')
        .select('*')
        .eq('id', roomId)
        .maybeSingle()
        .then(({ data }) => {
          if (!data) return;
          e.room = toRoom(data);
          if (!e.room.live) roomEnded(roomId, e);
          else notify(e);
        });
    });

  // "still here" every 60 s (the server lets listeners go after 3 minutes, ends the room 15 minutes after the host)
  e.hb = setInterval(async () => {
    const { data, error } = await sb().rpc('room_heartbeat', { p_room: roomId });
    if (!error && data === false) roomEnded(roomId, e);
  }, 60000);
}

// Close the channel when no screen uses the room and this phone is not in it any more
function release(roomId: string) {
  const e = entries.get(roomId);
  if (!e || e.subs.size || active?.id === roomId) return;
  if (e.hb) clearInterval(e.hb);
  if (e.rxTimer) clearTimeout(e.rxTimer);
  if (e.ch) sb().removeChannel(e.ch);
  entries.delete(roomId);
}

export async function roomPlaylistTracks(roomId: string, playlistId: string): Promise<Track[]> {
  const e = entries.get(roomId);
  const hit = e?.tracks.get(playlistId);
  if (hit) return hit;
  const { data, error } = await sb().from('room_tracks').select('tracks').eq('room_id', roomId).eq('playlist_id', playlistId).maybeSingle();
  if (error || !data) return [];
  const list = (data.tracks as Track[]) ?? [];
  e?.tracks.set(playlistId, list);
  return list;
}

export function useRoom(roomId: string): { room: Room | null; members: RoomMember[]; messages: RoomMessage[]; status: Status } {
  const [, force] = useState(0);
  useEffect(() => {
    const e = entry(roomId);
    const f = () => force((v) => v + 1);
    e.subs.add(f);
    f();
    return () => {
      e.subs.delete(f);
      setTimeout(() => release(roomId), 0);
    };
  }, [roomId]);
  const e = entries.get(roomId);
  if (!e) return { room: null, members: [], messages: [], status: 'loading' };
  return { room: e.room, members: e.members, messages: e.messages, status: e.status };
}

// Errors (Error.message): slow_down (more than 5 messages in 10 s), not_member
// The message shows at once (id "tmp:…", the chat draws it faded) and is swapped for the saved row when the server
// answers or when Realtime brings it back, whichever comes first. On an error it is taken out again.

// The host's controls drive the host's own player; RoomSync then writes the new state to the room
type Bridge = { togglePlay: () => void; next: () => void; prev: () => void; isPlaying: () => boolean };
export function setRoomPlayerBridge(_b: Bridge | null) {}

// Host only: what my player is playing now
export async function publishNowPlaying(roomId: string, np: { track: Track; positionMs: number; paused: boolean; playlistId: string }) {
  const { error } = await sb().rpc('room_set_playing', { p_room: roomId, p_np: { ...np, track: slimTrack(np.track) } });
  if (error) log('ui', `phòng nhạc: không cập nhật được bài đang phát: ${error.message}`);
}
