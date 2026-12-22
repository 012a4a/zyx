// Settings › Support Seas (28/11): optional donations. Vietnam: the Vietcombank VietQR (same one as the README banner);
// worldwide: Ko-fi and PayPal. Nothing is locked behind a donation.
// 07/12 redesign: gradient hero, Vietnam / worldwide tiles, milestone checklist, top-3 tiles, latest donations.
// 04/12: funding progress toward the next milestone, milestones, top donors and the public statement (read-only data
// from Supabase, see data/donations.ts).
import { FrostFill } from '../components/kit/FrostFill';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/T';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { Tap } from '../components/Tap';
import { useTheme } from '../theme/ThemeProvider';
import { useContentInsets } from '../components/FloatingDock';
import { useT } from '../i18n';
import { Group, GROUP_COLORS, PageHeader, Row } from '../components/SettingsUI';
import { log as appLog } from '../data/applog';
import { GlassFill, glassShadow } from '../components/Glass';
import { POP_ACCENTS, popMode } from '../theme/pop';
import { fetchFunding, readFundingCache, type Donation, type Funding } from '../data/donations';
import type { StringKey } from '../i18n';

const PAYPAL = 'https://paypal.me/Tysonneee';
const KOFI = 'https://ko-fi.com/henrywizzrd';
const STATEMENT_PAGE = 20;
const CARD_R = 18;

const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plain = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const CHANNEL_KEY: Record<string, StringKey> = {
  vietqr: 'donate.channel.vietqr',
  paypal: 'donate.channel.paypal',
  kofi: 'donate.channel.kofi',
  other: 'donate.channel.other',
};

