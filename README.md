# Next Up ⏭

The shout-it-out party guessing game — like Heads Up, but nobody holds a phone to their forehead.

Everyone joins a room on their own phone with a 4-letter code. Each round the game randomly
picks a **Guesser** (phone face down!) and a **Scorekeeper**. Everyone else sees the secret
word on their own screen and shouts clues. The Scorekeeper taps ✓ / ✗ to score guesses and
advance to the next word. 60-second rounds, per-player scores, everyone gets a turn.

## Tech

- Plain HTML/CSS/JS PWA (no build step) in `public/`
- Firebase Firestore for real-time room sync; GitHub Pages serves the app (deploys on push to `main`)
- Firebase project: `next-up-party-8317`

| File | What it holds |
| --- | --- |
| `public/js/rules.js` | Game rules as pure functions (tested) |
| `public/js/session.js` | Live room connection, shared clock, reconnects |
| `public/js/store.js` | Firestore, or an offline stand-in for local testing |
| `public/js/main.js`, `game.js` | Screens |
| `public/js/art.js`, `fx.js`, `audio.js` | Mascots and icons, particles, synthesised sound |

## Develop

```
npm test
python -m http.server 5178
```

- `http://localhost:5178/public/index.html?local` plays against browser storage, not the live database.
- `http://localhost:5178/tests/harness.html` shows four local players side by side.

## Deploy

Push to `main`. Firebase Hosting is turned off; Firebase is only used for the room database.
If `firestore.rules` changes, publish it separately:

```
firebase deploy --only firestore:rules
```

**Important:** bump `APP_VERSION` in `public/version.js` (format `YYYY.MM.DD.NN`) on every
change, or installed PWAs will keep serving the old cached version.
