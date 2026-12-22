import { createAudioPlayer, createAudioPlaylist, setAudioModeAsync, AudioMetadata, AudioPlayer, AudioPlaylist } from 'expo-audio';
import { AppState } from 'react-native';

// ---- Trình phát chính của app: một "danh sách phát" (AudioPlaylist) thay vì một bài đơn lẻ.
// Lý do: màn hình khoá / Dynamic Island / thông báo Android chỉ có nút Bài trước / Bài sau khi trình phát có bài trước / sau.
// Danh sách phát ở đây là một "cửa sổ" nhỏ bám theo hàng đợi của app:
//   [ ...các bài đã phát | bài đang phát | bài kế tiếp (link đã lấy sẵn) ]
//  - hết bài: trình phát tự chuyển sang bài kế tiếp ngay (không có khoảng im lặng, chạy được cả khi tắt màn hình)
//  - bấm Bài sau / Bài trước ở màn hình khoá: trình phát tự chuyển, rồi báo cho app (onTrackChange) để app cập nhật theo
//  - app tự chọn bài (bấm bài khác, bấm Next trong app...): app gọi startTrack()
// Mỗi ô trong danh sách gắn với một "key" = mã của bài trong hàng đợi (qid), để biết ô nào là bài nào.

let pl: AudioPlaylist | null = null;
let keys: string[] = [];
let uris: string[] = []; // link của từng ô (song song với keys) — để crossfade mở lại đúng bài đang phát
let currentKey: string | null = null;
let lockScreenOn = false;
let trackListener: ((key: string) => void) | null = null;

// ---- Âm lượng
// userVol = âm lượng người dùng kéo trong player. fxMix = phần tiếng đang chuyển sang bộ hiệu ứng (Chế độ âm thanh, 0..1):
// khi bật 8D / Phòng hoà nhạc, trình phát chính vẫn chạy (giữ màn hình khoá, chạy nền, chuyển bài) nhưng im tiếng,
// tiếng thật phát ra từ bộ hiệu ứng (src/player/fxEngine.ts)
let userVol = 1;
let fxMix = 0;
let duck = 1; // hạ nhỏ tạm thời khi đổi chế độ âm thanh (nhỏ xuống rồi to dần lên)
let xIn = 1; // crossfade: bài mới to dần từ 0 lên 1
let sleepFade = 1; // sleep timer: fades to 0 over the last 30 s before it pauses (sleepTimer.ts)
const volListeners = new Set<(v: number) => void>();
function applyVolume() {
  if (pl) pl.volume = userVol * (1 - fxMix) * duck * xIn * sleepFade;
}
export function getUserVolume() {
  return userVol;
}
export function setUserVolume(v: number) {
  userVol = Math.max(0, Math.min(1, v));
  applyVolume();
  volListeners.forEach((l) => l(userVol));
}
export function onUserVolume(cb: (v: number) => void) {
  volListeners.add(cb);
  return () => {
    volListeners.delete(cb);
  };
}
// Sleep timer fade (0..1). Listeners are told too, so the effects engine (8D / hall) follows; the volume slider keeps
// showing the user's own volume
export function setSleepFade(f: number) {
  const v = Math.max(0, Math.min(1, f));
  if (Math.abs(v - sleepFade) < 0.005) return;
  sleepFade = v;
  applyVolume();
  volListeners.forEach((l) => l(userVol));
}
export function getSleepFade() {
  return sleepFade;
}
export function setDuck(d: number) {
  duck = Math.max(0, Math.min(1, d));
  applyVolume();
}
// Diagnostics: the main player's real volume and what it is made of (log 27/11: a song played with the timeline
// moving but no sound while the effects source was stuck at 0 s)
export function volumeDebug(): string {
  const v = (n: number) => n.toFixed(2);
  return `main=${pl ? v(pl.volume) : '-'} (user ${v(userVol)} · fx ${v(fxMix)} · duck ${v(duck)} · fadeIn ${v(xIn)})`;
}

export function setFxMix(m: number) {
  fxMix = Math.max(0, Math.min(1, m));
  applyVolume();
}

