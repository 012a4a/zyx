import React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import RNMaskedView from '@react-native-masked-view/masked-view';

const MaskedView = RNMaskedView as unknown as React.ComponentType<any>;

// Makes the bottom of a header image (album cover, artist photo...) fade to TRANSPARENT, melting into the background.
// It used to lay a strip of the background colour over the image's bottom: patterned backgrounds (stars, petals, photo / video) showed a hard line.
// from: where (0..1 of the height) the fade starts
export function FadeBottom({ children, from = 0.5 }: { children: React.ReactNode; from?: number }) {
  if (Platform.OS === 'web') return <>{children}</>;
  return (
    <MaskedView
      style={StyleSheet.absoluteFill}
      maskElement={<LinearGradient colors={['#000', '#000', 'transparent']} locations={[0, from, 1]} style={{ flex: 1 }} />}
    >
      {children}
    </MaskedView>
  );
}
