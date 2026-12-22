// Free music from the Internet Archive (Seas): netlabel and independent releases that are free and legal to play and
// download (archive.org, no key needed). A search finds the best-matching releases, then lists their songs one by one.
// Song ids are "ia-<release id>/<file name>"; the file is a plain MP3, so playback, effects and downloads just work.
import type { Track } from '../data/mock';

const COLORS = ['#4E7D96', '#5C8A72', '#7A6A9A', '#8A6F52'];
export const isArchive = (id: string) => id.startsWith('ia-');

type File = { name: string; format?: string; source?: string; title?: string; length?: string; track?: string; creator?: string; album?: string };

const seconds = (l?: string) => {
  if (!l) return 0;
  if (l.includes(':')) return l.split(':').reduce((s, p) => s * 60 + Number(p), 0);
  return Math.round(Number(l)) || 0;
};

export async function searchArchive(query: string, releases = 8): Promise<Track[]> {
  const q = `(${query}) AND mediatype:(audio) AND collection:(netlabels OR audio_music OR jamendo-albums)`;
  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=creator&sort[]=downloads+desc&rows=${releases}&output=json`;
  const r = await (await fetch(url)).json();
  const docs: { identifier: string; title?: string; creator?: string | string[] }[] = r?.response?.docs ?? [];
  const lists = await Promise.all(
    docs.map(async (d, k) => {
      try {
        const m = await (await fetch(`https://archive.org/metadata/${encodeURIComponent(d.identifier)}`)).json();
        const creator = Array.isArray(d.creator) ? d.creator[0] : d.creator;
        const files: File[] = (m?.files ?? []).filter((f: File) => f.source === 'original' && /mp3/i.test(f.format ?? '') && !/_64kb|_vbr/i.test(f.name));
        files.sort((a, b) => (Number(a.track) || 0) - (Number(b.track) || 0) || a.name.localeCompare(b.name));
        return files.slice(0, 12).map(
          (f, i): Track => ({
            id: `ia-${d.identifier}/${f.name}`,
            title: f.title || f.name.replace(/\.mp3$/i, '').replace(/[_]+/g, ' '),
            artist: f.creator || creator || m?.metadata?.creator || 'Internet Archive',
            album: f.album || d.title,
            color: COLORS[(k + i) % COLORS.length],
            duration: seconds(f.length),
            thumb: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
          })
        );
      } catch {
        return [];
      }
    })
  );
  // one song from each release first, then the rest, so the top of the list is varied
  const out: Track[] = [];
  const seen = new Set<string>(); // a song listed twice would give two rows the same key
  for (let i = 0; out.length < 60; i++) {
    let any = false;
    for (const l of lists) if (l[i]) ((any = true), !seen.has(l[i].id) && (seen.add(l[i].id), out.push(l[i])));
    if (!any) break;
  }
  return out;
}

export function archiveUrl(id: string): string {
  const rest = id.slice(3);
  const slash = rest.indexOf('/');
  return `https://archive.org/download/${encodeURIComponent(rest.slice(0, slash))}/${rest.slice(slash + 1).split('/').map(encodeURIComponent).join('/')}`;
}

// "Up next" for a free song: the other songs of the same release
export async function archiveRelated(id: string): Promise<Track[]> {
  const rest = id.slice(3);
  const release = rest.slice(0, rest.indexOf('/'));
  const all = await searchArchive(`identifier:${release}`, 1).catch(() => []);
  return all.filter((t) => t.id !== id);
}
