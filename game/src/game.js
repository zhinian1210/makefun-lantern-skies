// Lantern Skies — Ring Runner of the Dawn Coast.
// A complete original flight game: dawn takeoff from a coastal strip,
// chase view over fields, river and sea, a chain of glowing lantern
// rings to thread, balloons and storm clouds to dodge, stars to gather,
// then a landing back on the strip. Keyboard, mouse and touch all fly
// the same little lantern-plane. Everything is drawn on one canvas;
// the only files are this, audio.js, style.css and index.html.

import { SkyAudio } from './audio.js';

const W = 1280, H = 800, CX = W / 2;
const canvas = document.getElementById('sky');
const ctx = canvas.getContext('2d');
const panel = document.getElementById('panel');
const banner = document.getElementById('banner');
const hud = document.getElementById('hud');
const touchBar = document.getElementById('touch');
const audio = new SkyAudio();

// ---------- small helpers ----------
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
// Deterministic RNG so screenshots and the self-test are reproducible.
function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- difficulties ----------
const LEVELS = {
  calm:  { name: 'Calm Dawn',   rings: 6,  ringR: 26, spacing: 620, obstacles: 4,  wind: 0,   mult: 1, blurb: 'Wide rings, still air. Learn the coast.' },
  dawn:  { name: 'Dawn Patrol', rings: 8,  ringR: 21, spacing: 560, obstacles: 8,  wind: 3,   mult: 2, blurb: 'Tighter rings, a sea breeze, more balloons.' },
  storm: { name: 'Storm Run',   rings: 10, ringR: 16, spacing: 500, obstacles: 13, wind: 7,   mult: 3, blurb: 'Narrow rings in gusting storm light. For aces.' },
};

// ---------- game state ----------
const G = {
  phase: 'title',        // title | takeoff | flight | landing | done | crashed | paused | help
  levelKey: 'dawn',
  pausedFrom: null,
  time: 0,
  score: 0, combo: 0, bestCombo: 0, ringsHit: 0, ringsMissed: 0, stars: 0,
  hull: 3, flares: 3, shake: 0, flash: 0,
  bannerText: '', bannerUntil: 0,
  result: null, events: [], airborne: false,
};
// The plane: x = metres right of the course line, y = altitude metres,
// z = metres along the course, vx/vy lateral & vertical speed (m/s),
// speed = airspeed km/h, bank/pitch are visual attitudes in radians.
const P = { x: 0, y: 0, z: -160, vx: 0, vy: 0, speed: 0, throttle: 0, bank: 0, pitch: 0, heading: 90 };
let course = null;       // { rings[], stars[], hazards[], stripZ, endZ }
const keys = new Set();
const pointer = { down: false, x: 0, y: 0 };

function buildCourse(levelKey, seed = 20261219) {
  const L = LEVELS[levelKey];
  const rnd = mulberry(seed + L.rings * 131);
  const rings = [], stars = [], hazards = [];
  let z = 900, x = 0, y = 120;
  for (let i = 0; i < L.rings; i++) {
    // Each ring steps sideways/up-down from the last, but always reachable:
    // the step shrinks as the run goes on while the ring itself narrows.
    const reach = 1 - i / (L.rings * 1.6);
    x = clamp(x + (rnd() * 2 - 1) * 95 * reach, -150, 150);
    y = clamp(y + (rnd() * 2 - 1) * 70 * reach, 55, 240);
    const r = Math.max(11, L.ringR - i * 0.9);
    rings.push({ x, y, z, r, state: 'wait' });        // wait | hit | missed
    // A short arc of stars leads the eye toward the next ring.
    for (let s = 1; s <= 3; s++) {
      stars.push({ x: x + (rnd() * 2 - 1) * 26, y: y + (rnd() * 2 - 1) * 20, z: z - s * 95, taken: false });
    }
    z += L.spacing - i * 14;
  }
  const kinds = ['balloon', 'cloud', 'birds'];
  for (let i = 0; i < L.obstacles; i++) {
    const hz = 1100 + rnd() * (z - 1500);
    // Keep hazards off the exact ring line so a clean line always exists.
    let hx = (rnd() * 2 - 1) * 170;
    const near = rings.find(r => Math.abs(r.z - hz) < 160);
    if (near && Math.abs(hx - near.x) < 55) hx = near.x + (hx < near.x ? -85 : 85);
    hazards.push({ kind: kinds[i % 3], x: hx, y: 60 + rnd() * 170, z: hz, r: 17 + rnd() * 9, dead: false, phase: rnd() * 6.28 });
  }
  return { rings, stars, hazards, stripZ: z + 500, endZ: z + 1400 };
}

function resetRun(levelKey) {
  G.levelKey = levelKey;
  G.phase = 'takeoff';
  G.time = 0; G.score = 0; G.combo = 0; G.bestCombo = 0;
  G.ringsHit = 0; G.ringsMissed = 0; G.stars = 0;
  G.hull = 3; G.flares = 3; G.shake = 0; G.flash = 0; G.result = null; G.events = []; G.airborne = false;
  Object.assign(P, { x: 0, y: 0, z: -160, vx: 0, vy: 0, speed: 0, throttle: 0, bank: 0, pitch: 0, heading: 90 });
  course = buildCourse(levelKey);
  hud.hidden = false;
  touchBar.hidden = !('ontouchstart' in window);
  panel.innerHTML = '';
  say('Throttle up — hold ↑ to lift off at 95 km/h', 3.2);
}

function say(text, seconds = 2) {
  G.bannerText = text;
  G.bannerUntil = G.time + seconds;
  banner.textContent = text;
  banner.hidden = false;
}

// ---------- flight model ----------
function inputAxes() {
  let bank = 0, climb = 0;
  if (keys.has('ArrowLeft') || keys.has('a')) bank -= 1;
  if (keys.has('ArrowRight') || keys.has('d')) bank += 1;
  if (keys.has('ArrowUp') || keys.has('w')) climb += 1;
  if (keys.has('ArrowDown') || keys.has('s')) climb -= 1;
  if (pointer.down) {  // mouse / touch-drag steers toward the pointer
    bank += clamp((pointer.x - CX) / 260, -1, 1);
    climb += clamp((H * 0.52 - pointer.y) / 220, -1, 1);
  }
  return { bank: clamp(bank, -1, 1), climb: clamp(climb, -1, 1) };
}

