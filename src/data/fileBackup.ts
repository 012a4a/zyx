import { Platform, Share } from 'react-native';
import { log } from './applog';
import { collectionBridge, themeBridge } from './backup';
import { exportLibrary, importLibrary, type LibraryDump } from './db';

// Back up the library to a file you keep yourself (Settings › Library). Seas has no server, so this replaces the
// cloud backup: playlists, liked songs, listening history, the look (theme) and My Collection, in one JSON file.
// Restoring merges into what is already on the phone (nothing is deleted or overwritten).
// Not in the file: downloaded song files (they stay on the phone) and playlist covers picked from the photo library.

const APP = 'Seas';
const FORMAT = 1;
type BackupFile = LibraryDump & { app: string; format: number; exportedAt: string; theme?: unknown; collection?: unknown };

function fs() {
  return require('expo-file-system') as typeof import('expo-file-system');
}

export type BackupResult = { playlists: number; liked: number; history: number };

// Write the backup and open the share sheet (Save to Files, AirDrop, Google Drive...)
export async function exportBackupFile(): Promise<BackupResult | null> {
  const dump = exportLibrary();
  if (!dump) return null;
  // covers picked from the photo library are paths on this phone: useless on another install
  for (const p of dump.playlists) if (p[5] && !p[5].startsWith('http')) p[5] = null;
  const data: BackupFile = { app: APP, format: FORMAT, exportedAt: new Date().toISOString(), ...dump, theme: themeBridge.get?.() ?? null, collection: collectionBridge.get?.() ?? null };
  const json = JSON.stringify(data);
  const { File, Paths } = fs();
  const day = new Date().toISOString().slice(0, 10);
  const f = new File(Paths.cache, `Seas-backup-${day}.json`);
  if (f.exists) f.delete();
  f.create();
  f.write(json);
  log('ui', `backup file: ${dump.playlists.length} playlists, ${dump.liked.length} liked, ${dump.history.length} plays (${Math.round(json.length / 1024)} KB)`);
  // iOS shares the file itself; Android's share sheet takes text, so the file's path is all it could pass
  if (Platform.OS === 'ios') await Share.share({ url: f.uri });
  else await Share.share({ message: json, title: f.name });
  return { playlists: dump.playlists.length, liked: dump.liked.length, history: dump.history.length };
}

export type RestoreResult = BackupResult | 'cancelled' | 'notABackup';

// Pick a backup file and merge it into the library
export async function importBackupFile(): Promise<RestoreResult> {
  const DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker');
  const pick = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain', '*/*'], copyToCacheDirectory: true, multiple: false });
  if (pick.canceled || !pick.assets?.[0]) return 'cancelled';
  const { File } = fs();
  let data: Partial<BackupFile>;
  try {
    data = JSON.parse(await new File(pick.assets[0].uri).text());
  } catch {
    return 'notABackup';
  }
  // a Seas backup, or a library dump from ZYX's cloud backup (same shape, without the app name)
  if (!data || typeof data !== 'object' || !Array.isArray(data.playlists) || !Array.isArray(data.liked)) return 'notABackup';
  if (data.app && data.app !== APP) return 'notABackup';
  importLibrary(data as LibraryDump);
  if (data.theme) themeBridge.set?.(data.theme);
  if (data.collection) collectionBridge.set?.(data.collection);
  const r = { playlists: data.playlists.length, liked: data.liked.length, history: data.history?.length ?? 0 };
  log('ui', `restored backup file from ${data.exportedAt ?? '?'}: ${r.playlists} playlists, ${r.liked} liked`);
  return r;
}
