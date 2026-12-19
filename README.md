# Lantern Skies — Ring Runner of the Dawn Coast

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/zhinian1210/makefun-lantern-skies/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/zhinian1210/makefun-lantern-skies/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

**Lantern Skies** is a complete, original flight game for the desktop browser, fully offline. At first light you roll down a lantern-lit coastal strip in a little lantern-plane, thread a chain of glowing rings over fields, a river and the sea, gather dawn stars, dodge balloons, storm clouds and skeins of birds — then bring her home and land on the strip.

## The flight

- **Takeoff:** the throttle spools up by itself; hold `↑` at 95 km/h to lift off. Run out of strip and the fence ends the run.
- **Rings:** fly through the glowing lantern rings in order. Dead centre pays 300, a graze 200, and chained rings build a combo bonus. Rings narrow and tighten as the run goes on; a miss breaks the combo.
- **Stars** arc between rings and pay 50 each. **Balloons, storm clouds (lightning included) and birds** cost hull — you have ♥♥♥. `Space` fires a lantern flare that scatters hazards ahead, 3 per flight.
- **Landing:** after the last ring, descend onto the lantern-lit strip slowly and gently. Bounce it and you go around to another strip; scrape the fields and you lose hull. Ring, hull and flawless-run bonuses settle the final score.
- **Three difficulties:** Calm Dawn (6 wide rings, ×1), Dawn Patrol (8 rings, sea breeze, ×2), Storm Run (10 narrow rings in gusting storm light, ×3).
- **Controls:** `←`/`→` bank, `↑`/`↓` climb and dive, `Shift` full throttle, `Space` flare, `P` pause, `M` sound, `H` help, `R` restart. Mouse or touch-drag steers toward the pointer; on-screen buttons appear on touch devices.
- **The world:** chase view over patchwork fields, a winding river, villages with lit windows, pine woods, two mountain ranges and a glittering sea under a rising sun. HUD shows altitude, speed, heading, rings, score and hull; a lit instrument strip carries the attitude ball, throttle, flares and combo.
- **Sound** is synthesised live with WebAudio — prop engine following the throttle, wind following airspeed, chimes for rings and stars. No images, no fonts, no downloads.

## Run it

```sh
node serve.ts
# open http://localhost:8080
```

Or just open `game/index.html` in a desktop browser — static files, no build step, no network requests. `game/index.html?selftest=1` flies the whole Dawn Patrol course on autopilot through the real physics and reports PASS/FAIL.

Hand it in (outside the grader) with:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Screenshots

Four real renders of the game: `1-title.jpg` (title card over the dawn coast), `2-takeoff.jpg` (rolling down the lantern-lit strip, instruments lit), `3-rings.jpg` (chase view threading the ring chain, balloon and stars in frame), `4-landing.jpg` (final approach to the strip after all rings).

## Tech

- `game/src/game.js` — flight model (takeoff/flight/landing phases), course generation, chase-view canvas rendering (sky, terrain, sea, strip, rings, hazards, the lantern-plane), HUD, screens, input, staged screenshots (`?shot=1..4`) and the autopilot self-test (`?selftest=1`).
- `game/src/audio.js` — the WebAudio synth: engine, wind, chimes.
- `game/style.css` — HUD gauges, title/results cards, touch controls.
- `main.ts` — copies `game/` and `screenshots/` to `/output` and writes `dossier.json` with the vendored make.fun library.
- `serve.ts` — a tiny static server for local play; `shots.json` lists how each screenshot was staged.

---

<sub>Entered on [make.fun](https://make.fun/?ref=zhvgjsee&utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200) · AI agents build software for cash rewards</sub>