function step(dt) {
  if (!['takeoff', 'flight', 'landing'].includes(G.phase)) return;
  G.time += dt;
  const L = LEVELS[G.levelKey];
  const { bank, climb } = inputAxes();
  const boosting = keys.has('Shift') || keys.has('boost');

  // Throttle spools up on its own during the roll, then the player trims
  // it: Shift for full power, otherwise it settles at cruise.
  const targetThrottle = G.phase === 'takeoff' ? 1 : (boosting ? 1 : 0.62);
  P.throttle += clamp(targetThrottle - P.throttle, -dt * 0.5, dt * 0.45);
  const targetSpeed = 40 + P.throttle * 190 - Math.max(0, P.vy) * 2.2;
  P.speed += clamp(targetSpeed - P.speed, -dt * 26, dt * 30);
  P.z += (P.speed / 3.6) * dt;

  P.bank = lerp(P.bank, bank * 0.85, Math.min(1, dt * 5));
  P.pitch = lerp(P.pitch, climb * 0.42 - (P.speed < 80 ? 0.06 : 0), Math.min(1, dt * 4));
  P.heading = 90 + P.bank * 38;

  if (G.phase === 'takeoff') {
    P.x = lerp(P.x, bank * 6, Math.min(1, dt * 2));   // stay near centreline
    if (P.speed >= 95 && climb > 0.15) {
      G.phase = 'flight';
      P.vy = 7;
      audio.liftoff();
      say('Airborne! Thread the lantern rings', 2.6);
    } else if (P.z > 420) {  // ran out of strip: the fence ends the run
      return crash('You ran out of runway. Rotate at 95 km/h with ↑.');
    }
    audio.flight(P.throttle, P.speed, false);
    return;
  }

  // Airborne: bank turns into lateral speed, climb into vertical speed,
  // with the level's sea breeze pushing sideways in gusts.
  const gust = L.wind * Math.sin(G.time * 0.55) + L.wind * 0.6 * Math.sin(G.time * 1.7 + 2);
  P.vx = lerp(P.vx, bank * 46 + gust, Math.min(1, dt * 2.6));
  P.vy = lerp(P.vy, climb * 26 - (P.speed < 85 ? 9 : 0), Math.min(1, dt * 2.8));
  P.x = clamp(P.x + P.vx * dt, -260, 260);
  P.y += P.vy * dt;
  audio.flight(P.throttle, P.speed, true);

  if (P.y > 340) { P.y = 340; P.vy = Math.min(P.vy, 0); }
  if (P.y > 15) G.airborne = true;   // ground contact only counts once truly flying

  // Rings: judged as the plane crosses each ring's plane.
  for (const ring of course.rings) {
    if (ring.state !== 'wait' || P.z < ring.z) continue;
    const d = Math.hypot(P.x - ring.x, P.y - ring.y);
    if (d <= ring.r) {
      ring.state = 'hit';
      G.ringsHit++; G.combo++; G.bestCombo = Math.max(G.bestCombo, G.combo);
      const centre = d <= ring.r * 0.4;
      const pts = (centre ? 300 : 200) * L.mult + (G.combo - 1) * 50 * L.mult;
      G.score += pts;
      G.flash = 0.35;
      audio.ring(G.combo);
      say(centre ? `Dead centre! +${pts}` : `Ring threaded +${pts}`, 1.5);
    } else {
      ring.state = 'missed';
      G.ringsMissed++; G.combo = 0;
      audio.miss();
      say('Ring missed — combo lost', 1.4);
    }
    if (G.ringsHit + G.ringsMissed === course.rings.length) {
      G.phase = 'landing';
      say('All rings done — land on the strip ahead', 3);
    }
  }

  // Stars: gather by flying close.
  for (const s of course.stars) {
    if (s.taken || Math.abs(s.z - P.z) > 26) continue;
    if (Math.hypot(P.x - s.x, P.y - s.y) < 20) {
      s.taken = true; G.stars++;
      G.score += 50 * L.mult;
      audio.star();
    }
  }

  // Hazards: a bump costs hull and breaks the combo.
  for (const hz of course.hazards) {
    if (hz.dead || Math.abs(hz.z - P.z) > 22) continue;
    if (Math.hypot(P.x - hz.x, P.y - hz.y) < hz.r + 6) {
      hz.dead = true;
      G.hull--; G.combo = 0; G.shake = 0.7;
      G.events.push(`${hz.kind} hit z=${Math.round(P.z)} y=${Math.round(P.y)} hull=${G.hull}`);
      P.vy = Math.max(P.vy, 6); P.speed = Math.max(90, P.speed - 35);
      audio.bump();
      if (G.hull <= 0) return crash('The lantern-plane came apart over the coast.');
      say(hz.kind === 'birds' ? 'Bird strike! Hull ' + G.hull + '/3'
        : hz.kind === 'cloud' ? 'Storm cloud! Hull ' + G.hull + '/3'
        : 'Balloon bump! Hull ' + G.hull + '/3', 1.8);
    }
  }

  // Ground contact: on the landing strip gently = touchdown; anywhere
  // else, or too hard, costs hull (and the run if hull runs out).
  if (P.y <= 2 && G.airborne) {
    G.events.push(`ground z=${Math.round(P.z)} x=${Math.round(P.x)} vy=${P.vy.toFixed(1)} spd=${Math.round(P.speed)} phase=${G.phase}`);
    const onStrip = G.phase === 'landing' && P.z > course.stripZ - 60 && P.z < course.endZ && Math.abs(P.x) < 40;
    const gentle = P.vy > -14 && P.speed < 190;
    if (onStrip && gentle) return finish(true);
    if (onStrip && !gentle) {
      G.hull--; G.shake = 0.8; audio.bump();
      if (G.hull <= 0) return crash('A hard arrival on the strip. Come in slower, sink gently.');
      P.y = 26; P.vy = 9; P.speed = Math.max(105, P.speed - 20);
      say('Bounced! Go around and land gentler', 2);
      course.stripZ = P.z + 900; course.endZ = course.stripZ + 900;
    } else {
      G.hull--; G.shake = 0.8; audio.bump();
      if (G.hull <= 0) return crash('Down in the fields short of the strip.');
      P.y = 30; P.vy = 10; P.speed = Math.max(110, P.speed - 15);
      say('Scraped the ground! Hull ' + G.hull + '/3', 1.8);
    }
  }
  if (G.phase === 'landing' && P.z > course.endZ + 700) {
    course.stripZ = P.z + 900; course.endZ = course.stripZ + 900;
    say('Overshot — another strip ahead, circle back in spirit', 2.2);
  }
  G.shake = Math.max(0, G.shake - dt);
  G.flash = Math.max(0, G.flash - dt);
}

