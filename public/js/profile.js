// Per-device extras: stage themes, lifetime stats and badges.
const theme = (name, bg1, bg2, bg3, beam1, beam2, beam3) => ({
  name, vars: { '--bg1': bg1, '--bg2': bg2, '--bg3': bg3, '--beam1': beam1, '--beam2': beam2, '--beam3': beam3 },
});

export const THEMES = {
  midnight: theme('Showtime', '#0d0824', '#22124d', '#3b1d7a', '150,90,255', '255,70,150', '60,170,255'),
  crimson: theme('Crimson', '#1c040c', '#420b1f', '#6d1230', '255,60,90', '255,140,60', '255,60,180'),
  gold: theme('Gold Rush', '#170f02', '#3a2704', '#5e4106', '255,190,40', '255,120,30', '255,230,120'),
  ocean: theme('Deep Sea', '#021422', '#05304f', '#08507d', '30,200,255', '40,255,200', '80,110,255'),
  emerald: theme('Emerald', '#03160f', '#073526', '#0a5a40', '40,240,160', '180,255,80', '40,200,255'),
  sunset: theme('Sunset', '#1d0a14', '#481a33', '#7a2d3e', '255,130,60', '255,60,140', '255,200,80'),
  grape: theme('Neon', '#10031f', '#2a0850', '#4a0f86', '230,60,255', '60,240,255', '150,80,255'),
  blackout: theme('Blackout', '#050507', '#111118', '#1d1d29', '130,130,160', '90,90,130', '170,170,200'),
};

export function applyTheme(key) {
  const k = THEMES[key] ? key : 'midnight';
  for (const [name, value] of Object.entries(THEMES[k].vars)) document.documentElement.style.setProperty(name, value);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEMES[k].vars['--bg1']);
  return k;
}

export const BADGES = [
  { icon: 'trophy', name: 'First Win', test: (s) => (s.wins || 0) >= 1 },
  { icon: 'crown', name: 'Champ x5', test: (s) => (s.wins || 0) >= 5 },
  { icon: 'star', name: '10 games', test: (s) => (s.games || 0) >= 10 },
  { icon: 'teams', name: '25 games', test: (s) => (s.games || 0) >= 25 },
  { icon: 'target', name: '50 correct', test: (s) => (s.correct || 0) >= 50 },
  { icon: 'check', name: '100 correct', test: (s) => (s.correct || 0) >= 100 },
  { icon: 'flame', name: '5 streak', test: (s) => (s.bestStreak || 0) >= 5 },
  { icon: 'escalation', name: '10 streak', test: (s) => (s.bestStreak || 0) >= 10 },
  { icon: 'star', name: 'Golden', test: (s) => (s.golden || 0) >= 1 },
  { icon: 'crown', name: 'Gold x5', test: (s) => (s.golden || 0) >= 5 },
  { icon: 'bolt', name: 'Under 1.5s', test: (s) => s.fastestMs != null && s.fastestMs <= 1500 },
];

export function loadStats(pref) {
  try { return JSON.parse(pref.get('nextup_stats')) || {}; } catch { return {}; }
}
