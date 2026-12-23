import React, { useState } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import type { Track } from '../data/mock';

// YouTube video image: i.ytimg.com/vi/<id>/<name>.jpg (default, mqdefault, hqdefault, sddefault...)
const YT_VIDEO = /^(https?:\/\/i\d?\.ytimg\.com\/vi(?:_webp)?\/[^/]+)\/[^/?]+\.(?:jpg|webp)(?:\?.*)?$/;

// Image links to try, best first. If one fails (video lacks that size) Cover moves to the next.
export function thumbCandidates(url: string, size: number): string[] {
  const m = url.match(YT_VIDEO);
  if (m) {
    const base = m[1].replace('/vi_webp/', '/vi/');
    // hq720 and maxresdefault are 16:9 with no black bars, still sharp when cropped square. hqdefault always exists but is small with black bars.
    // Small images: use mqdefault (16:9, no black bars) instead of hqdefault (4:3, black bars top and bottom)
    return size >= 300
      ? [`${base}/hq720.jpg`, `${base}/maxresdefault.jpg`, `${base}/hqdefault.jpg`]
      : [`${base}/mqdefault.jpg`, `${base}/hq720.jpg`, `${base}/hqdefault.jpg`];
  }
  // YouTube Music images have =w120-h120 (or =s120). Setting w and h equal makes the server center-crop to a square.
  if (/=(w\d+-h\d+|s\d+)/.test(url)) return [url.replace(/=(w\d+-h\d+|s\d+)/, `=w${size}-h${size}`), url];
  return [url];
}

export function bigThumb(url: string, size: number) {
  return thumbCandidates(url, size)[0];
}

// Preload images (e.g. a just-loaded page's playlist covers) into expo-image's cache
export function prefetchThumbs(urls: (string | undefined)[], size: number) {
  const list = urls.filter((u): u is string => !!u).map((u) => thumbCandidates(u, size)[0]);
  if (list.length) Image.prefetch(list, 'memory-disk').catch(() => {});
}

// Image with fallbacks: if the first link fails, try the next.
// Uses expo-image: caches in memory + disk (reopening a page / the app is instant, no reload),
// decodes off the main thread, and fades in instead of popping
export function SmartImage({ url, size, style, blurRadius, fit = 'cover' }: { url: string; size: number; style?: any; blurRadius?: number; fit?: 'cover' | 'contain' }) {
  const list = thumbCandidates(url, size);
  const [state, setState] = useState({ url, i: 0 });
  const i = state.url === url ? state.i : 0; // new song: start again from the best link
  return (
    <Image
      source={{ uri: list[Math.min(i, list.length - 1)] }}
      contentFit={fit}
      cachePolicy="memory-disk"
      transition={160}
      recyclingKey={url}
      blurRadius={blurRadius}
      style={style}
      onError={() => i < list.length - 1 && setState({ url, i: i + 1 })}
    />
  );
}

// Cover of the playing song: shows the image if there is one, otherwise the background color + children (icon).
export function Cover({ track, size, style, children }: { track: Track; size?: number; style?: StyleProp<ViewStyle>; children?: React.ReactNode }) {
  return (
    <View style={[{ backgroundColor: track.color, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }, style]}>
      {track.thumb ? (
        size ? (
          <SmartImage url={track.thumb} size={size} style={{ width: '100%', height: '100%' }} />
        ) : (
          <Image source={{ uri: track.thumb }} contentFit="cover" cachePolicy="memory-disk" style={{ width: '100%', height: '100%' }} />
        )
      ) : (
        children
      )}
    </View>
  );
}
