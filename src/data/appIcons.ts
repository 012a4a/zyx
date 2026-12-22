import { requireOptionalNativeModule } from 'expo';
import { AppState, Platform } from 'react-native';
import type { ImageSourcePropType } from 'react-native';
import type { StringKey } from '../i18n/strings';
import { log } from './applog';

// App icon collection (Settings → App icon), via expo-alternate-app-icons (30/11/2026).
// The icons themselves are built into the app (app.json → plugins → expo-alternate-app-icons): iOS and Android only
// switch between icons that were there at build time, so a new icon needs a new build, never just an OTA update.
// `id` is the icon name in app.json (null = the app's own default icon). Keep this list in the same order.
// The collection is 26 icons from the designer: Default (Blue) first, then the colours alphabetically, then the
// seasonal ones in calendar order. Names are shown as plain English text on purpose (they are brand-like names).
// `labelKey` is only used by the default entry, so it still follows the app language.
// by: who drew it (partner icons), shown under the name
const SEAS_ONE_ICON = true;
export type AppIcon = { id: string | null; label: string; labelKey?: StringKey; preview: ImageSourcePropType; by?: string };
export const APP_ICONS: AppIcon[] = [
  { id: null, label: 'Default', labelKey: 'appIcon.default', preview: require('../../assets/app-icons/previews/default.png') },
  { id: 'Blue', label: 'Blue', preview: require('../../assets/app-icons/previews/blue.png') },
  { id: 'Aurora', label: 'Aurora', preview: require('../../assets/app-icons/previews/aurora.png') },
  { id: 'Berry', label: 'Berry', preview: require('../../assets/app-icons/previews/berry.png') },
  { id: 'Coral', label: 'Coral', preview: require('../../assets/app-icons/previews/coral.png') },
  { id: 'Cyan', label: 'Cyan', preview: require('../../assets/app-icons/previews/cyan.png') },
  { id: 'Electric', label: 'Electric', preview: require('../../assets/app-icons/previews/electric.png') },
  { id: 'Indigo', label: 'Indigo', preview: require('../../assets/app-icons/previews/indigo.png') },
  { id: 'Lavender', label: 'Lavender', preview: require('../../assets/app-icons/previews/lavender.png') },
  { id: 'Lime', label: 'Lime', preview: require('../../assets/app-icons/previews/lime.png') },
  { id: 'Midnight', label: 'Midnight', preview: require('../../assets/app-icons/previews/midnight.png') },
  { id: 'Mint', label: 'Mint', preview: require('../../assets/app-icons/previews/mint.png') },
  { id: 'Ocean', label: 'Ocean', preview: require('../../assets/app-icons/previews/ocean.png') },
  { id: 'Orange', label: 'Orange', preview: require('../../assets/app-icons/previews/orange.png') },
  { id: 'Pink', label: 'Pink', preview: require('../../assets/app-icons/previews/pink.png') },
  { id: 'Prism', label: 'Prism', preview: require('../../assets/app-icons/previews/prism.png') },
  { id: 'Purple', label: 'Purple', preview: require('../../assets/app-icons/previews/purple.png') },
  { id: 'Sunset', label: 'Sunset', preview: require('../../assets/app-icons/previews/sunset.png') },
  { id: 'Teal', label: 'Teal', preview: require('../../assets/app-icons/previews/teal.png') },
  { id: 'Violet', label: 'Violet', preview: require('../../assets/app-icons/previews/violet.png') },
  { id: 'Yellow', label: 'Yellow', preview: require('../../assets/app-icons/previews/yellow.png') },
  { id: 'Spring', label: 'Spring', preview: require('../../assets/app-icons/previews/spring.png') },
  { id: 'Summer', label: 'Summer', preview: require('../../assets/app-icons/previews/summer.png') },
  { id: 'Autumn', label: 'Autumn', preview: require('../../assets/app-icons/previews/autumn.png') },
  { id: 'Winter', label: 'Winter', preview: require('../../assets/app-icons/previews/winter.png') },
  { id: 'Halloween', label: 'Halloween', preview: require('../../assets/app-icons/previews/halloween.png') },
  { id: 'Christmas', label: 'Christmas', preview: require('../../assets/app-icons/previews/christmas.png') },
];