// Tốc độ phát (Slowed / Sped up). Trình phát chính chạy cùng tốc độ để thời gian, màn hình khoá và chuyển bài khớp với
// bộ hiệu ứng (tiếng thật — đổi cả cao độ — phát ra từ bộ hiệu ứng, xem fxEngine)
let rate = 1;
export function setRate(r: number) {
  rate = r;
  if (pl) {
    try {
      pl.playbackRate = r;
    } catch {}
  }
}

// While an effect plays, the main player is silent and only keeps time (lock screen, progress bar, next song).
// fxEngine moves it to the position the effects source is really at, so the music you hear never has to jump.
export function seekMain(t: number) {
  pl?.seekTo(Math.max(0, t)).catch(() => {});
}

export function getPlayer(): AudioPlaylist {
  if (!pl) {
    // shouldPlayInBackground: tắt màn hình / chuyển sang app khác vẫn phát tiếp
    // interruptionMode 'doNotMix': app nhạc chính (dừng app khác đang phát), bắt buộc để hiện điều khiển ở màn hình khoá
    setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }).catch(() => {});
    pl = createAudioPlaylist({ updateInterval: 500, loop: 'none' });
    applyVolume();
    if (rate !== 1) {
      try {
        pl.playbackRate = rate;
      } catch {}
    }
    // Trình phát tự đổi bài (hết bài, hoặc bấm nút ở màn hình khoá): báo cho app
    pl.addListener('trackChanged', ({ currentIndex }) => {
      const key = keys[currentIndex];
      if (!key || key === currentKey) return; // do chính app vừa yêu cầu → app đã biết rồi
      currentKey = key;
      trackListener?.(key);
    });
  }
  return pl;
}

// App đăng ký để biết khi trình phát tự đổi bài
export function onTrackChange(cb: ((key: string) => void) | null) {
  trackListener = cb;
}

// App chọn phát một bài. Nếu bài đó đang nằm ngay sau / ngay trước trong danh sách thì chỉ việc chuyển (nhanh, không tải lại).
// Không thì làm lại danh sách: [bài trước (nếu có link sẵn)], bài này
// ---- restarting the JS (an update) while there is sound (09/12)
// A restart only replaces the JS: the native player it made keeps playing, and the new JS starts with its own
// player, paused. That left a song playing that nothing on screen controlled ("the mini player shows another song,
// paused, while music plays"): the Lab app restarted into a fresh update 360 ms after Play was pressed.
let lastStartAt = 0;
// true while a song is playing, loading, or was asked for in the last seconds: not the moment to restart the app
export function audioBusy(): boolean {
  try {
    return (!!pl && (pl.playing || (pl as unknown as { isBuffering?: boolean }).isBuffering === true)) || Date.now() - lastStartAt < 15000;
  } catch {
    return false;
  }
}
// just before the JS is restarted: stop and release every native player, so nothing is left playing on its own
export function releaseForReload() {
  endCrossfade();
  const p = pl;
  pl = null;
  if (!p) return;
  try {
    p.pause();
  } catch {}
  try {
    (p as unknown as { remove?: () => void }).remove?.();
  } catch {}
}

export function startTrack(key: string, uri: string, prev?: { key: string; uri: string } | null) {
  lastStartAt = Date.now();
  const p = getPlayer();
  const cur = p.currentIndex;
  currentKey = key;
  endCrossfade(); // người dùng tự chọn bài: bỏ crossfade đang chạy
  if (keys[cur] === key && p.trackCount > 0) {
    p.seekTo(0).catch(() => {});
  } else if (keys[cur + 1] === key && cur + 1 < p.trackCount) {
    p.next();
  } else if (cur > 0 && keys[cur - 1] === key) {
    p.previous();
  } else {
    p.clear();
    keys = [];
    uris = [];
    if (prev) {
      p.add({ uri: prev.uri });
      keys.push(prev.key);
      uris.push(prev.uri);
    }
    p.add({ uri });
    keys.push(key);
    uris.push(uri);
    if (prev) p.skipTo(1);
  }
  p.play();
}

