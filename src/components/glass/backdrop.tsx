import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackdropContext as Ctx, EMPTY_BACKDROP as EMPTY, type Backdrop } from './backdropContext';
import { PixelRatio, Platform } from 'react-native';
import { Skia, TileMode, type SkImage } from '@shopify/react-native-skia';
import { useTheme } from '../../theme/ThemeProvider';
import { useScreenSize } from '../ScreenSize';
import { starryShader } from '../../theme/effects/starry';
import { smokeShader } from '../../theme/effects/smoke';
import { auroraSkySvg, meteorSkySvg } from '../../theme/effects/scenes';
import { smokeUniformColors } from '../../theme/smokeTones';
import { useCoverTint } from '../../theme/coverTint';

// What the glass refracts (Tyson 05/12: refraction like the dock, without its white rim).
// A refracting glass has to redraw what is behind it, bent. React Native cannot hand a view what is drawn under it,
// but in Seas what is under almost every glass (cards, buttons, the dock over the page) is the app background: a colour,
// a Skia scene, a photo. So that background is drawn once more, off screen, into one screen-sized image, and every
// glass samples it at its own screen position (Lens.tsx).
// Not in the image: the moving effect layers (falling leaves, meteors, drifting stars) and video backgrounds (no frame
// access): glass over a video background falls back to plain blur. The image is rebuilt when the theme changes.


const flatten = (img: SkImage | null) => (img ? img.makeNonTextureImage() ?? img : null);
function surface(w: number, h: number) {
  return Skia.Surface.MakeOffscreen(w, h) ?? Skia.Surface.Make(w, h);
}

