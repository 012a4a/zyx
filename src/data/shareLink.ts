// Playlist share links (feedback from snow_cloud, 05/12). For now plain seas:// links (the scheme is already in the
// build): pasted in Safari / Notes they open Seas on the right page. Chat apps (Discord, Messenger) don't make seas://
// tappable; an https redirect page can come later.
//   seas://s/<id>              someone's public playlist on the Seas server (shared_playlists.id)
//   seas://yt/playlist/<id>    a YouTube Music playlist
//   seas://yt/album/<id>       a YouTube Music album
//   seas://u/<id>              a user's profile (profile card Share button and the profile QR code, 07/12)
import type { Page } from '../nav/Nav';

export const sharedLink = (serverId: string) => `seas://s/${serverId}`;
export const ytLink = (kind: 'playlist' | 'album', id: string) => `seas://yt/${kind}/${id}`;
export const userLink = (userId: string) => `seas://u/${userId}`;

// seas://… → the page to open, or null when it isn't one of ours
export function pageForLink(url: string): Page | null {
  const m = url.match(/^seas:\/\/([^?#]*)/i);
  if (!m) return null;
  const parts = m[1].split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 's' && parts[1]) return { type: 'collection', source: 'shared', kind: 'playlist', id: parts[1], title: '' };
  if (parts[0] === 'yt' && (parts[1] === 'playlist' || parts[1] === 'album') && parts[2])
    return { type: 'collection', source: 'yt', kind: parts[1], id: parts[2], title: '' };
  return null;
}
