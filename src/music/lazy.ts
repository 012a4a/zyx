import { Platform } from 'react-native';
import type { Track } from '../data/mock';
import type { Song } from './ytmusic';

// youtubei.js and expo-audio load only when really used, and never on web
// (on web youtubei.js crashes the app with a circular import).
export const musicSupported = Platform.OS !== 'web';
export const ytmusic = () => require('./ytmusic') as typeof import('./ytmusic');
export const audio = () => require('./audioPlayer') as typeof import('./audioPlayer');

export function toTrack(s: Song): Track {
  return { id: s.id, title: s.title, artist: s.artist, color: '#2A2A2A', duration: s.duration ?? 0, thumb: s.thumb, album: s.album };
}