export function SupportScreen() {
  const { theme } = useTheme();
  const t = useT();
  const pad = useContentInsets();
  const { text, textSecondary, accent } = theme.colors;
  const pop = theme.style === 'pop';

  const [funding, setFunding] = useState<Funding | null>(() => readFundingCache());
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const f = await fetchFunding();
      if (!alive.current) return;
      setFunding(f);
      setFailed(false);
    } catch (e) {
      appLog('ui', `support: funding load failed ${String((e as Error)?.message ?? e)}`);
      if (alive.current) setFailed(true); // keep whatever is cached
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    if (alive.current) setRefreshing(false);
  }, [load]);

  // The next milestone not reached yet (all reached: the last one). A milestone is reached when total >= its amount
  const total = funding?.totalUsd ?? 0;
  const milestones = funding?.milestones ?? [];
  const next = milestones.find((m) => total < m.amountUsd) ?? milestones[milestones.length - 1];
  const pct = next ? Math.min(1, total / next.amountUsd) : 0;
  const title = (m: { titleVi: string; titleEn: string }) => m.titleEn;
  const note = (m: { noteVi?: string; noteEn?: string }) => m.noteEn;

  const donations = funding?.donations ?? [];
  const shown = showAll ? donations : donations.slice(0, STATEMENT_PAGE);
  const statementHint = (d: Donation) => {
    const channel = t(CHANNEL_KEY[d.channel] ?? 'donate.channel.other');
    const lines = [d.receivedOn ? `${d.receivedOn} · ${channel}` : channel];
    if (d.originalCurrency && d.originalCurrency !== 'USD' && d.originalAmount != null) {
      const rate = d.fxRate != null ? ` · ${t('donate.rate', { rate: plain(d.fxRate), cur: d.originalCurrency })}` : '';
      lines.push(`${plain(d.originalAmount)} ${d.originalCurrency}${rate}`);
    }
    if (d.message) lines.push(`“${d.message}”`);
    return lines.join('\n');
  };

  // Which way to support is open below the two tiles: Vietnam (QR) or worldwide (Ko-fi / PayPal)
  const [way, setWay] = useState<'vn' | 'world'>('world');
  const dark = theme.colors.glassTint === 'dark';
  const skin = (r: number) =>
    pop
      ? { backgroundColor: popMode.fill, borderWidth: popMode.line, borderColor: popMode.ink, boxShadow: `${popMode.offset}px ${popMode.offset}px 0px ${popMode.shadow}` }
      : {}; // 11/12 (Tyson): frosted tiles, no shadow
  const left = next ? Math.max(0, next.amountUsd - total) : 0;
  // the bar runs from 0 to the total once, when the page opens (07/12); later changes move it from where it is
  const reduced = useReducedMotion();
  const bar = useSharedValue(0);
  useEffect(() => {
    if (!next) return;
    bar.set(reduced ? pct : withTiming(pct, { duration: 700, easing: Easing.bezier(0.23, 1, 0.32, 1) }));
  }, [pct, !!next]); // eslint-disable-line react-hooks/exhaustive-deps
  const barStyle = useAnimatedStyle(() => ({ width: `${bar.get() * 100}%` }));

  // 1. Hero: total raised, progress to the next milestone
  const hero = (
    <View style={[{ marginTop: 18, borderRadius: CARD_R, borderCurve: 'continuous', overflow: 'hidden' }, pop ? skin(CARD_R) : null]}>
      <LinearGradient colors={['#FF5E8A', '#8B5CF6']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={{ padding: 18 }}>
        <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13, fontWeight: '700' }}>{t('donate.raised')}</Text>
        <Text style={{ color: '#FFFFFF', fontSize: 36, fontWeight: '700', marginTop: 2, fontVariant: ['tabular-nums'] }}>{usd(total)}</Text>
        {next ? (
          <>
            <View style={styles.track}>
              <Animated.View style={[{ height: '100%', borderRadius: 5, backgroundColor: '#FFFFFF' }, barStyle]} />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, gap: 10 }}>
              <Text style={{ color: '#FFFFFF', fontSize: 13.5, fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>{title(next)}</Text>
              <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: '700' }}>
                {t('donate.toGo', { pct: String(Math.round(pct * 100)), left: usd(left) })}
              </Text>
            </View>
          </>
        ) : null}
      </View>
    </View>
  );

  // 2. Two tiles: in Vietnam / worldwide. The chosen one gets a ring; what's under them follows the choice
  const wayTile = (id: 'vn' | 'world', icon: React.ComponentProps<typeof Ionicons>['name'], label: string, sub: string) => {
    const on = way === id;
    return (
      <Tap
        kind="button"
        radius={20}
        onPress={() => setWay(id)}
        style={[styles.wayTile, skin(18), on ? { borderWidth: pop ? popMode.line + 1 : 2, borderColor: pop ? popMode.ink : accent } : null, pop && on ? { backgroundColor: POP_ACCENTS.yellow } : null]}
      >
        {!pop && <FrostFill radius={20} />}
        <Ionicons name={icon} size={24} color={pop ? '#111111' : on ? accent : text} />
        <Text style={{ color: pop ? '#111111' : text, fontSize: 15.5, fontWeight: '700', marginTop: 10 }}>{label}</Text>
        <Text style={{ color: pop ? '#111111' : textSecondary, fontSize: 12.5, marginTop: 2 }}>{sub}</Text>
      </Tap>
    );
  };
  const ways = (
    <View style={{ flexDirection: 'row', gap: 12, marginTop: 14 }}>
      {wayTile('vn', 'qr-code', t('support.vn'), t('support.vnShort'))}
      {wayTile('world', 'globe-outline', t('support.world'), t('support.worldShort'))}
    </View>
  );
  const wayBody =
    way === 'vn' ? (
      <View style={{ alignItems: 'center', paddingTop: 18 }}>
        {/* only the QR code in a plain white frame; no account details written as text anywhere */}
        <View style={{ backgroundColor: '#FFFFFF', borderRadius: 22, padding: 8, borderCurve: 'continuous', borderWidth: pop ? popMode.line : 0, borderColor: popMode.ink }}>
          <Image source={require('../../assets/support/vcb-qr-only.png')} style={{ width: 228, height: 228 }} accessibilityLabel="Vietcombank VietQR code" />
        </View>
        <Text style={{ color: textSecondary, fontSize: 13, lineHeight: 18, textAlign: 'center', marginTop: 12, paddingHorizontal: 12 }}>{t('support.vnHint')}</Text>
      </View>
    ) : (
      <Group label={t('support.world')} color={GROUP_COLORS.sky}>
        <Row
          first
          title={t('support.kofi')}
          hint="ko-fi.com/henrywizzrd"
          onPress={() => {
            appLog('ui', 'support: open Ko-fi');
            Linking.openURL(KOFI).catch(() => {});
          }}
          right={<Ionicons name="open-outline" size={18} color={textSecondary} />}
        />
        <Row
          title={t('support.paypal')}
          hint="paypal.me/Tysonneee"
          onPress={() => {
            appLog('ui', 'support: open PayPal');
            Linking.openURL(PAYPAL).catch(() => {});
          }}
          right={<Ionicons name="open-outline" size={18} color={textSecondary} />}
        />
      </Group>
    );

  const retryRow = <Row first title={t('donate.retry')} onPress={load} right={<Ionicons name="refresh" size={18} color={textSecondary} />} />;
  const top3 = (funding?.top ?? []).slice(0, 3);
  const MEDAL = ['#FFD23F', '#C9CED6', '#E0A36B'];

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={text} />}
        contentContainerStyle={{ paddingTop: pad.top + 8, paddingBottom: pad.bottom + pad.endPadding, paddingHorizontal: 16, width: '100%', maxWidth: 560, alignSelf: 'center' }}
      >
        <PageHeader title={t('settings.support')} />
        <Text style={{ color: text, fontSize: 15, lineHeight: 22, marginTop: 10 }}>{t('support.body')}</Text>

        {funding ? hero : loading ? <ActivityIndicator color={text} style={{ marginTop: 24 }} /> : failed ? <Group label={t('donate.statement')} color={GROUP_COLORS.mint}>{retryRow}</Group> : null}

        {ways}
        {/* the part under the two tiles cross-fades when the tile changes */}
        <Animated.View key={way} entering={reduced ? undefined : FadeIn.duration(200)} exiting={reduced ? undefined : FadeOut.duration(120)}>
          {wayBody}
        </Animated.View>

        {funding && (
          <>
            {/* 3. Milestones: tick when reached, percent on the one being funded now */}
            {milestones.length > 0 && (
              <Group label={t('donate.milestones')} color={GROUP_COLORS.lilac}>
                {milestones.map((m, i) => {
                  const reached = total >= m.amountUsd;
                  const current = !reached && m === next;
                  return (
                    <Row
                      key={m.id}
                      first={i === 0}
                      title={title(m)}
                      hint={[usd(m.amountUsd), note(m)].filter(Boolean).join(' · ')}
                      left={<Ionicons name={reached ? 'checkmark-circle' : current ? 'ellipse' : 'ellipse-outline'} size={24} color={reached ? '#34C759' : current ? accent : textSecondary} />}
                      right={current ? <Text style={{ color: accent, fontSize: 14, fontWeight: '700' }}>{`${Math.round(pct * 100)}%`}</Text> : undefined}
                    />
                  );
                })}
              </Group>
            )}

            {/* 4. Top supporters: three tiles, ranks 1-3 */}
            <Group label={t('donate.top')} color={GROUP_COLORS.coral}>
              {top3.length === 0 ? (
                <Row first title={t('donate.noneYet')} />
              ) : (
                <View style={{ flexDirection: 'row', gap: 10, paddingVertical: 12 }}>
                  {top3.map((d, i) => (
                    <View key={d.name.toLowerCase()} style={[styles.topTile, { backgroundColor: pop ? POP_ACCENTS.yellow : theme.colors.surface }, pop ? { borderWidth: 2, borderColor: popMode.ink } : null]}>
                      <View style={[styles.rank, { backgroundColor: MEDAL[i] }]}>
                        <Text style={{ color: '#111111', fontSize: 13, fontWeight: '700' }}>{i + 1}</Text>
                      </View>
                      <Text style={{ color: pop ? '#111111' : text, fontSize: 14, fontWeight: '700', marginTop: 8 }} numberOfLines={1}>{d.name}</Text>
                      <Text style={{ color: pop ? '#111111' : textSecondary, fontSize: 13, fontWeight: '700', marginTop: 2, fontVariant: ['tabular-nums'] }}>{usd(d.totalUsd)}</Text>
                    </View>
                  ))}
                </View>
              )}
            </Group>

            {/* 5. Latest donations, newest first (the public statement) */}
            <Group label={t('donate.latest')} color={GROUP_COLORS.mint}>
              {donations.length === 0 ? (
                <Row first title={t('donate.noneYet')} />
              ) : (
                <>
                  {shown.map((d, i) => (
                    <Row
                      key={d.id}
                      first={i === 0}
                      title={d.donorName}
                      hint={statementHint(d)}
                      right={<Text style={{ color: text, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{usd(d.amountUsd)}</Text>}
                    />
                  ))}
                  {!showAll && donations.length > STATEMENT_PAGE && (
                    <Row title={t('donate.showAll')} onPress={() => setShowAll(true)} right={<Ionicons name="chevron-down" size={18} color={textSecondary} />} />
                  )}
                </>
              )}
              {/* Showing the cached copy but the refresh failed */}
              {failed && <Row title={t('donate.retry')} onPress={load} right={<Ionicons name="refresh" size={18} color={textSecondary} />} />}
            </Group>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 10, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.3)', overflow: 'hidden', marginTop: 14 },
  wayTile: { flex: 1, padding: 14, borderRadius: 20, borderCurve: 'continuous', minHeight: 112 },
  topTile: { flex: 1, padding: 12, borderRadius: 16, borderCurve: 'continuous', alignItems: 'center' },
  rank: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
});
