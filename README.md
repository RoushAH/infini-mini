# infini-mini

Endless, procedurally generated mini golf. Mobile-first PWA, minimalist 3D (three.js).

## Rules
- Every hole is verified by a solver to be makeable in **≤ 3 shots** by a good player
  (the finishing shot must still drop with small aim/power errors).
- **Par** starts at fewest shots + 1, eased for humans: ace-able and two-shot
  holes are par 3; three-shot holes are par 4, or par 5 if there's water on the
  playing line (side-pocket water doesn't count).
- Water: +1 stroke, replay from where you hit. Strokes are capped at par + 3.
- Stats begin the first time you make par or better, then track forever.
  **Net Score** = total strokes − total par.

## Course pieces
| Piece  | Behaviour |
|--------|-----------|
| Wall   | Mirror reflection, keeps 95% of speed |
| Hedge  | Soaks up the hit (little bounce) |
| Bumper | Adds speed on contact |
| Sand   | Inside the walls, heavy friction |
| Water  | Penalty stroke |

## Develop
```sh
npm install
npm run dev        # http://localhost:5173 (also on your LAN for phone testing)
npm run build      # -> dist/
npm run preview    # serve the build (service worker active)
npm run bench 40   # generate 40 holes in Node: timing + par mix
npm run icons      # regenerate PWA icons
```
`?debug` in the URL exposes `window.__im` (used for automated play tests).

## Deploy
- **GitHub Pages**: push to `main`; `.github/workflows/deploy.yml` builds and publishes.
  In the repo settings set *Pages → Source* to **GitHub Actions**.
- **itch.io**: `npm run build`, zip the *contents* of `dist/` (so `index.html` is at the zip root),
  upload as an HTML game, and tick "This file will be played in the browser". Suggested viewport 390×844, with
  "mobile friendly" and fullscreen button enabled.

## Code map
- `src/physics.ts` deterministic fixed-step ball sim (shared by game and solver)
- `src/generator.ts` grid-walk hole layouts + hazards
- `src/solver.ts` shot search that proves ≤3 and sets par; runs in `src/worker.ts`
- `src/render.ts` three.js scene, camera, confetti · `src/minimap.ts` corner overview
- `src/audio.ts` synthesized sound effects · `src/stats.ts` stats + save/resume
- `src/main.ts` game flow, input, HUD
