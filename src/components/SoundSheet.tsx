// Sound sheet (headset button of the player): 8D switch, stepped speed slider, sleep timer and log tiles.
// The sheet body is its own component: it reads the fx / sleep state with hooks, the ActionSheet itself does not redraw.
import React, { useCallback, useEffect, useState } from 'react';
import { Share, View } from 'react-native';
import { Text } from './T';
import { Ionicons } from '@expo/vector-icons';
import { useT } from '../i18n';
import { FxSpeed, fxLogText, setFxMode, setFxSpeed, useFxMode, useFxSpeed } from '../player/fxEngine';
import { useSleepTimer } from '../player/sleepTimer';
import { type SheetColors, useActionSheet } from './ActionSheet';
import { DetentSlider } from './DetentSlider';
import { liveSleepTimer, sleepLeftMinutes, useSleepTimerSheet } from './sleepTimerSheet';
import { Tap } from './Tap';
import { openAudioMode } from './AudioModeSheet';

// Slowed + reverb is hidden from the slider (not removed): a saved one still plays, and shows at the first stop
const STOPS: FxSpeed[] = ['slowed', 'normal', 'spedUp', 'nightcore'];

// Since the redesign (07/12) the headset button opens Audio mode as tiles (AudioModeSheet.tsx). The old sheet body
// below stays for now, unused, until the new one has been tried on phones.
export function useSoundSheet() {
  return useCallback(() => openAudioMode(), []);
}
void SoundSheetBody;
void useActionSheet;

function Label({ icon, text, colors }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string; colors: SheetColors }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
      <Ionicons name={icon} size={18} color={colors.textSecondary} />
      <Text style={{ color: colors.textSecondary, fontSize: 13, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}

function SoundSheetBody({ close, colors }: { close: () => void; dark: boolean; colors: SheetColors }) {
  const t = useT();
  const mode = useFxMode();
  const speed = useFxSpeed();
  const sleep = useSleepTimerSheet();
  const [preview, setPreview] = useState<number | null>(null); // stop under the finger while dragging

  const eight = mode === '8d'; // a saved 'hall' counts as off
  const index = Math.max(0, STOPS.indexOf(speed)); // slowedReverb → 0
  const stopLabel = (i: number) => t(`fx.speed.${STOPS[i]}` as const);
  const shownName = preview != null ? stopLabel(preview) : speed === 'slowedReverb' ? t('fx.speed.slowedReverb') : stopLabel(index);

  const segment = (on: boolean, label: string, run: () => void) => (
    <Tap
      kind="button"
      radius={12}
      haptic="select"
      onPress={run}
      style={{ flex: 1, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.accent : 'transparent' }}
    >
      <Text style={{ color: on ? colors.onAccent : colors.text, fontSize: 14, fontWeight: '700' }}>{label}</Text>
    </Tap>
  );

  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: 8 }}>
      <Label icon="sync-outline" text={t('fx.effect')} colors={colors} />
      <View style={{ flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 12, padding: 3 }}>
        {segment(!eight, t('fx.off'), () => setFxMode('off'))}
        {segment(eight, t('fx.8d.short'), () => setFxMode('8d'))}
      </View>

      <View style={{ marginTop: 18 }}>
        <Label icon="speedometer-outline" text={t('fx.speed.label', { name: shownName })} colors={colors} />
        <DetentSlider
          count={STOPS.length}
          index={index}
          labels={STOPS.map((_, i) => stopLabel(i))}
          onPreview={setPreview}
          onSelect={(i) => {
            setPreview(null);
            if (STOPS[i] !== speed) setFxSpeed(STOPS[i]);
          }}
          fill={colors.accent}
          thumb="#FFFFFF"
          track={colors.border}
          dot={colors.textSecondary}
        />
        {/* Labels under their stops (the track is inset by half a thumb, like the dots) */}
        <View style={{ marginHorizontal: 12, height: 16 }}>
          {STOPS.map((_, i) => {
            const last = STOPS.length - 1;
            const edge = i === 0 ? { left: -12, textAlign: 'left' as const } : i === last ? { right: -12, textAlign: 'right' as const } : { left: `${(i / last) * 100}%` as const, marginLeft: -32, textAlign: 'center' as const };
            return (
              <Text key={STOPS[i]} numberOfLines={1} style={[{ position: 'absolute', top: 0, width: 64, fontSize: 11, color: colors.textSecondary }, edge]}>
                {stopLabel(i)}
              </Text>
            );
          })}
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
        <SleepTile colors={colors} onPress={sleep.open} />
        <Tile
          colors={colors}
          icon="bug-outline"
          title={t('fx.logTile')}
          subtitle={t('fx.logTileSub')}
          onPress={() => {
            close();
            setTimeout(() => Share.share({ message: fxLogText() || '(empty)' }).catch(() => {}), 300);
          }}
        />
      </View>
    </View>
  );
}

function Tile({
  colors, icon, title, subtitle, on = false, onPress,
}: { colors: SheetColors; icon: React.ComponentProps<typeof Ionicons>['name']; title: string; subtitle: string; on?: boolean; onPress: () => void }) {
  const fg = on ? colors.onAccent : colors.text;
  return (
    <Tap
      kind="card"
      radius={18}
      onPress={onPress}
      style={{ flex: 1, minHeight: 72, borderRadius: 18, padding: 14, gap: 2, backgroundColor: on ? colors.accent : colors.surface }}
    >
      <Ionicons name={icon} size={22} color={fg} />
      <Text numberOfLines={1} style={{ color: fg, fontSize: 15, fontWeight: '700', marginTop: 4 }}>{title}</Text>
      <Text numberOfLines={1} style={{ color: on ? colors.onAccent : colors.textSecondary, fontSize: 12 }}>{subtitle}</Text>
    </Tap>
  );
}

// Re-renders itself once every 30 s while a minutes timer is on, so "23′ left" stays about right
function SleepTile({ colors, onPress }: { colors: SheetColors; onPress: () => void }) {
  const t = useT();
  const s = liveSleepTimer(useSleepTimer());
  const [, setNow] = useState(0);
  const timed = s.kind === 'at';
  useEffect(() => {
    if (!timed) return;
    const id = setInterval(() => setNow((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [timed]);
  const on = s.kind !== 'off';
  const subtitle = s.kind === 'at' ? t('sleep.tileLeft', { n: sleepLeftMinutes(s) }) : s.kind === 'endOfTrack' ? t('sleep.tileEnd') : t('sleep.tileOff');
  return <Tile colors={colors} icon={on ? 'moon' : 'moon-outline'} title={t('sleep.tile')} subtitle={subtitle} on={on} onPress={onPress} />;
}
