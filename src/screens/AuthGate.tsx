import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { syncSession, useSession } from '../data/auth';
import { kvGet, kvSet } from '../data/db';
import { syncProfile } from '../data/profile';
import { syncPosts } from '../data/social';
import { pullAbout, pushAbout, useAboutDone } from '../data/about';
import { AuthScreen } from './AuthScreen';
import { OB } from './onboarding/kit';
import { AboutFlow, WelcomeStep } from './onboarding/Flow';

// Preview of the first-run screens from the admin screen (nothing is signed in/out or saved)
let openPreview: (() => void) | null = null;
export function previewWelcome() {
  openPreview?.();
}

const INTRO_KEY = 'zyx.introSeen'; // this phone already went through Welcome and Language
type Stage = 'welcome' | 'auth';

// 11/12 (Tyson): the first-run flow is Welcome → Language → Sign in → Country → Age group → Occupation, then the app.
//  - Welcome and Language show once per phone; after a sign-out the gate opens on Sign in.
//  - The three questions are asked once: right after sign-in (accounts and guests), and once to everyone who was
//    already using Seas, the next time they open the app. An account that answered on another phone is not asked again.
//  - The old welcome screens (genres, what's inside, pick your look, drop the needle) are gone: the app learns what
//    you like from what you play.
// "entered" covers the case where the session can't be saved (e.g. web without SQLite): still let them in this time.
export function AuthGate({ children }: { children: React.ReactNode }) {
  const session = useSession();
  const aboutDone = useAboutDone();
  const [entered, setEntered] = useState(false);
  const [stage, setStage] = useState<Stage>(() => (kvGet<boolean>(INTRO_KEY) ? 'auth' : 'welcome'));
  const [ask, setAsk] = useState(false); // the three questions are on screen
  const [fresh, setFresh] = useState(false); // they follow a sign-in made in this run (the dashes carry on)
  // an account's answers may already be on the server: until that is known nothing of the app is shown
  const [checking, setChecking] = useState(() => !!session && session.mode === 'account' && !aboutDone);
  const [preview, setPreview] = useState<Stage | 'about' | null>(null);

  useEffect(() => {
    openPreview = () => setPreview('welcome');
    return () => {
      openPreview = null;
    };
  }, []);
  useEffect(() => {
    if (!session) setEntered(false); // just signed out
  }, [session]);
  // App start: check the session with the server (expired / signed out elsewhere → back to the sign-in screen)
  useEffect(() => {
    syncSession().then(() => {
      syncProfile();
      syncPosts();
      void pushAbout();
    });
  }, []);
  // Just signed in / switched account: fetch that account's profile and posts
  const accountId = session?.mode === 'account' ? session.id : undefined;
  useEffect(() => {
    if (!accountId) return;
    syncProfile();
    syncPosts();
    void pushAbout();
  }, [accountId]);

  // Signed in (or a guest) and never asked on this phone: ask once
  const mode = session?.mode;
  useEffect(() => {
    if (!mode || aboutDone) {
      setChecking(false);
      return;
    }
    if (mode === 'guest') {
      setChecking(false);
      setAsk(true);
      return;
    }
    let alive = true;
    const slow = new Promise<boolean>((r) => setTimeout(() => r(false), 2500));
    Promise.race([pullAbout(), slow]).then((answered) => {
      if (!alive) return;
      setChecking(false);
      if (!answered) setAsk(true);
    });
    return () => {
      alive = false;
    };
  }, [mode, accountId, aboutDone, entered]);

  const toAuth = () => {
    kvSet(INTRO_KEY, true);
    setStage('auth');
  };

  let body: React.ReactNode;
  if (!session && !entered) {
    body =
      stage === 'welcome' ? (
        <WelcomeStep onNext={toAuth} />
      ) : (
        <AuthScreen
          onBack={() => setStage('welcome')}
          onDone={() => {
            setFresh(true);
            setChecking(true);
            setEntered(true);
          }}
        />
      );
  } else if (checking) {
    body = <View style={{ flex: 1, backgroundColor: OB.bg }} />;
  } else if (ask && !aboutDone) {
    body = <AboutFlow base={fresh ? 2 : 0} onDone={() => setAsk(false)} />;
  } else {
    body = (
      <Animated.View entering={FadeIn.duration(350)} style={{ flex: 1 }}>
        {children}
      </Animated.View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      {body}
      {/* admin preview: drawn over the app so the app keeps its place underneath */}
      {preview && (
        <Animated.View entering={FadeIn.duration(250)} style={StyleSheet.absoluteFill}>
          {preview === 'welcome' ? (
            <WelcomeStep onNext={() => setPreview('auth')} />
          ) : preview === 'auth' ? (
            <AuthScreen preview onBack={() => setPreview('welcome')} onDone={() => setPreview('about')} />
          ) : (
            <AboutFlow preview onDone={() => setPreview(null)} />
          )}
        </Animated.View>
      )}
    </View>
  );
}
