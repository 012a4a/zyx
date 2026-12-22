// Reads the title, artist, album and cover picture stored inside a music file, so "Add music files" shows the song
// the way other music apps do instead of guessing from the file name. Covers the common formats:
//  - MP3: ID3v2 tags (v2.2, v2.3, v2.4) at the start of the file
//  - M4A / MP4 / AAC from iTunes: the "ilst" list inside moov › udta › meta (moov may sit at the end of the file)
//  - FLAC: the VORBIS_COMMENT and PICTURE blocks before the audio
// Only the parts holding tags are read (never the whole song), through a file handle.
import type { File as FsFile } from 'expo-file-system';

export type FileTags = { title?: string; artist?: string; album?: string; cover?: { bytes: Uint8Array; mime: string } };

type Reader = { size: number; read: (off: number, len: number) => Promise<Uint8Array> };

const MAX_TAG = 16 * 1024 * 1024; // a tag bigger than this (a huge cover) is skipped

export async function readFileTags(file: FsFile): Promise<FileTags | null> {
  const { FileMode } = require('expo-file-system') as typeof import('expo-file-system');
  const h = file.open(FileMode.ReadOnly);
  try {
    const size = h.size ?? 0;
    const r: Reader = {
      size,
      read: async (off, len) => {
        h.offset = off;
        return h.readBytes(Math.max(0, Math.min(len, size - off)));
      },
    };
    const head = await r.read(0, 12);
    if (ascii(head, 0, 3) === 'ID3') return await id3(r, head);
    if (ascii(head, 0, 4) === 'fLaC') return await flac(r);
    if (ascii(head, 4, 4) === 'ftyp') return await mp4(r);
    return null;
  } catch {
    return null;
  } finally {
    try {
      h.close();
    } catch {}
  }
}

// ---------- text ----------
function ascii(b: Uint8Array, at: number, n: number) {
  let s = '';
  for (let i = at; i < at + n && i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}
function latin1(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}
function utf8(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; ) {
    const c = b[i++];
    let cp = c;
    if (c >= 0xf0) cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    else if (c >= 0xe0) cp = ((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    else if (c >= 0xc0) cp = ((c & 31) << 6) | (b[i++] & 63);
    s += cp > 0x10ffff ? '\ufffd' : String.fromCodePoint(cp);
  }
  return s;
}
function utf16(b: Uint8Array, bigEndian: boolean) {
  let i = 0;
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) (bigEndian = false), (i = 2);
  else if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) (bigEndian = true), (i = 2);
  const units: number[] = [];
  for (; i + 1 < b.length; i += 2) units.push(bigEndian ? (b[i] << 8) | b[i + 1] : b[i] | (b[i + 1] << 8));
  let s = '';
  for (let k = 0; k < units.length; k += 4096) s += String.fromCharCode(...units.slice(k, k + 4096));
  return s;
}
const clean = (s: string | undefined) => {
  const t = s?.replace(/\0+$/g, '').split('\0')[0].trim();
  return t || undefined;
};
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u24 = (b: Uint8Array, i: number) => (b[i] << 16) + (b[i + 1] << 8) + b[i + 2];
const syncsafe = (b: Uint8Array, i: number) => ((b[i] & 127) << 21) | ((b[i + 1] & 127) << 14) | ((b[i + 2] & 127) << 7) | (b[i + 3] & 127);
const le32 = (b: Uint8Array, i: number) => b[i] + (b[i + 1] << 8) + (b[i + 2] << 16) + ((b[i + 3] << 24) >>> 0);
function imageMime(bytes: Uint8Array, given?: string) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  return given && given.includes('/') ? given.toLowerCase() : 'image/jpeg';
}