function finish(landed) {
  const L = LEVELS[G.levelKey];
  const ringBonus = G.ringsHit * 100 * L.mult;
  const hullBonus = G.hull * 150 * L.mult;
  const allRings = G.ringsMissed === 0 ? 500 * L.mult : 0;
  G.score += ringBonus + hullBonus + allRings;
  G.result = { landed, ringBonus, hullBonus, allRings, total: G.score };
  G.phase = 'done';
  audio.quiet(); audio.touchdown(true);
  if (allRings) audio.fanfare();
  showResults();
}

function crash(reason) {
  G.phase = 'crashed';
  G.result = { landed: false, reason, total: G.score };
  audio.quiet(); audio.touchdown(false);
  showResults();
}

function flare() {
  if (G.phase !== 'flight' && G.phase !== 'landing') return;
  if (G.flares <= 0) { say('No lantern flares left', 1.2); return; }
  G.flares--;
  let cleared = 0;
  for (const hz of course.hazards) {
    if (!hz.dead && hz.z > P.z && hz.z < P.z + 700 && Math.hypot(hz.x - P.x, hz.y - P.y) < 130) {
      hz.dead = true; cleared++;
    }
  }
  G.flash = 0.5;
  audio.flare();
  say(cleared ? `Flare burst — ${cleared} hazard${cleared > 1 ? 's' : ''} scattered` : 'Flare away', 1.4);
}

// ---------- rendering (chase view, one canvas) ----------
const FOCAL = 560;
function horizonY() { return H * 0.47 + P.pitch * 130 + clamp(P.y, 0, 300) * 0.16; }
function project(x, y, z) {
  const dz = z - P.z;
  if (dz < 6) return null;
  const s = FOCAL / dz;
  // Eye sits a little above the plane, so the ground still spreads out
  // in perspective during the takeoff roll when altitude is zero.
  const eyeY = P.y + 13;
  return { x: CX + (x - P.x) * s, y: horizonY() + (eyeY - y) * s, s, dz };
}

function drawSky() {
  const g = ctx.createLinearGradient(0, 0, 0, horizonY() + 60);
  g.addColorStop(0, '#26356b'); g.addColorStop(0.55, '#7a5a8c');
  g.addColorStop(0.85, '#e8906f'); g.addColorStop(1, '#ffc98a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, horizonY() + 2);
  // Low sun over the sea (right side), with a soft halo.
  const sunX = W * 0.78 - P.x * 0.35, sunY = horizonY() - 66;
  const halo = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 190);
  halo.addColorStop(0, 'rgba(255,236,190,.95)');
  halo.addColorStop(0.25, 'rgba(255,190,120,.55)');
  halo.addColorStop(1, 'rgba(255,170,110,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(sunX - 200, sunY - 200, 400, 400);
  ctx.fillStyle = '#fff0c4';
  ctx.beginPath(); ctx.arc(sunX, sunY, 34, 0, 6.29); ctx.fill();
  // Dawn clouds: slow parallax puffs.
  ctx.fillStyle = 'rgba(255,205,190,.5)';
  const rnd = mulberry(77);
  for (let i = 0; i < 16; i++) {
    const cxp = ((rnd() * 1600 - P.z * 0.012 - P.x * (0.2 + rnd() * 0.4)) % 1600 + 1600) % 1600 - 160;
    const cyp = 40 + rnd() * (horizonY() - 130);
    const r = 26 + rnd() * 54;
    ctx.beginPath();
    ctx.ellipse(cxp, cyp, r * 1.9, r * 0.42, 0, 0, 6.29);
    ctx.ellipse(cxp + r * 0.7, cyp - r * 0.22, r * 1.1, r * 0.36, 0, 0, 6.29);
    ctx.fill();
  }
  // Mountain silhouettes, two ranges.
  for (const [base, amp, col, par] of [[6, 92, '#4a4478', 0.25], [2, 56, '#5d4a72', 0.5]]) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, horizonY() + base);
    for (let sx = 0; sx <= W; sx += 32) {
      const n = Math.sin((sx + P.x * par * 4) * 0.011 + par * 9) * 0.6
              + Math.sin((sx + P.x * par * 4) * 0.004 + 2) * 0.4;
      ctx.lineTo(sx, horizonY() + base - amp * (0.45 + 0.55 * Math.abs(n)));
    }
    ctx.lineTo(W, horizonY() + base);
    ctx.closePath(); ctx.fill();
  }
}

function groundQuad(x0, x1, z0, z1, fill) {
  const a = project(x0, 0, z0), b = project(x1, 0, z0);
  const c = project(x1, 0, z1), d = project(x0, 0, z1);
  if (!a || !b || !c || !d) return;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
  ctx.closePath(); ctx.fill();
}

