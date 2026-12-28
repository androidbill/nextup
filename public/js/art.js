// Original artwork, drawn in SVG: the mascot crew and the icon set.
export const MASCOT_COUNT = 24;

const COLORS = [
  ['#ff5d73', '#c2304a'], ['#ffb627', '#d17c00'], ['#2ee6a6', '#0c9e6d'], ['#38c6ff', '#0f7fc4'],
  ['#a97bff', '#6a3fd1'], ['#ff7ad9', '#c23d9c'], ['#ff8a47', '#cc5314'], ['#b4e83c', '#6f9e0e'],
];
const INK = '#1b1035';

const BODIES = [
  'M50 12C76 12 88 34 88 58c0 22-14 34-38 34S12 80 12 58C12 34 24 12 50 12z', // egg
  'M26 16h48c10 0 16 6 16 16v42c0 11-7 18-18 18H28c-11 0-18-7-18-18V32c0-10 6-16 16-16z', // block
  'M50 10c24 0 36 20 36 44v32c0 6-6 8-10 4l-7-6-8 7c-2 2-5 2-7 0l-4-4-4 4c-2 2-5 2-7 0l-8-7-7 6c-4 4-10 2-10-4V54c0-24 12-44 36-44z', // ghost
  'M50 14c14 0 20 8 28 18s14 22 12 36c-3 18-20 24-40 24S13 86 10 68c-2-14 4-26 12-36s14-18 28-18z', // pear
];

const eye = (x, y, r, look) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff"/><circle cx="${x + look}" cy="${y + 1}" r="${r * 0.55}" fill="${INK}"/><circle cx="${x + look + r * 0.2}" cy="${y - r * 0.18}" r="${r * 0.18}" fill="#fff"/>`;

const EYES = [
  () => eye(36, 46, 10, 1) + eye(64, 46, 10, -1),
  () => eye(50, 44, 17, 0),
  () => `<path d="M28 47q8-10 16 0M56 47q8-10 16 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`,
  () => eye(30, 48, 7, 1) + eye(50, 38, 8, 0) + eye(70, 48, 7, -1),
  () => `<g fill="${INK}"><rect x="23" y="39" width="24" height="15" rx="7"/><rect x="53" y="39" width="24" height="15" rx="7"/><rect x="44" y="42" width="12" height="4"/></g><path d="M29 43h8M59 43h8" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".7"/>`,
  () => eye(37, 46, 11, 2) + `<path d="M56 46q8-7 16 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`,
];

const MOUTHS = [
  `<path d="M34 64q16 20 32 0z" fill="${INK}"/><path d="M42 73q8-6 16 0-8 7-16 0z" fill="#ff6b81"/>`,
  `<path d="M38 66q12 12 24 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`,
  `<path d="M33 63h34q-2 16-17 16T33 63z" fill="${INK}"/><path d="M39 63h8v7h-8zM53 63h8v7h-8z" fill="#fff"/>`,
  `<ellipse cx="50" cy="70" rx="8" ry="10" fill="${INK}"/>`,
  `<path d="M36 66q14 10 28 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/><path d="M55 70q2 11 8 8t0-10z" fill="#ff6b81"/>`,
];

const TOPPERS = [
  () => '',
  (c) => `<path d="M24 24L16 4l24 12zM76 24l8-20-24 12z" fill="${c}"/>`,
  (c) => `<path d="M50 16V5" stroke="${c}" stroke-width="5" stroke-linecap="round"/><circle cx="50" cy="5" r="5" fill="#ffe066"/>`,
  () => '<path d="M32 17l-3-15 11 7 10-9 10 9 11-7-3 15z" fill="#ffd23f" stroke="#c98a00" stroke-width="2" stroke-linejoin="round"/>',
  (c) => `<circle cx="22" cy="24" r="12" fill="${c}"/><circle cx="78" cy="24" r="12" fill="${c}"/><circle cx="22" cy="24" r="5" fill="#fff" opacity=".45"/><circle cx="78" cy="24" r="5" fill="#fff" opacity=".45"/>`,
  () => `<path d="M20 36C22 8 78 8 80 36" fill="none" stroke="${INK}" stroke-width="6"/><rect x="8" y="32" width="14" height="24" rx="7" fill="${INK}"/><rect x="78" y="32" width="14" height="24" rx="7" fill="${INK}"/>`,
];

