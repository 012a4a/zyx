// Settings › Log: copy or share one day's log. Logs are scrubbed of IP addresses and stream tokens first.
import { Platform, Share } from 'react-native';
import { getDayLines, logToText, type LogLine } from './applog';
import { scrubLog } from './blackbox';

interface DeviceInfo { model: string; os: string; appVersion: string; updateId: string }

let infoP: Promise<DeviceInfo> | null = null;
export function deviceInfo(): Promise<DeviceInfo> {
  if (infoP) return infoP;
  infoP = (async () => {
    let appVersion = '';
    try {
      const A = require('expo-application') as typeof import('expo-application');
      appVersion = [A.nativeApplicationVersion, A.nativeBuildVersion && `(${A.nativeBuildVersion})`].filter(Boolean).join(' ');
    } catch {}
    const model = (Platform.constants as { interfaceIdiom?: string }).interfaceIdiom === 'pad' ? 'iPad' : Platform.OS === 'ios' ? 'iPhone' : Platform.OS;
    let updateId = '';
    try {
      updateId = (require('expo-updates') as typeof import('expo-updates')).updateId ?? 'embedded';
    } catch {}
    return { model, os: `${Platform.OS} ${Platform.Version}`, appVersion, updateId };
  })();
  return infoP;
}

async function dayText(day: string, lines?: LogLine[]): Promise<string> {
  const info = await deviceInfo();
  const body = logToText(lines ?? getDayLines(day));
  const head = `Seas log · ${day}\nDevice: ${info.model} · ${info.os} · Seas ${info.appVersion} · update ${info.updateId.slice(0, 8)}\n\n`;
  return scrubLog(head + body);
}

// Copy: the system share sheet (it has "Copy")
export async function copyDay(day: string, lines?: LogLine[]) {
  await Share.share({ message: await dayText(day, lines) }).catch(() => {});
}

// Send as a .txt file (iOS shares the file; Android's share sheet only takes text, so it sends the text)
export async function sendDayFile(day: string, lines?: LogLine[]) {
  const text = await dayText(day, lines);
  if (Platform.OS !== 'ios') return void Share.share({ message: text }).catch(() => {});
  try {
    const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
    const f = new File(Paths.cache, `seas-log-${day}.txt`);
    if (f.exists) f.delete();
    f.create();
    f.write(text);
    await Share.share({ url: f.uri });
  } catch {
    await Share.share({ message: text }).catch(() => {});
  }
}
