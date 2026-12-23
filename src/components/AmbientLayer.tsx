
import { Platform } from 'react-native';

// The theme's background effect layer (Snow: falling snow, Green: falling leaves). Skia loads on iOS/Android only, web skips it
const impl = Platform.OS === 'web' ? null : (require('../theme/effects/Ambient') as typeof import('../theme/effects/Ambient'));

export function AmbientEffect({ paused }: { paused?: boolean }) {
  if (!impl) return null;
  // Still background scene (Sakura, Meteor shower) + the moving part
  return (
    <>
      <impl.ThemeScene />
      <impl.AmbientEffect paused={paused} />
    </>
  );
}
