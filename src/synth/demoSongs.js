export const DEFAULT_DEMO_SONG_ID = 'pss270-demo';
export const DROPPED_DEMO_SONG_ID = '__dropped_midi__';

export const DEMO_SONGS = [
  {
    id: 'portasound-bossa',
    name: 'PortaSound Bossa',
    category: 'Keyboard Demos',
    mode: 'multitimbral',
    leadChannel: 0,
    url: '/midi/portasound-bossa.mid',
  },
  {
    id: 'tokyo-fm-breeze',
    name: 'Tokyo FM Breeze',
    category: 'Keyboard Demos',
    mode: 'multitimbral',
    leadChannel: 0,
    url: '/midi/tokyo-fm-breeze.mid',
  },
  {
    id: 'fm-fusion-showcase',
    name: 'FM Fusion Showcase',
    category: 'Keyboard Demos',
    mode: 'multitimbral',
    leadChannel: 0,
    url: '/midi/fm-fusion-showcase.mid',
  },
  {
    id: 'showroom-ragtime',
    name: 'Showroom Ragtime',
    category: 'Keyboard Demos',
    mode: 'multitimbral',
    leadChannel: 0,
    url: '/midi/showroom-ragtime.mid',
  },
  {
    id: 'pss270-demo',
    name: 'Yamaha PSS-170/270 Demo',
    category: 'Keyboard Demos',
    mode: 'multitimbral',
    leadChannel: 0,
    url: '/midi/pss270-demo.mid',
  },
  {
    id: 'pss480-demo-1',
    name: 'Yamaha PSS-480/580 Demo',
    category: 'Keyboard Demos',
    mode: 'multitimbral',
    leadChannel: 0,
    url: '/midi/pss480-demo-1.mid',
  },
  {
    id: 'pss480-demo-2',
    name: 'Yamaha PSS-480 Jazz Demo',
    category: 'Keyboard Demos',
    mode: 'multitimbral',
    leadChannel: 0,
    url: '/midi/pss480-demo-2.mid',
  },
  {
    id: 'central-park-west',
    name: 'Coltrane – Central Park West',
    category: 'Multitimbral',
    mode: 'multitimbral',
    leadChannel: 2,
    url: '/midi/central-park-west.mid',
  },
  {
    id: 'misty',
    name: 'Erroll Garner – Misty',
    category: 'Multitimbral',
    mode: 'multitimbral',
    leadChannel: 3,
    url: '/midi/misty.mid',
  },
  {
    id: 'opus-de-funk',
    name: 'Horace Silver – Opus de Funk',
    category: 'Multitimbral',
    mode: 'multitimbral',
    leadChannel: 0,
    url: '/midi/opus-de-funk.mid',
  },
  {
    id: 'vivaldi-rv545',
    name: 'Vivaldi – Oboe & Bassoon Concerto',
    category: 'Multitimbral',
    mode: 'multitimbral',
    leadChannel: 0,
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
  return DEMO_SONGS_BY_ID[songId] || DEMO_SONGS_BY_ID[DEFAULT_DEMO_SONG_ID] || DEMO_SONGS[0];
}

export function formatDroppedMidiName(filename) {
  const cleaned = (filename || 'Custom MIDI').replace(/\.(mid|midi)$/i, '').trim();
  return cleaned || 'Custom MIDI';
}