// Songs queued after the current one (links already fetched), in order; [] or null = nothing after it.
// Up to two are queued so pressing Next twice on the lock screen works before the app has fetched the next link
// (4/12: with only one queued, Next on the lock screen went a → b and then stopped).
// Songs already queued in the right order are kept (re-adding them would throw away what they buffered).
export function setNext(next: { key: string; uri: string } | { key: string; uri: string }[] | null) {
  const p = getPlayer();
  const cur = p.currentIndex;
  if (p.trackCount === 0) return;
  const want = next == null ? [] : Array.isArray(next) ? next : [next];
  let same = 0;
  while (same < want.length && keys[cur + 1 + same] === want[same].key && cur + 1 + same < p.trackCount) same++;
  if (same === want.length && p.trackCount === cur + 1 + want.length) return; // đã đúng rồi
  // Bỏ các ô sau phần đã đúng (bỏ từ cuối lên: bỏ ô phía sau không làm gián đoạn bài đang phát)
  for (let i = p.trackCount - 1; i > cur + same; i--) p.remove(i);
  keys = keys.slice(0, cur + 1 + same);
  uris = uris.slice(0, cur + 1 + same);
  for (const n of want.slice(same)) {
    p.add({ uri: n.uri });
    keys.push(n.key);
    uris.push(n.uri);
  }
}

// Có bài kế tiếp xếp sẵn trong trình phát không (để biết hết bài là trình phát tự chuyển hay app phải lo)
export function hasNext() {
  const p = getPlayer();
  return p.currentIndex < p.trackCount - 1;
}

// Nhớ chế độ lặp ở JS: ĐỌC `player.loop` trên Android bị lỗi "Player is accessed on the wrong thread" (expo-audio gọi
// ExoPlayer.getRepeatMode từ luồng JS) — Sentry REACT-NATIVE-3, 300+ lần ở crossfadeTick mỗi 0,5 giây
let loopOne = false;
export function setLoopOne(one: boolean) {
  loopOne = one;
  getPlayer().loop = one ? 'single' : 'none';
}

// Hiện bài đang phát ở màn hình khoá / Dynamic Island / thanh thông báo (tên bài, ca sĩ, ảnh, phát/dừng, bài trước/sau, thanh tua).
// Trên Android đây cũng là thứ giữ cho nhạc chạy nền: không bật thì hệ điều hành dừng nhạc sau khoảng 3 phút.
// Lần đầu bật điều khiển, các bài sau chỉ đổi thông tin. Lỗi (vd. Expo Go không hỗ trợ) thì bỏ qua, nhạc vẫn phát
export function showNowPlaying(meta: AudioMetadata) {
  const p = getPlayer();
  try {
    if (!lockScreenOn) {
      p.setActiveForLockScreen(true, meta, { showNextTrack: true, showPreviousTrack: true });
      lockScreenOn = true;
    } else {
      p.updateLockScreenMetadata(meta);
    }
  } catch (e) {
    console.warn('[lockscreen]', e);
  }
}


// ---------------- Crossfade giữa bài (6 giây) ----------------
// Còn 6 giây là hết bài: mở thêm một trình phát phụ chạy nốt đuôi bài cũ (đúng chỗ đang nghe), rồi cho trình phát chính
// sang bài kế ngay (màn hình khoá, chạy nền, lịch sử... đi theo bài mới như bình thường). Trong 6 giây đó đuôi bài cũ
// nhỏ dần, bài mới to dần (kiểu "công suất đều": tổng âm lượng không bị hụt ở giữa).
// Trình phát phụ được mở sẵn từ lúc còn ~10 giây để kịp tải; tới giờ mà chưa tải xong thì thôi, chuyển bài bình thường.
// Không chạy khi: tắt trong Cài đặt, đang bật Chế độ âm thanh / đổi tốc độ (bộ hiệu ứng tự lo tiếng), lặp 1 bài, bài < 30 giây.
export const CROSSFADE_SEC = 6;
let xfadeOn = false;
let tail: AudioPlayer | null = null;
let xState: 'idle' | 'prep' | 'fading' = 'idle';
let xFor: string | null = null; // bài (key) đã crossfade / đang chuẩn bị — mỗi bài một lần
let xTimer: ReturnType<typeof setInterval> | null = null;

