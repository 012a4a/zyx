// Download a YouTube audio file IN CHUNKS (~1.5 MB each, sent with "Range: bytes=a-b").
// Why: YouTube's media server (googlevideo) returns 403 when asked for the whole file at once (Log: "[download] … status 403"),
// but allows chunk requests — exactly what the player does, so streaming worked while "Download" failed.
import type { File as FsFile } from 'expo-file-system';

const CHUNK = 1_500_000;

function fs() {
  return require('expo-file-system') as typeof import('expo-file-system');
}

async function fetchRange(url: string, start: number, end: number): Promise<Response> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const r = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal: ctrl.signal });
      if (r.status === 206 || r.status === 200) return r;
      // 403 / 410: link expired or refused → retrying is useless, report it so a new link is fetched
      if (r.status === 403 || r.status === 410) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
      last = new Error(`HTTP ${r.status}`);
    } catch (e) {
      if ((e as { status?: number })?.status) throw e;
      last = e;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((res) => setTimeout(res, 600 * (attempt + 1)));
  }
  throw last instanceof Error ? last : new Error(String(last));
}

// Write url into the target file. Returns bytes written. On error, delete the partial file and throw
// onProgress(done, total): after every chunk (total is 0 until the server says the size)
export async function rangeDownload(url: string, target: FsFile, onProgress?: (done: number, total: number) => void): Promise<number> {
  const { FileMode } = fs();
  if (target.exists) target.delete();
  target.create();
  const h = target.open(FileMode.ReadWrite);
  let start = 0;
  let total = Number.POSITIVE_INFINITY;
  try {
    while (start < total) {
      const end = Math.min(start + CHUNK, total) - 1;
      const r = await fetchRange(url, start, end);
      if (!Number.isFinite(total)) {
        const cr = r.headers.get('content-range'); // "bytes 0-1499999/4012345"
        const n = cr ? Number(cr.split('/')[1]) : Number(r.headers.get('content-length'));
        if (Number.isFinite(n) && n > 0) total = n;
      }
      const buf = new Uint8Array(await r.arrayBuffer());
      if (buf.length === 0) break;
      await h.writeBytes(buf);
      start += buf.length;
      onProgress?.(start, Number.isFinite(total) ? total : 0);
      if (r.status === 200) break; // server sent the whole file at once
    }
  } catch (e) {
    try {
      h.close();
    } catch {}
    try {
      if (target.exists) target.delete();
    } catch {}
    throw e;
  }
  h.close();
  if (start === 0) {
    try {
      target.delete();
    } catch {}
    throw new Error('empty file');
  }
  return start;
}