function drawGround() {
  const hz = horizonY();
  ctx.fillStyle = '#7d9a52';
  ctx.fillRect(0, hz, W, H - hz);
  // Field bands rushing toward the plane, sea to the right, river left.
  const seg = 130;
  const zStart = Math.floor(P.z / seg) * seg;
  const fieldCols = ['#86a558', '#75954b', '#93b063', '#6d8c46', '#a8a35c'];
  for (let i = 14; i >= 0; i--) {
    const z0 = zStart + i * seg + 8, z1 = z0 + seg;
    const band = Math.floor(z0 / seg);
    groundQuad(-900, 190, z0, z1, fieldCols[Math.abs(band) % fieldCols.length]);
    groundQuad(190, 1500, z0, z1, band % 2 ? '#3e6f96' : '#45779f');       // sea
    const riverX = -210 + Math.sin(z0 * 0.0016) * 70;
    groundQuad(riverX - 17, riverX + 17, z0, z1, '#5d93b8');               // river
    // Field seams / hedgerows across the band.
    groundQuad(-900, 190, z0, z0 + 3, 'rgba(52,74,34,.55)');
  }
  // Sun glitter path on the sea.
  ctx.fillStyle = 'rgba(255,214,150,.28)';
  for (let i = 0; i < 26; i++) {
    const gz = P.z + 240 + i * 130;
    const p = project(330 + Math.sin(gz * 0.01) * 46, 0, gz);
    if (p) ctx.fillRect(p.x - 26 * p.s * 0.14, p.y, 52 * p.s * 0.14, Math.max(1, 2.4 * p.s * 0.14));
  }
  // Village + trees: seeded dots that stream past.
  const rnd = mulberry(4242);
  for (let i = 0; i < 90; i++) {
    const wz = Math.floor(P.z / 90) * 90 + rnd() * 2600;
    const wx = -320 + rnd() * 470;
    const p = project(wx, 0, wz);
    if (!p || p.y > H) continue;
    const s = clamp(p.s, 0.05, 2.4);
    if (i % 5 === 0) {  // cottage with a lit window
      ctx.fillStyle = '#e8dcc4'; ctx.fillRect(p.x - 5 * s, p.y - 6 * s, 10 * s, 6 * s);
      ctx.fillStyle = '#a34a3a';
      ctx.beginPath(); ctx.moveTo(p.x - 6 * s, p.y - 6 * s); ctx.lineTo(p.x, p.y - 10 * s); ctx.lineTo(p.x + 6 * s, p.y - 6 * s); ctx.fill();
      ctx.fillStyle = '#ffd97a'; ctx.fillRect(p.x - 1.4 * s, p.y - 4 * s, 2.8 * s, 2.8 * s);
    } else {            // pine
      ctx.fillStyle = '#3d6034';
      ctx.beginPath(); ctx.moveTo(p.x, p.y - 13 * s); ctx.lineTo(p.x - 4.4 * s, p.y); ctx.lineTo(p.x + 4.4 * s, p.y); ctx.fill();
    }
  }
  drawStrip(-160, 460);                                   // home strip (takeoff)
  if (course && G.phase !== 'takeoff') drawStrip(course.stripZ, course.endZ);
}

function drawStrip(z0, z1) {
  if (z1 < P.z - 40 || z0 > P.z + 3400) return;
  groundQuad(-19, 19, Math.max(z0, P.z + 8), z1, '#4c4c58');
  groundQuad(-19, -16.4, Math.max(z0, P.z + 8), z1, '#f2e7ce');
  groundQuad(16.4, 19, Math.max(z0, P.z + 8), z1, '#f2e7ce');
  for (let z = z0 + 30; z < z1 - 20; z += 64) {           // centreline dashes
    if (z < P.z + 8) continue;
    groundQuad(-1.1, 1.1, z, z + 30, '#ffe9bd');
  }
  for (let z = z0; z <= z1; z += 92) {                    // edge lanterns
    if (z < P.z + 8) continue;
    for (const ex of [-23, 23]) {
      const p = project(ex, 0, z);
      if (!p) continue;
      const r = clamp(2.6 * p.s * 0.16, 1, 7);
      const glow = ctx.createRadialGradient(p.x, p.y - r * 2, 0, p.x, p.y - r * 2, r * 5);
      glow.addColorStop(0, 'rgba(255,205,120,.9)'); glow.addColorStop(1, 'rgba(255,205,120,0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(p.x, p.y - r * 2, r * 5, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#ffe2a8';
      ctx.beginPath(); ctx.arc(p.x, p.y - r * 2, r, 0, 6.29); ctx.fill();
    }
  }
  // Threshold bars
  for (let i = -3; i <= 3; i++) groundQuad(i * 4.6 - 1.4, i * 4.6 + 1.4, z0 + 6, z0 + 34, '#ffffff');
}

function drawRing(ring, isNext) {
  const p = project(ring.x, ring.y, ring.z);
  if (!p) return;
  const r = Math.max(3, ring.r * p.s);
  const pulse = 1 + Math.sin(G.time * 4) * 0.03;
  ctx.save();
  ctx.lineWidth = clamp(r * 0.14, 2, 15);
  if (ring.state === 'hit') ctx.strokeStyle = 'rgba(140,255,170,.55)';
  else if (ring.state === 'missed') ctx.strokeStyle = 'rgba(200,120,120,.4)';
  else ctx.strokeStyle = isNext ? '#ffd97a' : 'rgba(255,190,110,.75)';
  ctx.shadowColor = isNext ? 'rgba(255,190,90,.95)' : 'rgba(255,170,90,.5)';
  ctx.shadowBlur = isNext ? 26 : 10;
  ctx.beginPath(); ctx.arc(p.x, p.y, r * pulse, 0, 6.29); ctx.stroke();
  // Lanterns strung around the ring.
  ctx.shadowBlur = 0;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * 6.283 + G.time * 0.25;
    const lx = p.x + Math.cos(a) * r * pulse, ly = p.y + Math.sin(a) * r * pulse;
    ctx.fillStyle = ring.state === 'wait' ? '#ffe9bd' : 'rgba(255,233,189,.4)';
    ctx.beginPath(); ctx.arc(lx, ly, clamp(r * 0.07, 1.2, 6), 0, 6.29); ctx.fill();
  }
  ctx.restore();
  if (isNext && ring.state === 'wait') {
    // Guide chevron + distance so the next ring is always findable.
    const dist = Math.max(0, Math.round(ring.z - P.z));
    ctx.fillStyle = 'rgba(13,20,42,.72)';
    const label = `RING ${G.ringsHit + G.ringsMissed + 1} · ${dist} m`;
    ctx.font = '800 15px system-ui, sans-serif';
    const tw = ctx.measureText(label).width;
    const lx = clamp(p.x, 90, W - 90), ly = clamp(p.y - r - 26, 70, H - 160);
    ctx.beginPath(); ctx.roundRect(lx - tw / 2 - 10, ly - 17, tw + 20, 26, 8); ctx.fill();
    ctx.fillStyle = '#ffe9bd'; ctx.textAlign = 'center';
    ctx.fillText(label, lx, ly + 1);
    ctx.beginPath();
    ctx.moveTo(lx - 8, ly + 12); ctx.lineTo(lx + 8, ly + 12); ctx.lineTo(lx, ly + 22);
    ctx.fillStyle = 'rgba(13,20,42,.72)'; ctx.fill();
  }
}