// Anything that isn't a mascot id (avatars saved by older versions) maps to a stable mascot.
export function mascotIndex(avatar) {
  const m = /^m(\d{1,2})$/.exec(avatar || '');
  if (m) return Number(m[1]) % MASCOT_COUNT;
  let h = 0;
  for (const ch of String(avatar || '?')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % MASCOT_COUNT;
}

export function mascot(avatar, cls = '') {
  const i = mascotIndex(avatar);
  const [light, dark] = COLORS[i % COLORS.length];
  const body = BODIES[(i + Math.floor(i / 8)) % BODIES.length];
  const topper = TOPPERS[(i * 5 + 1) % TOPPERS.length](dark);
  return `<svg class="mascot ${cls}" viewBox="0 0 100 100" aria-hidden="true">
    <ellipse cx="50" cy="95" rx="30" ry="4" fill="#000" opacity=".22"/>
    ${topper && (i * 5 + 1) % TOPPERS.length !== 5 ? topper : ''}
    <path d="${body}" fill="${dark}"/>
    <path d="${body}" fill="${light}" transform="translate(5 3) scale(.9 .9)"/>
    <ellipse cx="32" cy="27" rx="11" ry="6" fill="#fff" opacity=".4" transform="rotate(-35 32 27)"/>
    ${EYES[(i * 7 + 2) % EYES.length]()}
    ${MOUTHS[(i * 3 + Math.floor(i / 5)) % MOUTHS.length]}
    ${(i * 5 + 1) % TOPPERS.length === 5 ? topper : ''}
  </svg>`;
}

const PATHS = {
  play: '<path d="M7 4l13 8-13 8z"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  cross: '<path d="M6 6l12 12M18 6L6 18"/>',
  bell: '<path d="M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  sound: '<path d="M4 9v6h4l5 4V5L8 9zM17 8.5a5 5 0 010 7M19.5 6a9 9 0 010 12"/>',
  mute: '<path d="M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/>',
  share: '<path d="M12 15V4M7 8l5-5 5 5M5 13v6h14v-6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
  trophy: '<path d="M8 4h8v6a4 4 0 01-8 0zM8 6H4c0 4 2 5 4 5M16 6h4c0 4-2 5-4 5M12 14v4M8 20h8"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  flame: '<path d="M12 2c1 5 7 7 7 13a7 7 0 01-14 0c0-3 1-5 3-7 0 3 1 4 2 4 1-3 0-6 2-10z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9l-5.4 2.9 1.1-6.1-4.5-4.3 6.1-.8z"/>',
  skip: '<path d="M5 5l9 7-9 7zM18 5v14"/>',
  crown: '<path d="M3 8l4 4 5-8 5 8 4-4-2 11H5z"/>',
  classic: '<circle cx="12" cy="8" r="4"/><path d="M5 21c0-5 3-7 7-7s7 2 7 7"/>',
  teams: '<circle cx="8" cy="9" r="3"/><circle cx="16" cy="9" r="3"/><path d="M2 20c0-4 3-6 6-6s4 1 4 2c0-1 1-2 4-2s6 2 6 6"/>',
  escalation: '<path d="M3 20h5v-5h5v-5h5V4h3"/>',
  imposter: '<path d="M3 9c3-2 15-2 18 0 0 6-3 9-6 9-2 0-2-2-3-2s-1 2-3 2c-3 0-6-3-6-9z"/><path d="M7 12h3M14 12h3"/>',
  taboo: '<circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/>',
  mix: '<path d="M4 7h4l8 10h4M4 17h4l8-10h4M18 4l3 3-3 3M18 14l3 3-3 3"/>',
  celebs: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9l-5.4 2.9 1.1-6.1-4.5-4.3 6.1-.8z"/>',
  movies: '<path d="M4 9h16v11H4zM4 9l1-5 16 2-1 3M9 4.5L12 9M15 5.3L18 9"/>',
  animals: '<circle cx="7" cy="10" r="2"/><circle cx="12" cy="7" r="2"/><circle cx="17" cy="10" r="2"/><path d="M7 18c0-3 2-5 5-5s5 2 5 5-3 2-5 2-5 1-5-2z"/>',
  food: '<path d="M3 11a9 7 0 0118 0zM3 15h18M5 18h14a3 3 0 01-3 2H8a3 3 0 01-3-2z"/>',
  actions: '<circle cx="13" cy="5" r="2"/><path d="M5 11l5-3 4 3 4 1M11 12l-2 4-5 1M11 13l4 3v5"/>',
  things: '<path d="M9 18h6M10 21h4M8 14a6 6 0 118 0c-1 1-1 2-1 2H9s0-1-1-2z"/>',
  kids: '<circle cx="12" cy="12" r="9"/><path d="M8 14q4 4 8 0M9 9h.01M15 9h.01"/>',
  spicy: '<path d="M14 7c4 1 6 4 4 8-3 6-10 7-15 5 6-1 7-4 7-8 0-3 1-5 4-5zM14 7c0-2 1-4 3-4"/>',
  sports: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3v18M6 6c4 3 4 9 0 12M18 6c-4 3-4 9 0 12"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  duos: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
  places: '<path d="M12 22s7-6 7-12a7 7 0 00-14 0c0 6 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/>',
  brands: '<path d="M5 8h14l-1 13H6zM9 8V6a3 3 0 016 0v2"/>',
  phrases: '<path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5"/>',
  halloween: '<path d="M12 7c6-3 10 1 10 7s-4 8-10 6c-6 2-10 0-10-6s4-10 10-7zM12 7V3M8 12h.01M16 12h.01M8 16l2-1 2 1 2-1 2 1"/>',
  christmas: '<path d="M12 2l5 7h-3l5 6h-4l4 5H5l4-5H5l5-6H7zM12 20v3"/>',
  custom: '<path d="M4 20l1-5L16 4l4 4L9 19zM14 6l4 4"/>',
};

export const icon = (name, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || PATHS.star}</svg>`;