// ---------- MP3: ID3v2 ----------
async function id3(r: Reader, head: Uint8Array): Promise<FileTags | null> {
  const ver = head[3];
  const flags = head[5];
  const len = syncsafe(head, 6);
  if (len <= 0 || len > MAX_TAG) return null;
  let b = await r.read(10, len);
  // whole-tag unsynchronisation (v2.2 / v2.3): FF 00 → FF
  if (flags & 0x80 && ver < 4) b = unsync(b);
  let p = 0;
  if (flags & 0x40 && ver >= 3) p += ver === 4 ? syncsafe(b, 0) : u32(b, 0) + 4; // extended header
  const tags: FileTags = {};
  const idLen = ver === 2 ? 3 : 4;
  const hdrLen = ver === 2 ? 6 : 10;
  while (p + hdrLen <= b.length) {
    const id = ascii(b, p, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break; // padding
    const size = ver === 2 ? u24(b, p + 3) : ver === 4 ? syncsafe(b, p + 4) : u32(b, p + 4);
    const fflags = ver === 2 ? 0 : b[p + 9];
    let body = b.subarray(p + hdrLen, p + hdrLen + size);
    p += hdrLen + size;
    if (size <= 0) continue;
    if (ver === 4 && fflags & 0x02) body = unsync(body);
    if (ver === 4 && fflags & 0x01) body = body.subarray(4); // data length indicator
    if (ver >= 3 && fflags & 0x0c) continue; // compressed / encrypted frame
    if (id === 'TIT2' || id === 'TT2') tags.title ??= clean(id3Text(body));
    else if (id === 'TPE1' || id === 'TP1') tags.artist ??= clean(id3Text(body));
    else if ((id === 'TPE2' || id === 'TP2') && !tags.artist) tags.artist = clean(id3Text(body));
    else if (id === 'TALB' || id === 'TAL') tags.album ??= clean(id3Text(body));
    else if ((id === 'APIC' || id === 'PIC') && !tags.cover) tags.cover = id3Picture(body, ver === 2);
  }
  return tags;
}
function unsync(b: Uint8Array) {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    out[n++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, n);
}
function id3Decode(enc: number, b: Uint8Array) {
  return enc === 3 ? utf8(b) : enc === 1 ? utf16(b, false) : enc === 2 ? utf16(b, true) : latin1(b);
}
function id3Text(body: Uint8Array) {
  return id3Decode(body[0], body.subarray(1));
}
// end of a null-terminated string in the given encoding (UTF-16 ends with two zero bytes on an even step)
function strEnd(b: Uint8Array, from: number, enc: number) {
  if (enc === 1 || enc === 2) {
    for (let i = from; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i;
    return b.length;
  }
  const i = b.indexOf(0, from);
  return i < 0 ? b.length : i;
}
function id3Picture(body: Uint8Array, v22: boolean): FileTags['cover'] {
  const enc = body[0];
  let p = 1;
  let mime = '';
  if (v22) {
    mime = 'image/' + ascii(body, 1, 3).toLowerCase().replace('jpg', 'jpeg');
    p = 4;
  } else {
    const e = body.indexOf(0, p);
    if (e < 0) return undefined;
    mime = ascii(body, p, e - p);
    p = e + 1;
  }
  p += 1; // picture type
  const e = strEnd(body, p, enc);
  p = e + (enc === 1 || enc === 2 ? 2 : 1); // description
  const bytes = body.slice(p);
  return bytes.length > 64 ? { bytes, mime: imageMime(bytes, mime) } : undefined;
}

// ---------- FLAC ----------
async function flac(r: Reader): Promise<FileTags | null> {
  const tags: FileTags = {};
  let off = 4;
  for (let n = 0; n < 64 && off + 4 <= r.size; n++) {
    const h = await r.read(off, 4);
    const last = (h[0] & 0x80) !== 0;
    const type = h[0] & 0x7f;
    const len = u24(h, 1);
    if (type === 4 || (type === 6 && !tags.cover)) {
      if (len <= MAX_TAG) {
        const b = await r.read(off + 4, len);
        if (type === 4) vorbisComments(b, tags);
        else tags.cover = flacPicture(b);
      }
    }
    off += 4 + len;
    if (last) break;
  }
  return tags;
}
function vorbisComments(b: Uint8Array, tags: FileTags) {
  let p = 4 + le32(b, 0); // vendor string
  const count = le32(b, p);
  p += 4;
  for (let i = 0; i < count && p + 4 <= b.length; i++) {
    const len = le32(b, p);
    const s = utf8(b.subarray(p + 4, p + 4 + len));
    p += 4 + len;
    const eq = s.indexOf('=');
    if (eq < 0) continue;
    const k = s.slice(0, eq).toUpperCase();
    const v = clean(s.slice(eq + 1));
    if (k === 'TITLE') tags.title ??= v;
    else if (k === 'ARTIST') tags.artist ??= v;
    else if (k === 'ALBUMARTIST' && !tags.artist) tags.artist = v;
    else if (k === 'ALBUM') tags.album ??= v;
  }
}
function flacPicture(b: Uint8Array): FileTags['cover'] {
  let p = 4;
  const ml = u32(b, p);
  const mime = ascii(b, p + 4, ml);
  p += 4 + ml;
  p += 4 + u32(b, p); // description
  p += 16; // width, height, depth, colours
  const len = u32(b, p);
  const bytes = b.slice(p + 4, p + 4 + len);
  return bytes.length > 64 ? { bytes, mime: imageMime(bytes, mime) } : undefined;
}

// ---------- M4A / MP4 ----------
async function mp4(r: Reader): Promise<FileTags | null> {
  // find moov among the top-level boxes (it can come after the audio, at the end of the file)
  let off = 0;
  let moov: Uint8Array | null = null;
  for (let n = 0; n < 64 && off + 8 <= r.size; n++) {
    const h = await r.read(off, 16);
    let size = u32(h, 0);
    const type = ascii(h, 4, 4);
    let hdr = 8;
    if (size === 1) (size = u32(h, 8) * 2 ** 32 + u32(h, 12)), (hdr = 16);
    else if (size === 0) size = r.size - off;
    if (size < hdr) break;
    if (type === 'moov') {
      if (size > MAX_TAG * 2) return null;
      moov = await r.read(off + hdr, size - hdr);
      break;
    }
    off += size;
  }
  if (!moov) return null;
  const udta = child(moov, 'udta');
  const metaBox = udta && child(udta, 'meta');
  // meta is a "full box": 4 bytes of version / flags before its children (some files leave them out)
  const meta = metaBox && (ascii(metaBox, 4, 4) === 'hdlr' ? metaBox : metaBox.subarray(4));
  const ilst = meta && child(meta, 'ilst');
  if (!ilst) return {};
  const tags: FileTags = {};
  for (const [type, body] of boxes(ilst)) {
    const data = child(body, 'data');
    if (!data || data.length < 8) continue;
    const kind = u24(data, 1); // 1 = UTF-8 text, 13 = JPEG, 14 = PNG
    const value = data.subarray(8);
    if (type === '\u00a9nam') tags.title ??= clean(utf8(value));
    else if (type === '\u00a9ART') tags.artist ??= clean(utf8(value));
    else if (type === 'aART' && !tags.artist) tags.artist = clean(utf8(value));
    else if (type === '\u00a9alb') tags.album ??= clean(utf8(value));
    else if (type === 'covr' && !tags.cover && value.length > 64) tags.cover = { bytes: value.slice(), mime: kind === 14 ? 'image/png' : imageMime(value) };
  }
  return tags;
}
// The boxes inside a box's body: [type, body]. Box type names use Latin-1 (the © sign is byte A9)
function boxes(b: Uint8Array): [string, Uint8Array][] {
  const out: [string, Uint8Array][] = [];
  for (let p = 0; p + 8 <= b.length; ) {
    const size = u32(b, p);
    if (size < 8 || p + size > b.length) break;
    out.push([ascii(b, p + 4, 4), b.subarray(p + 8, p + size)]);
    p += size;
  }
  return out;
}
const child = (b: Uint8Array, type: string) => boxes(b).find(([t]) => t === type)?.[1] ?? null;
