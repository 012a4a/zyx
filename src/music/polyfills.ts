// Globals youtubei.js needs that React Native may not have.
// Must be imported BEFORE 'youtubei.js', which reads them as soon as it loads.

const g = globalThis as any;

// CustomEvent (the library requires it along with EventTarget)
if (typeof g.CustomEvent === 'undefined') {
  const Base = typeof g.Event !== 'undefined' ? g.Event : class {};
  g.CustomEvent = class CustomEvent extends Base {
    detail: unknown;
    constructor(type: string, params?: { detail?: unknown }) {
      super(type, params);
      this.detail = params?.detail ?? null;
    }
  };
}

// File is only used for uploads, so an empty class is enough for the library to load
if (typeof g.File === 'undefined') {
  g.File = class File {};
}

export {};
