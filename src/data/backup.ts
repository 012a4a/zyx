// What the backup file (src/data/fileBackup.ts) carries besides the library: ThemeProvider registers how to read
// and set the theme, data/collection.ts how to read and put back My Collection.
export const themeBridge: { get?: () => unknown; set?: (raw: any) => void } = {};
export const collectionBridge: { get?: () => unknown; set?: (raw: any) => void } = {};