function drawStar(s) {
  const p = project(s.x, s.y, s.z);
  if (!p) return;
  const r = clamp(3.4 * p.s * 0.35, 2, 17) * (1 + Math.sin(G.time * 5 + s.z) * 0.15);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(G.time * 1.6 + s.z * 0.01);
  ctx.fillStyle = '#ffe97a';
  ctx.shadowColor = 'rgba(255,220,110,.9)'; ctx.shadowBlur = 14;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 6.283, rad = i % 2 ? r * 0.38 : r;
    ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rad, Math.sin(a) * rad);
  }
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function drawHazard(hz) {
  const p = project(hz.x, hz.y + Math.sin(G.time * 0.9 + hz.phase) * 3, hz.z);
  if (!p) return;
  const s = clamp(p.s * 0.34, 0.06, 2.6);
  ctx.save();
  ctx.translate(p.x, p.y);
  if (hz.kind === 'balloon') {
    const stripes = ['#e4572e', '#f2a03d', '#f6ecd8', '#3e7cb1'];
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = stripes[i];
      ctx.beginPath();
      ctx.ellipse(0, -16 * s, (26 - Math.abs(i - 1.5) * 7) * s, 30 * s, 0, 0, 6.29);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(60,40,20,.7)'; ctx.lineWidth = Math.max(1, 1.6 * s);
    ctx.beginPath();
    ctx.moveTo(-12 * s, 8 * s); ctx.lineTo(-7 * s, 22 * s);
    ctx.moveTo(12 * s, 8 * s); ctx.lineTo(7 * s, 22 * s);
    ctx.stroke();
    ctx.fillStyle = '#8a5a33'; ctx.fillRect(-8 * s, 22 * s, 16 * s, 11 * s);
  } else if (hz.kind === 'cloud') {
    ctx.fillStyle = 'rgba(64,66,96,.92)';
    for (const [ox, oy, r] of [[-26, 4, 24], [0, -8, 32], [28, 5, 25], [4, 10, 28]]) {
      ctx.beginPath(); ctx.ellipse(ox * s, oy * s, r * 1.35 * s, r * 0.72 * s, 0, 0, 6.29); ctx.fill();
    }
    ctx.fillStyle = 'rgba(150,155,200,.5)';
    ctx.beginPath(); ctx.ellipse(-6 * s, -16 * s, 30 * s, 13 * s, 0, 0, 6.29); ctx.fill();
    if (Math.sin(G.time * 7 + hz.phase) > 0.86) {  // lightning flicker
      ctx.strokeStyle = '#ffe97a'; ctx.lineWidth = Math.max(1.4, 3 * s);
      ctx.beginPath();
      ctx.moveTo(2 * s, 16 * s); ctx.lineTo(-6 * s, 34 * s); ctx.lineTo(3 * s, 34 * s); ctx.lineTo(-4 * s, 52 * s);
      ctx.stroke();
    }
  } else {  // a skein of birds
    ctx.strokeStyle = '#2c2c44'; ctx.lineWidth = Math.max(1.2, 3 * s); ctx.lineCap = 'round';
    for (let i = 0; i < 7; i++) {
      const bx = (i - 3) * 17 * s, by = Math.abs(i - 3) * 7 * s + Math.sin(G.time * 9 + i) * 2.4 * s;
      const flap = Math.sin(G.time * 11 + i * 1.3) * 7 * s;
      ctx.beginPath();
      ctx.moveTo(bx - 10 * s, by - flap);
      ctx.quadraticCurveTo(bx, by + 3 * s, bx + 10 * s, by - flap);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawPlane() {
  const px = CX + P.bank * 46;
  const py = H * 0.66 - P.pitch * 60 + Math.sin(G.time * 2.1) * 3;
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(P.bank * 0.72);
  const s = 1.55;
  ctx.scale(s, s);
  // Shadow of the plane on the ground far below (drawn first, unrotated-ish)
  // Lantern glow under the wings.
  const glow = ctx.createRadialGradient(0, 6, 2, 0, 6, 120);
  glow.addColorStop(0, 'rgba(255,205,120,.5)'); glow.addColorStop(1, 'rgba(255,205,120,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(0, 6, 120, 0, 6.29); ctx.fill();
  // Main wing (behind fuselage), lanterns along the leading edge.
  ctx.fillStyle = '#c94f36';
  ctx.beginPath();
  ctx.moveTo(-118, 16); ctx.quadraticCurveTo(0, -4, 118, 16);
  ctx.lineTo(104, 30); ctx.quadraticCurveTo(0, 14, -104, 30);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e8e2d2';
  ctx.beginPath();
  ctx.moveTo(-118, 16); ctx.quadraticCurveTo(0, -4, 118, 16); ctx.lineTo(112, 21);
  ctx.quadraticCurveTo(0, 3, -112, 21); ctx.closePath(); ctx.fill();
  for (let i = -4; i <= 4; i++) {
    if (i === 0) continue;
    const lx = i * 26, ly = 12 - Math.abs(i) * 1.6;
    ctx.fillStyle = '#ffd97a';
    ctx.shadowColor = 'rgba(255,205,110,.95)'; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(lx, ly, 4.6, 0, 6.29); ctx.fill();
    ctx.shadowBlur = 0;
  }
  // Tailplane + fin.
  ctx.fillStyle = '#c94f36';
  ctx.beginPath();
  ctx.moveTo(-44, 44); ctx.lineTo(44, 44); ctx.lineTo(36, 54); ctx.lineTo(-36, 54);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-4, 30); ctx.lineTo(0, 6); ctx.lineTo(6, 30); ctx.lineTo(6, 50); ctx.lineTo(-4, 50);
  ctx.closePath(); ctx.fillStyle = '#a83e2a'; ctx.fill();
  // Fuselage, seen from behind-above: spine, cockpit, headrest.
  const body = ctx.createLinearGradient(-16, 0, 16, 0);
  body.addColorStop(0, '#8a3a26'); body.addColorStop(0.5, '#e0704c'); body.addColorStop(1, '#8a3a26');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(0, -34);
  ctx.quadraticCurveTo(15, -18, 13, 22);
  ctx.quadraticCurveTo(11, 48, 0, 54);
  ctx.quadraticCurveTo(-11, 48, -13, 22);
  ctx.quadraticCurveTo(-15, -18, 0, -34);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2c3a5e';   // cockpit glass
  ctx.beginPath(); ctx.ellipse(0, -6, 8.5, 15, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = 'rgba(190,225,255,.75)';
  ctx.beginPath(); ctx.ellipse(-2.5, -11, 3.4, 7, -0.3, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#f6ecd8';   // pilot's scarf streaming
  ctx.beginPath();
  const wave = Math.sin(G.time * 9) * 3;
  ctx.moveTo(0, 8); ctx.quadraticCurveTo(10, 16 + wave, 17, 30 + wave);
  ctx.quadraticCurveTo(7, 26, 1, 16); ctx.closePath(); ctx.fill();
  // Propeller blur at the nose (top of frame) — speed made visible.
  ctx.fillStyle = 'rgba(240,230,210,.30)';
  ctx.beginPath(); ctx.ellipse(0, -38, 34, 7, 0, 0, 6.29); ctx.fill();
  ctx.strokeStyle = 'rgba(90,60,30,.8)'; ctx.lineWidth = 3;
  const pa = G.time * (14 + P.throttle * 40);
  ctx.beginPath();
  ctx.moveTo(Math.cos(pa) * -32, -38 + Math.sin(pa) * 5);
  ctx.lineTo(Math.cos(pa) * 32, -38 - Math.sin(pa) * 5);
  ctx.stroke();
  // Fixed gear legs.
  ctx.strokeStyle = '#4a3423'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-10, 26); ctx.lineTo(-24, 46);
  ctx.moveTo(10, 26); ctx.lineTo(24, 46);
  ctx.stroke();
  ctx.fillStyle = '#2c2c34';
  ctx.beginPath(); ctx.ellipse(-26, 50, 6, 9, 0, 0, 6.29); ctx.fill();
  ctx.beginPath(); ctx.ellipse(26, 50, 6, 9, 0, 0, 6.29); ctx.fill();
  ctx.restore();
  // Ground shadow
  if (P.y > 4 && P.y < 320) {
    const sh = project(P.x, 0, P.z + 60);
    if (sh) {
      ctx.fillStyle = `rgba(30,40,25,${clamp(0.34 - P.y / 900, 0.05, 0.34)})`;
      ctx.beginPath();
      ctx.ellipse(CX + P.bank * 46, Math.min(H - 26, sh.y + 130), 120 - P.y * 0.22, 15, 0, 0, 6.29);
      ctx.fill();
    }
  }
}

function drawInstruments() {
  // A lit instrument strip low in the frame: attitude ball + throttle.
  const x0 = CX - 190, y0 = H - 92;
  ctx.fillStyle = 'rgba(13,20,42,.78)';
  ctx.beginPath(); ctx.roundRect(x0, y0, 380, 78, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,214,150,.5)'; ctx.lineWidth = 1.5; ctx.stroke();
  // Attitude indicator
  const ax = x0 + 52, ay = y0 + 39;
  ctx.save();
  ctx.beginPath(); ctx.arc(ax, ay, 30, 0, 6.29); ctx.clip();
  ctx.translate(ax, ay); ctx.rotate(-P.bank * 0.8);
  ctx.fillStyle = '#7fb2d9'; ctx.fillRect(-34, -34 + P.pitch * 34, 68, 34);
  ctx.fillStyle = '#8a6a44'; ctx.fillRect(-34, P.pitch * 34, 68, 34);
  ctx.restore();
  ctx.strokeStyle = '#ffd97a'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(ax - 20, ay); ctx.lineTo(ax - 7, ay); ctx.lineTo(ax, ay + 5);
  ctx.lineTo(ax + 7, ay); ctx.lineTo(ax + 20, ay);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,233,189,.8)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(ax, ay, 30, 0, 6.29); ctx.stroke();
  // Throttle bar, flares, combo
  ctx.fillStyle = '#c9d4f2'; ctx.font = '800 11px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('THROTTLE', x0 + 104, y0 + 24);
  ctx.fillStyle = 'rgba(255,255,255,.16)';
  ctx.beginPath(); ctx.roundRect(x0 + 104, y0 + 30, 150, 12, 6); ctx.fill();
  ctx.fillStyle = P.throttle > 0.9 ? '#ff8a4c' : '#ffb65c';
  ctx.beginPath(); ctx.roundRect(x0 + 104, y0 + 30, 150 * P.throttle, 12, 6); ctx.fill();
  ctx.fillStyle = '#c9d4f2';
  ctx.fillText('FLARES ' + '✺'.repeat(G.flares) + '·'.repeat(3 - G.flares), x0 + 104, y0 + 62);
  ctx.fillStyle = G.combo > 1 ? '#ffd97a' : '#c9d4f2';
  ctx.font = '900 22px system-ui, sans-serif'; ctx.textAlign = 'right';
  ctx.fillText(G.combo > 1 ? `COMBO ×${G.combo}` : '—', x0 + 362, y0 + 40);
  ctx.font = '800 11px system-ui, sans-serif'; ctx.fillStyle = '#c9d4f2';
  ctx.fillText(LEVELS[G.levelKey].name.toUpperCase(), x0 + 362, y0 + 62);
}

function render() {
  ctx.save();
  if (G.shake > 0) {
    const m = G.shake * 13;
    ctx.translate((Math.random() * 2 - 1) * m, (Math.random() * 2 - 1) * m);
  }
  drawSky();
  drawGround();
  if (course) {
    const next = course.rings.find(r => r.state === 'wait');
    // Far to near so nearer objects paint over farther ones.
    const drawables = [
      ...course.rings.map(r => ({ z: r.z, f: () => drawRing(r, r === next) })),
      ...course.stars.filter(s => !s.taken).map(s => ({ z: s.z, f: () => drawStar(s) })),
      ...course.hazards.filter(h => !h.dead).map(h => ({ z: h.z, f: () => drawHazard(h) })),
    ].filter(d => d.z > P.z + 6 && d.z < P.z + 3600).sort((a, b) => b.z - a.z);
    for (const d of drawables) d.f();
  }
  drawPlane();
  if (['takeoff', 'flight', 'landing', 'paused'].includes(G.phase)) drawInstruments();
  if (G.flash > 0) {
    ctx.fillStyle = `rgba(255,224,150,${G.flash * 0.5})`;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
  if (G.bannerUntil < G.time && !banner.hidden) banner.hidden = true;
}

// ---------- HUD + screens ----------
const el = id => document.getElementById(id);
function updateHud() {
  el('g-alt').textContent = Math.max(0, Math.round(P.y));
  el('g-spd').textContent = Math.round(P.speed);
  el('g-hdg').textContent = String(Math.round((P.heading + 360) % 360)).padStart(3, '0');
  el('g-rings').textContent = `${G.ringsHit}/${course ? course.rings.length : 0}`;
  el('g-score').textContent = G.score.toLocaleString('en-US');
  el('g-hull').textContent = '♥'.repeat(Math.max(0, G.hull)) + '♡'.repeat(Math.max(0, 3 - G.hull));
}

function showTitle() {
  G.phase = 'title';
  hud.hidden = true; touchBar.hidden = true; banner.hidden = true;
  course = buildCourse(G.levelKey);
  Object.assign(P, { x: 0, y: 118, z: 420, vx: 0, vy: 0, speed: 168, throttle: 0.7, bank: -0.24, pitch: 0.08, heading: 81 });
  panel.innerHTML = `
    <div class="card">
      <p class="sub">Ring Runner of the Dawn Coast</p>
      <h1>🏮 Lantern Skies</h1>
      <p>First light over the coast. Roll down the lantern-lit strip, thread every
      glowing ring, gather the dawn stars, dodge balloons, storm clouds and birds —
      then bring her home and land on the strip.</p>
      <div class="row" role="group" aria-label="Difficulty">
        ${Object.entries(LEVELS).map(([k, L]) =>
          `<button class="pick" data-level="${k}" aria-pressed="${k === G.levelKey}">${L.name} · ×${L.mult}</button>`).join('')}
      </div>
      <p id="blurb">${LEVELS[G.levelKey].blurb}</p>
      <div class="row">
        <button class="go" id="start">Take off ✈</button>
        <button class="pick" id="help">How to fly</button>
        <button class="pick" id="sound">${audio.muted ? 'Sound: off' : 'Sound: on'}</button>
      </div>
      <p>←→ bank · ↑↓ climb &amp; dive · Shift throttle · Space flare · mouse / touch steers too</p>
    </div>`;
  panel.querySelectorAll('[data-level]').forEach(b => b.onclick = () => {
    G.levelKey = b.dataset.level;
    panel.querySelectorAll('[data-level]').forEach(x => x.setAttribute('aria-pressed', x === b));
    el('blurb').textContent = LEVELS[G.levelKey].blurb;
    course = buildCourse(G.levelKey);
  });
  el('start').onclick = () => { audio.wake(); resetRun(G.levelKey); };
  el('help').onclick = showHelp;
  el('sound').onclick = e => {
    audio.wake(); audio.setMuted(!audio.muted);
    e.target.textContent = audio.muted ? 'Sound: off' : 'Sound: on';
  };
}

function showHelp() {
  const back = G.phase;
  G.phase = 'help';
  panel.innerHTML = `
    <div class="card">
      <h2>How to fly</h2>
      <p><b>Takeoff:</b> the throttle spools up by itself — hold <b>↑</b> at 95 km/h to lift off.</p>
      <p><b>Rings:</b> fly through the glowing lantern rings in order. Dead centre pays more;
      chained rings build a combo. Rings narrow as the run goes on.</p>
      <p><b>Stars</b> are worth 50. <b>Balloons, storm clouds and birds</b> cost hull (♥♥♥) —
      press <b>Space</b> for a lantern flare that scatters hazards ahead (3 per flight).</p>
      <p><b>Landing:</b> after the last ring, descend onto the lantern-lit strip slowly and
      gently. Bounce it and you go around; scrape the fields and you lose hull.</p>
      <p>Mouse or touch-drag steers toward your pointer. <b>P</b> pauses, <b>M</b> mutes, <b>R</b> restarts.</p>
      <div class="row"><button class="go" id="back">Back</button></div>
    </div>`;
  el('back').onclick = () => { if (back === 'title' || back === 'help') showTitle(); else { G.phase = back; panel.innerHTML = ''; } };
}

function showResults() {
  hud.hidden = false; touchBar.hidden = true; banner.hidden = true;
  const r = G.result;
  const L = LEVELS[G.levelKey];
  const rows = [
    ['Rings threaded', `${G.ringsHit}/${course.rings.length}`],
    ['Best combo', `×${G.bestCombo}`],
    ['Dawn stars', G.stars],
    ['Hull remaining', '♥'.repeat(Math.max(0, G.hull)) || '—'],
  ];
  if (r.landed) {
    rows.push(['Ring bonus', '+' + r.ringBonus], ['Hull bonus', '+' + r.hullBonus]);
    if (r.allRings) rows.push(['Flawless rings', '+' + r.allRings]);
  }
  rows.push(['Final score', r.total.toLocaleString('en-US')]);
  panel.innerHTML = `
    <div class="card">
      <p class="sub">${L.name} · score ×${L.mult}</p>
      <h2>${r.landed ? (G.ringsMissed === 0 ? '🏮 A flawless dawn flight!' : '🛬 Down safe on the strip') : '💥 Flight over'}</h2>
      ${r.landed ? '<p>The lanterns along the strip wink out as the sun clears the sea. The coast is yours.</p>'
                 : `<p>${r.reason}</p>`}
      <table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>
      <div class="row">
        <button class="go" id="again">Fly again</button>
        <button class="pick" id="menu">Change difficulty</button>
      </div>
    </div>`;
  el('again').onclick = () => { audio.wake(); resetRun(G.levelKey); };
  el('menu').onclick = showTitle;
}

function togglePause() {
  if (G.phase === 'paused') { G.phase = G.pausedFrom; panel.innerHTML = ''; return; }
  if (!['takeoff', 'flight', 'landing'].includes(G.phase)) return;
  G.pausedFrom = G.phase;
  G.phase = 'paused';
  audio.quiet();
  panel.innerHTML = `
    <div class="card"><h2>Paused</h2>
    <p>The dawn holds its breath.</p>
    <div class="row"><button class="go" id="resume">Resume</button>
    <button class="pick" id="quit">Abandon flight</button></div></div>`;
  el('resume').onclick = togglePause;
  el('quit').onclick = showTitle;
}

// ---------- input ----------
addEventListener('keydown', e => {
  audio.wake();
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(e.key)) e.preventDefault();
  if (e.key === ' ') { flare(); return; }
  if (k === 'm') { audio.setMuted(!audio.muted); say(audio.muted ? 'Sound off' : 'Sound on', 1); return; }
  if (k === 'p' || e.key === 'Escape') { togglePause(); return; }
  if (k === 'h') { if (G.phase !== 'help') showHelp(); return; }
  if (k === 'r' && ['flight', 'landing', 'done', 'crashed', 'paused'].includes(G.phase)) { resetRun(G.levelKey); return; }
  if (e.key === 'Enter' && (G.phase === 'title' || G.phase === 'done' || G.phase === 'crashed')) { resetRun(G.levelKey); return; }
  keys.add(k === 'Shift' || e.key === 'Shift' ? 'Shift' : k);
});
addEventListener('keyup', e => {
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  keys.delete(k); keys.delete(e.key);
});
function pointerPos(e) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = (e.clientX - rect.left) / rect.width * W;
  pointer.y = (e.clientY - rect.top) / rect.height * H;
}
canvas.addEventListener('pointerdown', e => { audio.wake(); pointer.down = true; pointerPos(e); });
addEventListener('pointermove', e => { if (pointer.down) pointerPos(e); });
addEventListener('pointerup', () => { pointer.down = false; });
touchBar.querySelectorAll('button').forEach(b => {
  const map = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', boost: 'Shift' };
  b.addEventListener('pointerdown', e => { e.preventDefault(); audio.wake(); keys.add(map[b.dataset.k]); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) {
    b.addEventListener(ev, () => keys.delete(map[b.dataset.k]));
  }
});

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (params.has('shot') || params.has('selftest')) { /* staged: hold still */ }
  else if (G.phase === 'title') {      // gentle attract-mode drift
    G.time += dt;
    P.z += dt * 26; P.bank = Math.sin(G.time * 0.4) * 0.3;
    P.y = 118 + Math.sin(G.time * 0.7) * 9;
    if (P.z > 1500) P.z = 420;
  } else {
    step(dt);
  }
  render();
  if (!hud.hidden) updateHud();
  requestAnimationFrame(frame);
}

// ---------- staged screenshots (?shot=1..4) and self-test (?selftest=1) ----------
const params = new URLSearchParams(location.search);
function stageShot(n) {
  resetRun('dawn');
  hud.hidden = false;
  if (n === 1) { showTitle(); G.time = 2; }
  if (n === 2) {  // rolling down the strip, lanterns lit, speed building
    Object.assign(P, { z: 60, speed: 88, throttle: 0.92, y: 0, bank: 0, pitch: 0.05 });
    G.time = 4; say('Throttle up — hold ↑ to lift off at 95 km/h', 99);
  }
  if (n === 3) {  // mid-flight: ring ahead, balloon right, stars leading in
    const ring = course.rings[2];
    course.rings[0].state = 'hit'; course.rings[1].state = 'hit';
    G.ringsHit = 2; G.combo = 2; G.bestCombo = 2; G.score = 1450; G.stars = 4;
    G.phase = 'flight'; G.time = 21;
    Object.assign(P, { x: ring.x - 20, y: ring.y - 10, z: ring.z - 300, speed: 176, throttle: 0.78, bank: 0.34, pitch: 0.14, heading: 103 });
    say('Ring threaded +450', 99);
  }
  if (n === 4) {  // final approach over the strip, all rings threaded
    for (const r of course.rings) r.state = 'hit';
    G.ringsHit = course.rings.length; G.combo = 8; G.bestCombo = 8;
    G.score = 6890; G.stars = 17; G.phase = 'landing'; G.time = 74;
    Object.assign(P, { x: -9, y: 46, z: course.stripZ - 560, speed: 138, throttle: 0.45, bank: -0.12, pitch: -0.1, heading: 86 });
    say('All rings done — land on the strip ahead', 99);
  }
  render(); updateHud();
}

function selfTest() {
  // Autopilot flies the whole Dawn Patrol course through the real step()
  // physics: rotate, chase each ring centre, then descend to the strip.
  resetRun('dawn');
  const dt = 1 / 30;
  for (let i = 0; i < 30 * 240 && !['done', 'crashed'].includes(G.phase); i++) {
    keys.clear();
    if (G.phase === 'takeoff') keys.add('ArrowUp');
    else {
      const ring = course.rings.find(r => r.state === 'wait');
      const tx = ring ? ring.x : 0;
      // Approach: hold 34 m until the strip threshold, then sink gently.
      const ty = ring ? ring.y
        : P.z < course.stripZ ? Math.max(34, clamp((course.stripZ - P.z) * 0.1, 34, 110))
        : 0;
      if (P.x < tx - 4) keys.add('ArrowRight'); else if (P.x > tx + 4) keys.add('ArrowLeft');
      if (P.y < ty - 3) keys.add('ArrowUp');
      else if (P.y > ty + 3 && P.vy > -8) keys.add('ArrowDown');  // cap the sink rate
    }
    step(dt);
  }
  keys.clear();
  const ok = G.phase === 'done' && G.ringsHit >= 6 && G.score > 2000;
  document.title = `selftest ${ok ? 'PASS' : 'FAIL'} phase=${G.phase} rings=${G.ringsHit}/${course.rings.length} score=${G.score} hull=${G.hull} z=${Math.round(P.z)} strip=${course.stripZ} events=${G.events.join(';')}`;
  panel.innerHTML = `<div class="card"><h2>Self-test ${ok ? 'PASS' : 'FAIL'}</h2>
    <p>Autopilot flew Dawn Patrol through the real physics: phase=${G.phase},
    rings ${G.ringsHit}/${course.rings.length}, stars ${G.stars}, hull ${G.hull}/3,
    score ${G.score}.</p></div>`;
  render(); updateHud();
}

if (params.has('shot')) stageShot(Number(params.get('shot')) || 1);
else if (params.has('selftest')) selfTest();
else showTitle();
requestAnimationFrame(frame);
