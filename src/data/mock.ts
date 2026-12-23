export interface Item {
  id: string;
  title: string;
  subtitle: string;
  color: string;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  color: string;
  duration: number; // seconds
  thumb?: string;
  album?: string;
}

export const tracks: Track[] = [
  { id: 't1', title: 'Midnight Drive', artist: 'Neon Atlas', color: '#5B3CC4', duration: 214 },
  { id: 't2', title: 'Slow Tides', artist: 'Harbor Lights', color: '#2E7D6B', duration: 187 },
  { id: 't3', title: 'Paper Planes', artist: 'Kite & Co', color: '#C25B3C', duration: 243 },
  { id: 't4', title: 'Afterglow', artist: 'Violet Hour', color: '#B02A5B', duration: 201 },
];

export const profile = {
  name: 'Espiso',
  tag: 'sing',
  wallColor: '#0B4A7A',
  avatarColor: '#C25B3C',
};

export const followers = [
  { id: 'f1', initial: 'T', color: '#5B3CC4' },
  { id: 'f2', initial: 'M', color: '#2E7D6B' },
  { id: 'f3', initial: 'K', color: '#B02A5B' },
  { id: 'f4', initial: 'L', color: '#7A8A2E' },
];

export const genres = [
  { id: 'g1', title: 'Pop', color: '#8D67AB' },
  { id: 'g2', title: 'Hip-Hop', color: '#BA5D07' },
  { id: 'g3', title: 'Rock', color: '#E91429' },
  { id: 'g4', title: 'Chill', color: '#477D95' },
  { id: 'g5', title: 'Lo-fi', color: '#1E3264' },
  { id: 'g6', title: 'Dance', color: '#D84000' },
  { id: 'g7', title: 'Indie', color: '#608108' },
  { id: 'g8', title: 'Jazz', color: '#7D4B32' },
  { id: 'g9', title: 'V-Pop', color: '#AF2896' },
  { id: 'g10', title: 'Focus', color: '#503750' },
];