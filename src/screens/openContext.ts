// Opening something from Home or a section page: a recent item opens its page (or plays, for a song), a mix
// starts from its seed song and the rest of the mix joins when it has loaded.
import { useT } from '../i18n';
import { useNav } from '../nav/Nav';
import { usePlayerPick } from '../player/PlayerProvider';
import { musicSupported, toTrack, ytmusic } from '../music/lazy';
import type { RecentItem } from '../data/db';
import type { Track } from '../data/mock';

// Tapping a "recently played" / suggested item: open its page or play right away
export function useOpenContext() {
  const t = useT();
  const { push } = useNav();
  const { playTrack } = usePlayerPick('playTrack');
  const startMix = (seed: Track, title: string) => {
    if (!musicSupported) return;
    // Play the original song now; the rest of the mix joins once loaded
    ytmusic()
      .getUpNext(seed.id)
      .then((songs) => {
        const list = songs.map(toTrack);
        const first = list[0] ?? seed;
        playTrack(first, list.length ? list : [seed], { kind: 'mix', id: seed.id, title, thumb: seed.thumb });
      })
      .catch(() => playTrack(seed, [seed], { kind: 'mix', id: seed.id, title, thumb: seed.thumb }));
  };
  const open = (r: RecentItem) => {
    if (r.kind === 'search' && r.track) return playTrack(r.track);
    if (r.kind === 'liked') return push({ type: 'collection', source: 'liked', kind: 'playlist', id: 'liked', title: t('home.liked') });
    if (r.kind === 'local') return push({ type: 'collection', source: 'local', kind: 'playlist', id: r.id, title: r.title, thumb: r.thumb });
    if (r.kind === 'shared') return push({ type: 'collection', source: 'shared', kind: 'playlist', id: r.id, title: r.title, thumb: r.thumb });
    if (r.kind === 'album') return push({ type: 'collection', source: 'yt', kind: 'album', id: r.id, title: r.title, thumb: r.thumb });
    if (r.kind === 'chart' && r.id.startsWith('trending:')) return push({ type: 'collection', source: 'trending', kind: 'playlist', id: r.id, title: r.title });
    if (r.kind === 'chart' && r.id === 'chart') return; // old list that can't be reopened
    if (r.kind === 'playlist' || r.kind === 'chart') return push({ type: 'collection', source: 'yt', kind: 'playlist', id: r.id, title: r.title, thumb: r.thumb });
    if (r.kind === 'artist') return push({ type: 'artist', id: r.id, name: r.title, thumb: r.thumb });
    if (r.kind === 'mix') return startMix({ id: r.id, title: r.title, artist: '', color: '#2A2A2A', duration: 0, thumb: r.thumb }, r.title);
  };
  return { open, startMix };
}