export function setCrossfadeEnabled(on: boolean) {
  xfadeOn = on;
  if (!on) endCrossfade();
}

function releaseTail() {
  const t = tail;
  tail = null;
  if (!t) return;
  try {
    t.pause();
  } catch {}
  try {
    t.remove();
  } catch {}
}

export function endCrossfade() {
  if (xTimer) clearInterval(xTimer);
  xTimer = null;
  releaseTail();
  xState = 'idle';
  if (xIn !== 1) {
    xIn = 1;
    applyVolume();
  }
}

// Gọi mỗi lần trình phát chính báo trạng thái (~0,5 giây). allowed = không bật bộ hiệu ứng / đổi tốc độ
// One step of the fade, from the clock: called by the 120 ms timer and also by every player status update, because
// with the screen off Android can stop JS timers. Then the new song stayed at volume 0 while it kept playing
// (Infinix report 30/11: the song plays on with the screen off but there is no sound)
let xT0 = 0;
let xMs = 0;
function stepFade() {
  const t = tail;
  if (xState !== 'fading' || !xMs) return;
  const k = Math.min(1, (Date.now() - xT0) / xMs);
  const b = userVol * duck;
  try {
    if (t) t.volume = b * Math.cos((k * Math.PI) / 2);
  } catch {}
  xIn = Math.sin((k * Math.PI) / 2);
  applyVolume();
  if (k >= 1) endCrossfade();
}
// Leaving the app (screen off, another app) in the middle of a fade: finish it now, new song at full volume
AppState.addEventListener('change', (s) => {
  if (s !== 'active' && xState !== 'idle') endCrossfade();
});

export function crossfadeTick(time: number, duration: number, playing: boolean, allowed: boolean, log?: (m: string) => void) {
  if (xState === 'fading') {
    if (!playing) endCrossfade(); // dừng nhạc giữa chừng: kết thúc luôn, không để đuôi bài cũ kêu một mình
    else stepFade();
    return;
  }
  const p = pl;
  // Not in the background: the fade needs steady updates that Android does not give with the screen off
  const bg = AppState.currentState !== 'active';
  if (!p || !xfadeOn || !allowed || !playing || bg || !(duration >= 30) || loopOne || rate !== 1) {
    if (xState === 'prep') endCrossfade();
    return;
  }
  const cur = p.currentIndex;
  const key = keys[cur];
  const remaining = duration - time;
  const nextReady = cur < p.trackCount - 1;
  if (xState === 'idle') {
    if (!nextReady || !key || xFor === key || !uris[cur]) return;
    if (remaining <= CROSSFADE_SEC + 4 && remaining > CROSSFADE_SEC + 0.6) {
      xFor = key;
      xState = 'prep';
      try {
        tail = createAudioPlayer({ uri: uris[cur] }, { updateInterval: 1000 });
        tail.volume = 0;
      } catch {
        endCrossfade();
      }
    }
    return;
  }
  // prep
  if (!nextReady || keys[cur] !== xFor || remaining > CROSSFADE_SEC + 4.5) {
    endCrossfade(); // tua ngược / đổi bài / bỏ bài kế: thôi
    return;
  }
  if (remaining > CROSSFADE_SEC) return;
  const t = tail;
  if (!t || !t.isLoaded) {
    log?.('crossfade: the end of the song was not loaded in time → normal song change');
    endCrossfade();
    return;
  }
  xState = 'fading';
  const from = time + 0.12;
  t.seekTo(from)
    .catch(() => {})
    .then(() => {
      if (xState !== 'fading' || tail !== t) return;
      const base = userVol * duck;
      t.volume = base;
      t.play();
      xIn = 0;
      applyVolume();
      p.next(); // trình phát chính sang bài kế (app được báo qua trackChanged như khi hết bài)
      log?.(`crossfade ${CROSSFADE_SEC}s from ${from.toFixed(1)}s`);
      xT0 = Date.now();
      xMs = Math.max(1000, (duration - from) * 1000);
      xTimer = setInterval(stepFade, 120);
    });
}
