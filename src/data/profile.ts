import { Platform } from 'react-native';
import { useMemo } from 'react';
import { kvGet, kvSet, useDbVersion } from './db';
import { profile as mockProfile } from './mock';
import { rebaseAppFile } from './files';

// Your profile, kept on this phone: name, #tag, avatar and cover photo
export interface Profile {
  name: string;
  tag: string;
  avatar?: string; // path of the photo file in the app's folder
  cover?: string;
  coverTone?: CoverTone; // whether the cover is dark or light (measured when saved), to pick the text colour on it
  avatarColor: string; // colour shown while there is no photo
  wallColor: string;
}

type CoverTone = 'dark' | 'light';
export type ImageSlot = 'avatar' | 'cover';
const KEY = 'profile';

function getProfile(): Profile {
  const saved = { ...(kvGet<Partial<Profile>>(KEY) ?? {}) } as Record<string, unknown>;
  // photos saved on the device: their path changes when a new build is installed (see rebaseAppFile)
  for (const k of Object.keys(saved)) if (typeof saved[k] === 'string' && (saved[k] as string).startsWith('file://')) saved[k] = rebaseAppFile(saved[k] as string);
  return { ...mockProfile, ...(saved as Partial<Profile>) };
}

export function updateProfile(patch: Partial<Profile>) {
  kvSet(KEY, { ...(kvGet<Partial<Profile>>(KEY) ?? {}), ...patch });
}

export function useProfile(): Profile {
  const v = useDbVersion();
  return useMemo(() => getProfile(), [v]);
}

// ---------------------------------------------------------------------------
// Pick an image and copy it into the app's own folder (so deleting the original in Photos keeps the profile)
// ---------------------------------------------------------------------------
type PickResult = 'ok' | 'canceled' | 'denied' | 'failed';
// Cover image just picked, waiting for the user to crop it on the crop screen
export type PickedImage = { uri: string; width: number; height: number };
export type CropRect = { originX: number; originY: number; width: number; height: number };

// Avatar: use the system square crop and save right away.
// Cover: not cropped here, the image is returned (onCover) to open the app's own crop screen (iOS only crops squares).
export async function pickProfileImage(
  slot: ImageSlot,
  source: 'library' | 'camera',
  onCover?: (img: PickedImage) => void
): Promise<PickResult> {
  const ImagePicker = require('expo-image-picker') as typeof import('expo-image-picker');
  try {
    if (source === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return 'denied';
    }
    const options: import('expo-image-picker').ImagePickerOptions = {
      mediaTypes: ['images'],
      quality: 0.85,
      allowsEditing: slot === 'avatar',
      aspect: [1, 1],
    };
    const res = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (res.canceled || !res.assets?.[0]) return 'canceled';
    const a = res.assets[0];
    if (slot === 'cover' && onCover) {
      onCover({ uri: a.uri, width: a.width, height: a.height });
      return 'ok';
    }
    const uri = await saveImage(slot, a.uri);
    updateProfile(slot === 'avatar' ? { avatar: uri } : { cover: uri });
    return 'ok';
  } catch (e) {
    console.warn('[profile] pick', e);
    return 'failed';
  }
}

// Crop the cover to the user's chosen area, shrink to at most 1600px wide to keep it light, then save
export async function saveCroppedCover(img: PickedImage, rect: CropRect): Promise<PickResult> {
  try {
    let uri = img.uri;
    if (Platform.OS !== 'web') {
      const { ImageManipulator, SaveFormat } = require('expo-image-manipulator') as typeof import('expo-image-manipulator');
      const ctx = ImageManipulator.manipulate(img.uri).crop(rect);
      if (rect.width > 1600) ctx.resize({ width: 1600 });
      const ref = await ctx.renderAsync();
      const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
      uri = out.uri;
    }
    const saved = await saveImage('cover', uri);
    const coverTone = await measureCoverTone(saved);
    updateProfile({ cover: saved, coverTone });
    return 'ok';
  } catch (e) {
    console.warn('[profile] crop', e);
    return 'failed';
  }
}