export function GlassBackdropProvider({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  const { width: W, height: H } = useScreenSize();
  const cover = useCoverTint();
  const { type, uri, color, dim } = theme.background;
  const media = type !== 'preset' && !!uri;
  const pop = theme.style !== 'glass'; // Pop, Dot, Material: flat styles, nothing to refract
  const material = theme.glass.material;
  const wanted = !pop && material !== 'neon' && theme.glass.lens !== false && Platform.OS !== 'web';

  // the user's photo background, decoded once per file. 06/12: glass over a photo background came out solid black — Skia
  // could not decode the picked photo (iPhone photos are HEIC), so the backdrop was the black theme colour only. Now the
  // photo is first turned into a screen-sized JPEG by expo-image-manipulator (decodes HEIC, and a 12 MP photo is not kept
  // in memory), and while there is no decoded photo the glass gets no backdrop at all (plain blur), never a black one
  const [photo, setPhoto] = useState<SkImage | null>(null);
  useEffect(() => {
    setPhoto(null);
    if (!wanted || type !== 'image' || !uri) return;
    let dead = false;
    (async () => {
      let src = uri;
      try {
        const { ImageManipulator, SaveFormat } = require('expo-image-manipulator') as typeof import('expo-image-manipulator');
        const ref = await ImageManipulator.manipulate(uri).resize({ width: Math.ceil(Math.max(W, H) * 2) }).renderAsync();
        src = (await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 })).uri;
      } catch (e) {
        console.warn('[glass] backdrop photo resize', e);
      }
      const d = await Skia.Data.fromURI(src);
      const img = Skia.Image.MakeImageFromEncoded(d);
      if (!img) console.warn('[glass] backdrop photo: could not decode', src);
      if (!dead) setPhoto(img);
    })().catch((e) => console.warn('[glass] backdrop photo', e));
    return () => {
      dead = true;
    };
  }, [wanted, type, uri]); // eslint-disable-line react-hooks/exhaustive-deps

  const smokeKey = theme.preset === 'smoke' ? `${theme.effects.smokeTone}|${theme.effects.smokeTone === 'cover' && cover ? cover.bg + cover.accent : ''}` : '';
  const key = [wanted, W, H, theme.preset, type, uri, color, dim, theme.colors.glassTint, theme.colors.accent, theme.colors.bg, smokeKey, !!photo].join('|');

  // the cover theme changes colour on every song: wait for it to settle before redrawing
  const [built, setBuilt] = useState<{ key: string; image: SkImage | null }>({ key: '', image: null });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    // no backdrop (plain blur) for video, and for a photo that is not decoded (yet): a backdrop without it is just black
    if (!wanted || W < 1 || H < 1 || (media && type === 'video') || (media && type === 'image' && !photo)) {
      setBuilt({ key, image: null });
      return;
    }
    timer.current = setTimeout(() => {
      try {
        setBuilt({ key, image: draw() });
      } catch (e) {
        console.warn('[glass] backdrop', e);
        setBuilt({ key, image: null });
      }
    }, theme.preset === 'cover' ? 350 : 0);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };

    function draw(): SkImage | null {
      const K = Math.min(2, PixelRatio.get());
      const surf = surface(Math.ceil(W * K), Math.ceil(H * K));
      if (!surf) return null;
      const c = surf.getCanvas();
      c.scale(K, K);
      const paint = Skia.Paint();
      paint.setColor(Skia.Color(color));
      c.drawRect(Skia.XYWHRect(0, 0, W, H), paint);
      const darkUi = theme.colors.glassTint === 'dark';
      if (media && type === 'image') {
        if (photo) {
          // contentFit "cover", like AppBackground
          const s = Math.max(W / photo.width(), H / photo.height());
          const dw = photo.width() * s;
          const dh = photo.height() * s;
          c.drawImageRect(photo, Skia.XYWHRect(0, 0, photo.width(), photo.height()), Skia.XYWHRect((W - dw) / 2, (H - dh) / 2, dw, dh), Skia.Paint());
        }
        const veil = Skia.Paint();
        veil.setColor(Skia.Color(darkUi ? `rgba(0,0,0,${dim})` : `rgba(255,255,255,${dim})`));
        c.drawRect(Skia.XYWHRect(0, 0, W, H), veil);
      } else if (theme.preset === 'cover') {
        const g = Skia.Paint();
        g.setShader(Skia.Shader.MakeLinearGradient({ x: 0, y: 0 }, { x: 0, y: H * 0.45 }, [Skia.Color(theme.colors.accent + '30'), Skia.Color(theme.colors.accent + '00')], null, TileMode.Clamp));
        c.drawRect(Skia.XYWHRect(0, 0, W, H * 0.45), g);
      } else if (theme.preset === 'meteor' || theme.preset === 'aurora') {
        const svg = Skia.SVG.MakeFromString((theme.preset === 'aurora' ? auroraSkySvg : meteorSkySvg)(W, H));
        if (svg) c.drawSvg(svg, W, H);
      } else if (theme.preset === 'starry') {
        const fx = starryShader();
        if (fx) {
          const p = Skia.Paint();
          p.setShader(fx.makeShader([W, H, 0, 0, 0, 1]));
          c.drawRect(Skia.XYWHRect(0, 0, W, H), p);
        }
      } else if (theme.preset === 'smoke') {
        // same as SmokeSky: the shader at 1/5 size, scaled up, darkened a little
        const fx = smokeShader();
        const cw = Math.ceil(W / 5);
        const ch = Math.ceil(H / 5);
        const small = surface(cw, ch);
        if (fx && small) {
          const u = smokeUniformColors(theme.effects.smokeTone ?? 'coffee', theme.effects.smokeTone === 'cover' && cover ? { bg: cover.bg, accent: cover.accent } : null);
          const p = Skia.Paint();
          p.setShader(fx.makeShader([cw, ch, 3, ...u]));
          small.getCanvas().drawRect(Skia.XYWHRect(0, 0, cw, ch), p);
          small.flush();
          const img = small.makeImageSnapshot();
          const lp = Skia.Paint();
          c.drawImageRect(img, Skia.XYWHRect(0, 0, cw, ch), Skia.XYWHRect(0, 0, W, H), lp);
        }
        const veil = Skia.Paint();
        veil.setColor(Skia.Color('rgba(0,0,0,0.16)'));
        c.drawRect(Skia.XYWHRect(0, 0, W, H), veil);
      }
      surf.flush();
      return flatten(surf.makeImageSnapshot());
    }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo<Backdrop>(() => {
    const image = built.key === key ? built.image : null;
    if (!image) return EMPTY;
    const scale = image.width() / Math.max(1, W);
    // frosted copies, made on first use per blur size and kept until the background changes
    const cache = new Map<number, SkImage | null>();
    const blurred = (sigma: number) => {
      const s = Math.round(sigma * 2) / 2;
      if (s <= 0) return image;
      if (cache.has(s)) return cache.get(s)!;
      let out: SkImage | null = image;
      try {
        const surf = surface(image.width(), image.height());
        if (surf) {
          const p = Skia.Paint();
          p.setImageFilter(Skia.ImageFilter.MakeBlur(s * scale, s * scale, TileMode.Clamp, null));
          surf.getCanvas().drawImage(image, 0, 0, p);
          surf.flush();
          out = flatten(surf.makeImageSnapshot());
        }
      } catch (e) {
        console.warn('[glass] blur', e);
      }
      cache.set(s, out);
      return out;
    };
    return { image, scale, blurred };
  }, [built, key, W]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
