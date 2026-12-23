import React from 'react';
import { ScrollView, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import Animated from 'react-native-reanimated';
import { useContentInsets } from './FloatingDock';
import { useRotateEnter } from './rotateEnter';

// Landscape: two columns, EACH SCROLLS ON ITS OWN (scrolling one leaves the other still), no scroll bars.
// left / right: each column's content. ratio: left column width (0..1). pad: inner padding of each column.
// leftFixed: the left column does not scroll (e.g. a profile with a fixed cover) — it lays itself out
// noEnter: no slide into place after rotating (Home does it per block)
export function SplitPane({
  left,
  right,
  ratio = 0.5,
  pad = 16,
  gap = 8,
  leftFixed,
  leftStyle,
  topExtra = 12,
  noEnter,
  leftWidth,
  divider,
}: {
  left: React.ReactNode;
  right: React.ReactNode;
  ratio?: number;
  pad?: number;
  gap?: number;
  leftFixed?: boolean;
  leftStyle?: StyleProp<ViewStyle>;
  topExtra?: number;
  noEnter?: boolean;
  // 10/12 (Home C sideways): a fixed-width left column instead of a share of the width, and a hairline between them
  leftWidth?: number;
  divider?: boolean;
}) {
  const insets = useContentInsets();
  // just turned sideways: the left column slides in from the left, the right one from the right (one beat later)
  const enter = useRotateEnter();
  const inL = noEnter ? undefined : enter(0, 'left');
  const inR = noEnter ? undefined : enter(1, 'right');
  const { theme } = useTheme();
  const leftBox = leftWidth
    ? [{ width: leftWidth, flexGrow: 0 }, divider ? { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: theme.colors.border } : null]
    : { flex: ratio };
  const content = { paddingTop: insets.top + topExtra, paddingBottom: insets.bottom + insets.endPadding, paddingHorizontal: pad };
  return (
    <View style={{ flex: 1, flexDirection: 'row', gap }}>
      {leftFixed ? (
        <Animated.View entering={inL} style={[leftBox, leftStyle]}>{left}</Animated.View>
      ) : (
        <ScrollView style={[leftBox, leftStyle]} contentContainerStyle={content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Animated.View entering={inL}>{left}</Animated.View>
        </ScrollView>
      )}
      <ScrollView style={leftWidth ? { flex: 1 } : { flex: 1 - ratio }} contentContainerStyle={content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Animated.View entering={inR}>{right}</Animated.View>
      </ScrollView>
    </View>
  );
}
