import React, { Suspense, useRef } from 'react';

// "Freezes" a hidden part of the UI: React skips redrawing it until it is shown again.
// Used for hidden tabs and pages deep in the stack: they used to redraw whenever playback state changed
// (repeat / shuffle, song change...) although nobody could see them → dropped frames.
// Same trick as react-freeze (used by react-native-screens): the frozen part "waits" on an unfinished promise,
// React keeps it on screen as it is (already hidden) and does not run it again.
type Pending = { promise?: Promise<void>; resolve?: () => void };

function Suspender({ freeze, children }: { freeze: boolean; children: React.ReactNode }) {
  const p = useRef<Pending>({}).current;
  if (freeze) {
    if (!p.promise) p.promise = new Promise<void>((r) => (p.resolve = r));
    throw p.promise;
  }
  if (p.promise) {
    p.resolve?.();
    p.promise = undefined;
    p.resolve = undefined;
  }
  return <>{children}</>;
}

export function Freeze({ freeze, children }: { freeze: boolean; children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Suspender freeze={freeze}>{children}</Suspender>
    </Suspense>
  );
}
