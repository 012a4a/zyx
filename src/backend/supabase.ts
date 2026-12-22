import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { ONLINE } from './online';

// Online mode: your own Supabase project. Its URL and publishable key are public (they ship inside the app); data is
// protected by Row Level Security in the database. NEVER put a secret / service_role key here.
// The fork used to point at the original ZYX author's server; that link is gone on purpose.
const SUPABASE_URL = ''; // e.g. 'https://<your-project>.supabase.co'
const SUPABASE_KEY = ''; // e.g. 'sb_publishable_...'

// Offline mode (ONLINE = false): every call answers at once, without touching the network, the way a server that
// can't be reached would: { data: null, error }. The data modules already handle that answer (they are written to
// survive no signal), so the app behaves as a guest with no connection to any server. A few calls get the exact
// empty shape their callers read: no session, no user, an auth listener that can be unsubscribed.
const OFFLINE_ERROR = { name: 'Offline', message: 'Seas runs without a server', status: 0, code: 'offline' };
const OFFLINE_RESULT = { data: null, error: OFFLINE_ERROR, count: null, status: 0, statusText: 'offline' };
const answer = () => Promise.resolve(OFFLINE_RESULT);

// A query chain (from().select().eq()..., rpc, functions, storage, channel().on().subscribe()): every step returns
// the same chain, and awaiting it gives OFFLINE_RESULT
function offlineChain(): any {
  const chain: any = new Proxy(function () {}, {
    apply: () => chain,
    get(_t, prop) {
      if (prop === 'then') return (ok: any, fail: any) => answer().then(ok, fail);
      if (prop === 'catch') return (fail: any) => answer().catch(fail);
      if (prop === 'finally') return (f: any) => answer().finally(f);
      if (prop === 'data') return { publicUrl: '' }; // storage.from().getPublicUrl(path).data.publicUrl is read synchronously
      return chain;
    },
  });
  return chain;
}

const offlineAuth = new Proxy(
  {
    getSession: async () => ({ data: { session: null }, error: null }),
    getUser: async () => ({ data: { user: null }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    startAutoRefresh: async () => {},
    stopAutoRefresh: async () => {},
  } as Record<string, unknown>,
  { get: (t, prop: string) => (prop in t ? t[prop] : answer) }, // sign in, sign up, reset... -> the offline answer
);

const offlineClient = new Proxy({} as Record<string, unknown>, {
  get: (_t, prop) => (prop === 'auth' ? offlineAuth : offlineChain()),
}) as unknown as SupabaseClient;

export const supabase: SupabaseClient = ONLINE
  ? createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        storage: Platform.OS === 'web' ? undefined : AsyncStorage, // keep the session on the phone
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
        flowType: 'pkce', // Google sign-in in the browser: the server returns a code, the app swaps it for a session
      },
    })
  : offlineClient;

// Only refresh the session while the app is on screen (saves battery; Supabase's advice for React Native)
if (ONLINE && Platform.OS !== 'web') {
  AppState.addEventListener('change', (s) => {
    if (s === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