// Wordmark icons (10/12/2026): two letter shapes, each in six colours. The user picks a shape and a colour and the app
// switches to the icon named <shape><colour> in app.json. iOS gets three files per icon (light, dark, tinted); the
// colours cannot be mixed at run time, every combination is built into the app.
export type WordShape = 'Zyx' | 'Zxal';
export type WordColor = 'Indigo' | 'Violet' | 'Teal' | 'Rose' | 'Ember' | 'Moss';
export const WORD_SHAPES: { key: WordShape; label: string; clear: ImageSourcePropType }[] = [
  { key: 'Zyx', label: 'ZY / X', clear: require('../../assets/app-icons/previews/zyx-clear.png') },
  { key: 'Zxal', label: 'ZX / AL', clear: require('../../assets/app-icons/previews/zxal-clear.png') },
];
// swatch: light, main and deep tone of the colour (the dot in the picker is a gradient of the three)
export const WORD_COLORS: { key: WordColor; swatch: [string, string, string] }[] = [
  { key: 'Indigo', swatch: ['#8C9BF0', '#4C5CC4', '#2F3C93'] },
  { key: 'Violet', swatch: ['#B9A0F5', '#7B57CF', '#57379F'] },
  { key: 'Teal', swatch: ['#7FD6D0', '#2C9399', '#16656C'] },
  { key: 'Rose', swatch: ['#F3A3BF', '#C4567F', '#93345C'] },
  { key: 'Ember', swatch: ['#F6B77E', '#CF7434', '#9A4A1C'] },
  { key: 'Moss', swatch: ['#A0D9A6', '#4C9360', '#2F6540'] },
];
export const WORD_PREVIEWS: Record<string, { light: ImageSourcePropType; dark: ImageSourcePropType }> = {
  ZyxIndigo: { light: require('../../assets/app-icons/previews/zyx-indigo.png'), dark: require('../../assets/app-icons/previews/zyx-indigo-dark.png') },
  ZyxViolet: { light: require('../../assets/app-icons/previews/zyx-violet.png'), dark: require('../../assets/app-icons/previews/zyx-violet-dark.png') },
  ZyxTeal: { light: require('../../assets/app-icons/previews/zyx-teal.png'), dark: require('../../assets/app-icons/previews/zyx-teal-dark.png') },
  ZyxRose: { light: require('../../assets/app-icons/previews/zyx-rose.png'), dark: require('../../assets/app-icons/previews/zyx-rose-dark.png') },
  ZyxEmber: { light: require('../../assets/app-icons/previews/zyx-ember.png'), dark: require('../../assets/app-icons/previews/zyx-ember-dark.png') },
  ZyxMoss: { light: require('../../assets/app-icons/previews/zyx-moss.png'), dark: require('../../assets/app-icons/previews/zyx-moss-dark.png') },
  ZxalIndigo: { light: require('../../assets/app-icons/previews/zxal-indigo.png'), dark: require('../../assets/app-icons/previews/zxal-indigo-dark.png') },
  ZxalViolet: { light: require('../../assets/app-icons/previews/zxal-violet.png'), dark: require('../../assets/app-icons/previews/zxal-violet-dark.png') },
  ZxalTeal: { light: require('../../assets/app-icons/previews/zxal-teal.png'), dark: require('../../assets/app-icons/previews/zxal-teal-dark.png') },
  ZxalRose: { light: require('../../assets/app-icons/previews/zxal-rose.png'), dark: require('../../assets/app-icons/previews/zxal-rose-dark.png') },
  ZxalEmber: { light: require('../../assets/app-icons/previews/zxal-ember.png'), dark: require('../../assets/app-icons/previews/zxal-ember-dark.png') },
  ZxalMoss: { light: require('../../assets/app-icons/previews/zxal-moss.png'), dark: require('../../assets/app-icons/previews/zxal-moss-dark.png') },
};
export const wordIconId = (shape: WordShape, color: WordColor): string | null => (shape === 'Zxal' && color === 'Teal' ? null : `${shape}${color}`);
export function parseWordIcon(id: string | null): { shape: WordShape; color: WordColor } | null {
  if (id === null) return { shape: 'Zxal', color: 'Teal' }; // the app's own icon is ZX / AL in Teal (10/12)
  if (!WORD_PREVIEWS[id]) return null;
  const shape: WordShape = id.startsWith('Zxal') ? 'Zxal' : 'Zyx';
  return { shape, color: id.slice(shape.length) as WordColor };
}
// Seasonal icons drawn for the wordmark
export const SEASONAL_ICONS: AppIcon[] = [
  { id: 'ZxalChristmas', label: 'Christmas', preview: require('../../assets/app-icons/previews/zxal-christmas.png') },
];

