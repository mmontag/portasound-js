export const DEFAULT_DEMO_SONG_ID = 'central-park-west';
export const DROPPED_DEMO_SONG_ID = '__dropped_midi__';

export const DEMO_SONGS = [
  {
    id: 'central-park-west',
    name: 'Coltrane – Central Park West',
    category: 'Multitimbral',
    mode: 'multitimbral',
    url: '/midi/central-park-west.mid',
  },
  {
    id: 'misty',
    name: 'Erroll Garner – Misty',
    category: 'Multitimbral',
    mode: 'multitimbral',
    url: '/midi/misty.mid',
  },
  {
    id: 'opus-de-funk',
    name: 'Horace Silver – Opus de Funk',
    category: 'Multitimbral',
    mode: 'multitimbral',
    url: '/midi/opus-de-funk.mid',
  },
  {
    id: 'vivaldi-rv545',
    name: 'Vivaldi – Oboe & Bassoon Concerto',
    category: 'Multitimbral',
    mode: 'multitimbral',
    url: '/midi/vivaldi-rv545.mid',
  },
  {
    id: 'polkadot',
    name: 'Polka Dots and Moonbeams',
    category: 'Solo (Live Patch)',
    mode: 'solo',
    url: '/midi/polkadot.mid',
  },
  {
    id: 'debussy-arabesque-1',
    name: 'Debussy – Arabesque No. 1',
    category: 'Solo (Live Patch)',
    mode: 'solo',
    url: '/midi/debussy-arabesque-1.mid',
  },
];

export const DEMO_SONGS_BY_ID = Object.fromEntries(DEMO_SONGS.map((s) => [s.id, s]));

export function getDemoSong(songId) {
  return DEMO_SONGS_BY_ID[songId] || DEMO_SONGS[0];
}

export function formatDroppedMidiName(filename) {
  const cleaned = (filename || 'Custom MIDI').replace(/\.(mid|midi)$/i, '').trim();
  return cleaned || 'Custom MIDI';
}