export function removeProfileImage(slot: ImageSlot) {
  const old = getProfile()[slot];
  updateProfile(slot === 'avatar' ? { avatar: undefined } : { cover: undefined, coverTone: undefined });
  if (old) deleteFile(old);
}

async function saveImage(slot: ImageSlot, src: string): Promise<string> {
  if (Platform.OS === 'web') return src; // web: use the temporary link directly
  const { Directory, File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const dir = new Directory(Paths.document, 'profile');
  if (!dir.exists) dir.create({ intermediates: true });
  const ext = (src.split('?')[0].split('.').pop() || 'jpg').toLowerCase();
  // New name on each image change, so the shown image isn't stuck on the old cached one
  const dest = new File(dir, `${slot}-${Date.now()}.${ext}`);
  new File(src).copySync(dest);
  const old = getProfile()[slot];
  if (old) deleteFile(old);
  return dest.uri;
}

function deleteFile(uri: string) {
  if (Platform.OS === 'web' || !uri.startsWith('file:')) return;
  try {
    const { File } = require('expo-file-system') as typeof import('expo-file-system');
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {}
}

// ---------------------------------------------------------------------------
// Measure the cover brightness behind the text (name, #tag, "Profile"): dark background → white text, light → dark text.
// How: crop exactly the area behind the text, shrink to 32px to keep it light, read each pixel with Skia and average the brightness.
// ---------------------------------------------------------------------------
// Text area on the cover (as fractions of the cover frame): right of the avatar, around the middle height
const TEXT_REGION = { x: 0.3, y: 0.14, w: 0.7, h: 0.28 };
// Brightness (0..1) at or above this counts as a light image. A bit high since white text has a drop shadow and stays readable on neutral backgrounds
const LIGHT_THRESHOLD = 0.6;

async function measureCoverTone(uri: string): Promise<CoverTone | undefined> {
  if (Platform.OS === 'web') return undefined;
  try {
    const { ImageManipulator, SaveFormat } = require('expo-image-manipulator') as typeof import('expo-image-manipulator');
    const src = await ImageManipulator.manipulate(uri).renderAsync();
    const { width: W, height: H } = src;
    const crop = {
      originX: Math.round(W * TEXT_REGION.x),
      originY: Math.round(H * TEXT_REGION.y),
      width: Math.max(1, Math.round(W * TEXT_REGION.w)),
      height: Math.max(1, Math.round(H * TEXT_REGION.h)),
    };
    const small = await ImageManipulator.manipulate(uri).crop(crop).resize({ width: 32 }).renderAsync();
    const out = await small.saveAsync({ format: SaveFormat.PNG });

    const { Skia, AlphaType, ColorType } = require('@shopify/react-native-skia') as typeof import('@shopify/react-native-skia');
    const data = await Skia.Data.fromURI(out.uri);
    const img = Skia.Image.MakeImageFromEncoded(data);
    if (!img) return undefined;
    const w = img.width();
    const h = img.height();
    const px = img.readPixels(0, 0, { width: w, height: h, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Unpremul });
    deleteFile(out.uri);
    if (!px || px.length < 4) return undefined;

    // Perceived brightness (relative luminance, sRGB), averaged over every pixel
    const lin = (c: number) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    let sum = 0;
    let n = 0;
    for (let i = 0; i + 3 < px.length; i += 4) {
      sum += 0.2126 * lin(px[i]) + 0.7152 * lin(px[i + 1]) + 0.0722 * lin(px[i + 2]);
      n++;
    }
    // Convert to a "perceptual" scale (close to linear with how bright it feels) then compare to the threshold
    const perceived = Math.pow(sum / n, 1 / 2.2);
    return perceived >= LIGHT_THRESHOLD ? 'light' : 'dark';
  } catch (e) {
    console.warn('[profile] tone', e);
    return undefined;
  }
}

// Cover set by an old version (no coverTone yet): measure once to catch up
export async function ensureCoverTone() {
  const p = getProfile();
  if (!p.cover || p.coverTone) return;
  const tone = await measureCoverTone(p.cover);
  if (tone && getProfile().cover === p.cover) updateProfile({ coverTone: tone });
}