// Partner icons (12/12): icons made for Seas by people from the community, credited by name.
// A new icon is a native change: it can only be set on builds made after it was added (v1.4.0 and later).
export const PARTNER_ICONS: AppIcon[] = [
  { id: 'PartnerRain', label: 'Rainy glass', by: 'z4nex', preview: require('../../assets/app-icons/previews/z4nex-rain.png') },
];

type NativeIcons = {
  supportsAlternateIcons: boolean;
  getAppIconName(): string | null;
  setAlternateAppIcon(name: string | null): Promise<string | null>;
};
// Optional on purpose: phones on an older build get this code by OTA update without the native module, and must not
// crash. There the App icon row is simply hidden.
const native = requireOptionalNativeModule<NativeIcons>('ExpoAlternateAppIcons');

// Seas: one icon (its own art). The collection here is ZYX's "Z" logo icons, no longer built into the app (app.json)
export function appIconsAvailable(): boolean {
  if (SEAS_ONE_ICON) return false;
  return !!native?.supportsAlternateIcons;
}

function nativeIcon(): string | null {
  try {
    const name = native?.getAppIconName() ?? null;
    return name === 'Default' ? null : name;
  } catch {
    return null;
  }
}

// Android switches icons by turning launcher entries of the app on and off. Turning off the entry the screen was
// opened from closes the screen (log A51 30/11: app sent to the background, music paused, reopened on Home). So on
// Android the chosen icon waits here and is applied when the user leaves the app. iOS changes it right away.
let pending: string | null | undefined; // undefined = nothing waiting
let listening = false;
function applyOnLeave() {
  if (listening) return;
  listening = true;
  AppState.addEventListener('change', (s) => {
    if (s !== 'background' || pending === undefined || !native) return;
    const id = pending;
    pending = undefined;
    native
      .setAlternateAppIcon(id)
      .then(() => log('ui', `đổi icon app (khi rời app): ${id ?? 'mặc định'}`))
      .catch((e) => log('ui', `đổi icon app thất bại (${id ?? 'mặc định'}): ${String((e as Error)?.message ?? e)}`));
  });
}

// The icon the user chose: the waiting one on Android, else the one the home screen shows
export function currentAppIcon(): string | null {
  return pending !== undefined ? pending : nativeIcon();
}
export function appIconPending(): boolean {
  return pending !== undefined;
}

export async function setAppIcon(id: string | null): Promise<'done' | 'pending' | 'failed'> {
  if (!native) return 'failed';
  if (Platform.OS === 'android') {
    // picking the icon the home screen already shows cancels a waiting change
    pending = id === nativeIcon() ? undefined : id;
    applyOnLeave();
    log('ui', `chọn icon app: ${id ?? 'mặc định'} (đổi khi rời app)`);
    return pending === undefined ? 'done' : 'pending';
  }
  try {
    await native.setAlternateAppIcon(id);
    log('ui', `đổi icon app: ${id ?? 'mặc định'}`);
    return 'done';
  } catch (e) {
    log('ui', `đổi icon app thất bại (${id ?? 'mặc định'}): ${String((e as Error)?.message ?? e)}`);
    return 'failed';
  }
}
