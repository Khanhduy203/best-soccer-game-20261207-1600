'use strict';
/*
 * Lantern League Soccer
 * ---------------------
 * A six-a-side night-festival soccer game in one canvas file.
 * You control the Ember Foxes (amber) against the Tide Herons (teal):
 * AI teammates make support runs, the nearest opponent presses, both
 * goalkeepers track the ball and can catch or parry shots, and a full
 * match runs over two halves with kickoffs, throw-ins, corners, goal
 * kicks, a halftime side swap and a full-time result screen.
 *
 * Controls: WASD / arrows move, Shift sprint, Space pass,
 * mouse aim + click (or J) shoot, Q switch player, X tackle,
 * P pause, R restart, M mute, 1/2/3 difficulty on the menu.
 */

const VIEW_W = 1280;
const VIEW_H = 720;
const PITCH = { x: 112, y: 118, w: 1056, h: 484 };
PITCH.right = PITCH.x + PITCH.w;
PITCH.bottom = PITCH.y + PITCH.h;
PITCH.cx = PITCH.x + PITCH.w / 2;
PITCH.cy = PITCH.y + PITCH.h / 2;
const GOAL_HALF = 58;          // half the height of each goal mouth
const GOAL_DEPTH = 30;         // how far the net box sticks out
const PLAYER_R = 15;
const BALL_R = 9;
const MATCH_MINUTES = 90;      // one real second is one match minute
const HALF_MINUTES = 45;

const canvas = document.getElementById('pitch');
const ctx = canvas.getContext('2d');

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const dist2 = (ax, ay, bx, by) => {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
};
const dist = (ax, ay, bx, by) => Math.sqrt(dist2(ax, ay, bx, by));
const angleTo = (ax, ay, bx, by) => Math.atan2(by - ay, bx - ax);
function angleGap(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

/* Deterministic little RNG so the crowd and lanterns look the same
 * on every load (and in every screenshot). */
function mulberry(seed) {
  let s = seed >>> 0;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const decorRand = mulberry(20261207);
const CROWD = [];
for (let i = 0; i < 900; i += 1) {
  const top = i < 520;
  CROWD.push({
    x: 30 + decorRand() * (VIEW_W - 60),
    y: top ? 62 + decorRand() * 48 : 612 + decorRand() * 62,
    r: 2.4 + decorRand() * 2.6,
    hue: [18, 38, 160, 200, 340, 48][Math.floor(decorRand() * 6)],
    phase: decorRand() * Math.PI * 2,
  });
}
const LANTERNS = [];
for (let row = 0; row < 2; row += 1) {
  for (let i = 0; i < 17; i += 1) {
    LANTERNS.push({
      row,
      t: i / 16,
      warm: decorRand() > 0.28,
      phase: decorRand() * Math.PI * 2,
    });
  }
}

const DIFFICULTY = {
  easy: {
    label: 'Easy', aiSpeed: 168, pressSpeed: 196, tackle: 0.34,
    shotError: 46, keeper: 0.42, decision: 0.85, carrierSpeed: 176,
  },
  normal: {
    label: 'Normal', aiSpeed: 196, pressSpeed: 226, tackle: 0.52,
    shotError: 28, keeper: 0.62, decision: 0.55, carrierSpeed: 205,
  },
  hard: {
    label: 'Hard', aiSpeed: 224, pressSpeed: 256, tackle: 0.68,
    shotError: 15, keeper: 0.78, decision: 0.36, carrierSpeed: 232,
  },
};

const TEAM_DEFS = [
  {
    name: 'Ember Foxes', short: 'EMB', dir: 1,
    shirt: '#e8542f', shirtDark: '#b83a1e', stripe: '#fff3d6',
    shorts: '#40231c', keeperShirt: '#f2c230',
  },
  {
    name: 'Tide Herons', short: 'TID', dir: -1,
    shirt: '#1d9e94', shirtDark: '#12736c', stripe: '#e6fbff',
    shorts: '#14324a', keeperShirt: '#8b5cf6',
  },
];

/* Formation in "own goal to attacking goal" coordinates:
 * u runs 0 at your own line to 1 at the far line, v runs -1..1 across. */
const FORMATION = [
  { role: 'GK', num: 1, u: 0.035, v: 0 },
  { role: 'DF', num: 4, u: 0.21, v: -0.48 },
  { role: 'DF', num: 5, u: 0.21, v: 0.48 },
  { role: 'MF', num: 8, u: 0.42, v: 0 },
  { role: 'FW', num: 9, u: 0.60, v: -0.34 },
  { role: 'FW', num: 11, u: 0.60, v: 0.34 },
];
const SKIN_TONES = ['#f2c79b', '#d99e6a', '#a96b42', '#7c4a2d', '#f7d7b5', '#c07f52'];
const HAIR_TONES = ['#241a14', '#4a2e1a', '#14100e', '#6e4a26', '#2e2e38', '#8a8f98'];

const G = {
  mode: 'menu',           // menu | kickoff | play | goal | halftime | fulltime | paused
  modeBeforePause: 'play',
  tGlobal: 0,
  clock: 0,               // match minutes, 0..90
  half: 1,
  score: [0, 0],
  goalsLog: [],
  difficulty: 'normal',
  teams: [],
  ball: null,
  active: null,           // the Ember player you are steering
  stamina: 1,
  banner: null,           // { title, sub, ttl, total }
  stateTimer: 0,
  kickoffTeam: 0,
  lastScorer: -1,
  particles: [],
  floaters: [],
  shake: 0,
  muted: false,
  shotScene: 0,
  startedAt: 0,
};

const keys = new Set();
const mouse = { x: PITCH.cx + 220, y: PITCH.cy - 40, down: false, seen: false };

function makePlayer(teamIndex, slot) {
  const f = FORMATION[slot];
  return {
    team: teamIndex,
    slot,
    role: f.role,
    num: f.num,
    u: f.u,
    v: f.v,
    x: PITCH.cx,
    y: PITCH.cy,
    vx: 0,
    vy: 0,
    face: teamIndex === 0 ? 0 : Math.PI,
    skin: SKIN_TONES[(slot + teamIndex * 3) % SKIN_TONES.length],
    hair: HAIR_TONES[(slot * 2 + teamIndex) % HAIR_TONES.length],
    runPhase: slot * 1.7 + teamIndex,
    cool: 0,              // tackle / capture cooldown
    stumble: 0,
    decide: 0,            // AI carrier decision timer
    celebrate: 0,
  };
}

function createTeams() {
  G.teams = TEAM_DEFS.map((def, ti) => ({
    ...def,
    index: ti,
    dir: def.dir,
    players: FORMATION.map((_, slot) => makePlayer(ti, slot)),
  }));
  G.ball = {
    x: PITCH.cx, y: PITCH.cy, vx: 0, vy: 0,
    owner: null, lastTouch: null, intended: null,
    spin: 0, trail: [], captureLock: 0, shotBy: null,
  };
}

function homePos(player) {
  const team = G.teams[player.team];
  const along = team.dir > 0 ? player.u : 1 - player.u;
  return {
    x: PITCH.x + along * PITCH.w,
    y: PITCH.cy + player.v * (PITCH.h / 2 - 42),
  };
}

function ownGoalX(teamIndex) {
  return G.teams[teamIndex].dir > 0 ? PITCH.x : PITCH.right;
}
function attackGoalX(teamIndex) {
  return G.teams[teamIndex].dir > 0 ? PITCH.right : PITCH.x;
}

function nearestOutfield(teamIndex, x, y, exclude) {
  let best = null;
  let bestD = Infinity;
  for (const p of G.teams[teamIndex].players) {
    if (p.role === 'GK' || p === exclude) continue;
    const d = dist2(p.x, p.y, x, y);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

function setBanner(title, sub, seconds) {
  G.banner = { title, sub: sub || '', ttl: seconds, total: seconds };
}

function addFloater(x, y, text, color) {
  G.floaters.push({ x, y, text, color: color || '#fff3d6', ttl: 1.25 });
}

function resetPositions(kickoffTeam) {
  for (const team of G.teams) {
    for (const p of team.players) {
      const home = homePos(p);
      p.x = home.x;
      p.y = home.y;
      p.vx = 0;
      p.vy = 0;
      p.stumble = 0;
      p.cool = 0;
      p.face = team.dir > 0 ? 0 : Math.PI;
    }
  }
  const ball = G.ball;
  ball.x = PITCH.cx;
  ball.y = PITCH.cy;
  ball.vx = 0;
  ball.vy = 0;
  ball.intended = null;
  ball.shotBy = null;
  ball.trail.length = 0;
  /* The kickoff side puts its number 9 on the spot, partner alongside. */
  const taker = G.teams[kickoffTeam].players[4];
  const partner = G.teams[kickoffTeam].players[5];
  const dir = G.teams[kickoffTeam].dir;
  taker.x = PITCH.cx - dir * 24;
  taker.y = PITCH.cy;
  partner.x = PITCH.cx - dir * 54;
  partner.y = PITCH.cy + 44;
  ball.owner = taker;
  ball.lastTouch = taker;
  placeBallAtOwner();
  G.active = kickoffTeam === 0
    ? taker
    : nearestOutfield(0, ball.x, ball.y, null);
  G.stamina = Math.max(G.stamina, 0.72);
}

function placeBallAtOwner() {
  const ball = G.ball;
  if (!ball.owner) return;
  ball.x = ball.owner.x + Math.cos(ball.owner.face) * (PLAYER_R + 7);
  ball.y = ball.owner.y + Math.sin(ball.owner.face) * (PLAYER_R + 7);
}

function startMatch() {
  createTeams();
  G.clock = 0;
  G.half = 1;
  G.score = [0, 0];
  G.goalsLog = [];
  G.stamina = 1;
  G.particles.length = 0;
  G.floaters.length = 0;
  G.kickoffTeam = 0;
  resetPositions(0);
  G.mode = 'kickoff';
  G.stateTimer = 1.15;
  setBanner('KICK OFF', 'Ember Foxes to start — good luck!', 1.15);
  ensureAudio();
  whistle(1);
}

function beginSecondHalf() {
  G.half = 2;
  for (const team of G.teams) team.dir = -team.dir;
  G.kickoffTeam = 1;
  resetPositions(1);
  G.mode = 'kickoff';
  G.stateTimer = 1.15;
  setBanner('SECOND HALF', 'Sides swapped — you attack left now', 1.6);
  whistle(1);
}

function finishMatch() {
  G.mode = 'fulltime';
  G.ball.owner = null;
  G.ball.vx *= 0.25;
  G.ball.vy *= 0.25;
  whistle(3);
  if (G.score[0] > G.score[1]) burstConfetti(PITCH.cx, PITCH.cy - 60, 130);
}

/* ------------------------- sound (synthesised) ------------------------- */

let audioCtx = null;
function ensureAudio() {
  if (G.shotScene || G.muted) return;
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
}

function tone(freq, seconds, type, gain, slideTo, delay) {
  if (!audioCtx || G.muted) return;
  const t0 = audioCtx.currentTime + (delay || 0);
  const osc = audioCtx.createOscillator();
  const amp = audioCtx.createGain();
  osc.type = type || 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + seconds);
  amp.gain.setValueAtTime(gain || 0.08, t0);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
  osc.connect(amp).connect(audioCtx.destination);
  osc.start(t0);
  osc.stop(t0 + seconds + 0.02);
}

function noiseBurst(seconds, gain, filterFreq, delay) {
  if (!audioCtx || G.muted) return;
  const t0 = audioCtx.currentTime + (delay || 0);
  const frames = Math.max(1, Math.floor(audioCtx.sampleRate * seconds));
  const buffer = audioCtx.createBuffer(1, frames, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
  const source = audioCtx.createBufferSource();
  source.buffer = buffer;
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = filterFreq || 900;
  const amp = audioCtx.createGain();
  amp.gain.value = gain || 0.12;
  source.connect(filter).connect(amp).connect(audioCtx.destination);
  source.start(t0);
}

function whistle(count) {
  if (!audioCtx || G.muted) return;
  for (let i = 0; i < count; i += 1) {
    tone(2350, i === count - 1 && count > 1 ? 0.42 : 0.16, 'square', 0.028, 2250, i * 0.24);
  }
}
function kickSound(power) {
  tone(120, 0.10, 'sine', 0.10 + power * 0.08, 55);
  noiseBurst(0.06, 0.05, 500);
}
function goalSound() {
  noiseBurst(1.15, 0.20, 1100);
  noiseBurst(0.9, 0.13, 1700, 0.12);
  [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.34, 'triangle', 0.07, null, i * 0.11));
}
function postSound() {
  tone(1180, 0.38, 'sine', 0.09, 1120);
  tone(1760, 0.22, 'sine', 0.04, 1700);
}
function uiSound() {
  tone(660, 0.08, 'triangle', 0.05, 880);
}

/* ------------------------- actions on the ball ------------------------- */

function releaseBall(from, vx, vy, intended, isShot) {
  const ball = G.ball;
  ball.owner = null;
  ball.lastTouch = from;
  ball.intended = intended || null;
  ball.shotBy = isShot ? from : null;
  ball.vx = vx;
  ball.vy = vy;
  ball.captureLock = 0.28;
  ball.x = from.x + Math.cos(from.face) * (PLAYER_R + 8);
  ball.y = from.y + Math.sin(from.face) * (PLAYER_R + 8);
  kickSound(clamp(Math.hypot(vx, vy) / 900, 0.15, 1));
  puffGrass(ball.x, ball.y, isShot ? 7 : 4);
}

function choosePassTarget(passer, aimAngle) {
  const dir = G.teams[passer.team].dir;
  let best = null;
  let bestScore = -Infinity;
  for (const mate of G.teams[passer.team].players) {
    if (mate === passer || mate.role === 'GK') continue;
    const d = dist(passer.x, passer.y, mate.x, mate.y);
    const ang = angleTo(passer.x, passer.y, mate.x, mate.y);
    const facingFit = Math.cos(angleGap(ang, aimAngle));
    const forward = ((mate.x - passer.x) * dir) / PITCH.w;
    let openness = 1;
    for (const opp of G.teams[1 - passer.team].players) {
      openness = Math.min(openness, dist(mate.x, mate.y, opp.x, opp.y) / 190);
    }
    const score = facingFit * 2.1 + forward * 1.15 + openness * 0.7
      - Math.abs(d - 230) / 420;
    if (score > bestScore) { bestScore = score; best = mate; }
  }
  return best;
}

function passBall(passer, aimAngle) {
  const target = choosePassTarget(passer, aimAngle);
  if (!target) return false;
  const lead = 0.32;
  const tx = target.x + target.vx * lead + G.teams[passer.team].dir * 18;
  const ty = target.y + target.vy * lead;
  const d = Math.max(40, dist(passer.x, passer.y, tx, ty));
  const speed = clamp(300 + d * 1.15, 380, 640);
  const ang = angleTo(passer.x, passer.y, tx, ty);
  passer.face = ang;
  releaseBall(passer, Math.cos(ang) * speed, Math.sin(ang) * speed, target, false);
  if (passer.team === 0) G.active = target;
  return true;
}

function shootBall(shooter, aimX, aimY, powerScale) {
  const ang = angleTo(shooter.x, shooter.y, aimX, aimY);
  const d = dist(shooter.x, shooter.y, aimX, aimY);
  const speed = clamp((560 + d * 0.55) * (powerScale || 1), 560, 940);
  shooter.face = ang;
  releaseBall(shooter, Math.cos(ang) * speed, Math.sin(ang) * speed, null, true);
  G.shake = Math.max(G.shake, 2.2);
}

function aiShoot(shooter) {
  const diff = DIFFICULTY[G.difficulty];
  const goalX = attackGoalX(shooter.team);
  const corner = Math.random() > 0.5 ? -1 : 1;
  const aimY = PITCH.cy + corner * (GOAL_HALF - 13)
    + (Math.random() * 2 - 1) * diff.shotError;
  shootBall(shooter, goalX, aimY, 0.96);
}

function tryTackle(tackler) {
  const ball = G.ball;
  if (G.mode !== 'play' || tackler.cool > 0 || tackler.stumble > 0) return false;
  const carrier = ball.owner;
  if (!carrier || carrier.team === tackler.team) return false;
  const d = dist(tackler.x, tackler.y, carrier.x, carrier.y);
  tackler.cool = 0.85;
  tackler.face = angleTo(tackler.x, tackler.y, carrier.x, carrier.y);
  if (d > 58) {
    tackler.stumble = Math.max(tackler.stumble, 0.28);
    return false;
  }
  const base = tackler.team === 0 ? 0.72 : DIFFICULTY[G.difficulty].tackle;
  const chance = clamp(base + (52 - d) / 90, 0.18, 0.92);
  if (Math.random() < chance) {
    carrier.stumble = 0.55;
    ball.owner = tackler;
    ball.lastTouch = tackler;
    ball.intended = null;
    ball.shotBy = null;
    tackler.face = angleTo(tackler.x, tackler.y, attackGoalX(tackler.team), PITCH.cy);
    placeBallAtOwner();
    addFloater(tackler.x, tackler.y - 30, 'Won it!', '#ffd98a');
    noiseBurst(0.08, 0.07, 700);
    if (tackler.team === 0) G.active = tackler;
    return true;
  }
  tackler.stumble = 0.62;
  addFloater(tackler.x, tackler.y - 30, 'Beaten!', '#ffb3a0');
  return false;
}

function switchActive() {
  if (!G.active) return;
  const ball = G.ball;
  const current = G.active;
  let best = null;
  let bestD = Infinity;
  for (const p of G.teams[0].players) {
    if (p.role === 'GK' || p === current) continue;
    const d = dist2(p.x, p.y, ball.x, ball.y);
    if (d < bestD) { bestD = d; best = p; }
  }
  if (best) {
    G.active = best;
    uiSound();
  }
}

/* ------------------------- movement & AI ------------------------- */

function steer(player, tx, ty, maxSpeed, dt, arriveRadius) {
  const dx = tx - player.x;
  const dy = ty - player.y;
  const d = Math.hypot(dx, dy);
  let wantX = 0;
  let wantY = 0;
  if (d > 3) {
    const arrive = arriveRadius || 26;
    const speed = maxSpeed * clamp(d / arrive, 0.18, 1);
    wantX = (dx / d) * speed;
    wantY = (dy / d) * speed;
  }
  const blend = clamp(dt * 7.5, 0, 1);
  player.vx = lerp(player.vx, wantX, blend);
  player.vy = lerp(player.vy, wantY, blend);
}

function integrate(player, dt) {
  if (player.stumble > 0) {
    player.vx *= Math.pow(0.02, dt);
    player.vy *= Math.pow(0.02, dt);
  }
  player.x += player.vx * dt;
  player.y += player.vy * dt;
  player.x = clamp(player.x, PITCH.x - 18, PITCH.right + 18);
  player.y = clamp(player.y, PITCH.y - 12, PITCH.bottom + 12);
  const speed = Math.hypot(player.vx, player.vy);
  if (speed > 24) {
    player.face = Math.atan2(player.vy, player.vx);
    player.runPhase += dt * speed * 0.055;
  }
  player.cool = Math.max(0, player.cool - dt);
  player.stumble = Math.max(0, player.stumble - dt);
  player.celebrate = Math.max(0, player.celebrate - dt);
}

function separatePlayers() {
  const all = [...G.teams[0].players, ...G.teams[1].players];
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      const a = all[i];
      const b = all[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const minD = PLAYER_R * 2 - 3;
      if (d > 0.01 && d < minD) {
        const push = (minD - d) / 2;
        a.x -= (dx / d) * push;
        a.y -= (dy / d) * push;
        b.x += (dx / d) * push;
        b.y += (dy / d) * push;
      }
    }
  }
}

function formationTarget(player) {
  const home = homePos(player);
  const team = G.teams[player.team];
  const ballPull = (G.ball.x - PITCH.cx) * 0.30;
  const shift = player.role === 'GK' ? ballPull * 0.12 : ballPull;
  return {
    x: clamp(home.x + shift, PITCH.x + 24, PITCH.right - 24),
    y: clamp(home.y + (G.ball.y - PITCH.cy) * 0.16, PITCH.y + 26, PITCH.bottom - 26),
  };
}

function keeperTarget(keeper) {
  const ball = G.ball;
  const lineX = ownGoalX(keeper.team);
  const dir = G.teams[keeper.team].dir;
  const ballThreat = Math.abs(ball.x - lineX) < 330;
  const out = ballThreat ? 44 : 26;
  let tx = lineX + dir * out;
  let ty = PITCH.cy + clamp((ball.y - PITCH.cy) * 0.72, -GOAL_HALF - 6, GOAL_HALF + 6);
  /* Come and claim a slow loose ball rolling into the box. */
  if (!ball.owner && Math.hypot(ball.vx, ball.vy) < 260
      && dist(keeper.x, keeper.y, ball.x, ball.y) < 150
      && Math.abs(ball.x - lineX) < 210) {
    tx = ball.x;
    ty = ball.y;
  }
  /* Rush a carrier who has broken clean through. */
  if (ball.owner && ball.owner.team !== keeper.team
      && dist(keeper.x, keeper.y, ball.owner.x, ball.owner.y) < 132) {
    tx = lerp(tx, ball.owner.x, 0.45);
    ty = lerp(ty, ball.owner.y, 0.55);
  }
  return { x: tx, y: ty };
}

function carrierThink(carrier, dt) {
  const diff = DIFFICULTY[G.difficulty];
  const goalX = attackGoalX(carrier.team);
  const dir = G.teams[carrier.team].dir;
  const goalDist = Math.abs(goalX - carrier.x);
  carrier.decide -= dt;
  let nearestOpp = Infinity;
  for (const opp of G.teams[1 - carrier.team].players) {
    if (opp.role !== 'GK') {
      nearestOpp = Math.min(nearestOpp, dist(carrier.x, carrier.y, opp.x, opp.y));
    }
  }
  if (carrier.decide <= 0) {
    carrier.decide = diff.decision * (0.75 + Math.random() * 0.6);
    if (goalDist < 315 && Math.abs(carrier.y - PITCH.cy) < 210
        && Math.random() < 0.78) {
      aiShoot(carrier);
      return;
    }
    if (nearestOpp < 74 && Math.random() < 0.72) {
      passBall(carrier, dir > 0 ? 0 : Math.PI);
      return;
    }
    if (goalDist < 430 && Math.random() < 0.22) {
      passBall(carrier, angleTo(carrier.x, carrier.y, goalX, PITCH.cy));
      return;
    }
  }
  const weave = Math.sin(G.tGlobal * 2.6 + carrier.slot * 2.1) * 74;
  const tx = carrier.x + dir * 190;
  const ty = clamp(lerp(carrier.y, PITCH.cy, 0.35) + weave * 0.35,
    PITCH.y + 40, PITCH.bottom - 40);
  steer(carrier, tx, ty, diff.carrierSpeed, dt, 90);
}

function aiPlayer(player, dt) {
  const ball = G.ball;
  const diff = DIFFICULTY[G.difficulty];
  const myTeamHasBall = ball.owner && ball.owner.team === player.team;
  const oppHasBall = ball.owner && ball.owner.team !== player.team;

  if (player.role === 'GK') {
    if (ball.owner === player) {
      player.decide -= dt;
      steer(player, player.x, PITCH.cy, 90, dt, 30);
      if (player.decide <= 0) {
        player.decide = 0.9;
        const mate = G.teams[player.team].players[3];
        const ang = angleTo(player.x, player.y, mate.x, mate.y);
        releaseBall(player, Math.cos(ang) * 560, Math.sin(ang) * 560, mate, false);
        addFloater(player.x, player.y - 34, 'Punt!', '#e6fbff');
      }
      return;
    }
    const t = keeperTarget(player);
    const speed = player.team === 1 ? 238 : 228;
    steer(player, t.x, t.y, speed, dt, 20);
    player.face = angleTo(player.x, player.y, ball.x, ball.y);
    return;
  }

  if (ball.owner === player) {
    carrierThink(player, dt);
    return;
  }

  if (ball.intended === player && !ball.owner) {
    const lead = 0.22;
    steer(player, ball.x + ball.vx * lead, ball.y + ball.vy * lead,
      player.team === 0 ? 252 : diff.pressSpeed + 18, dt, 14);
    return;
  }

  if (!ball.owner) {
    const chaser = nearestOutfield(player.team, ball.x, ball.y, null);
    if (chaser === player && !(player.team === 0 && G.active === player)) {
      steer(player, ball.x + ball.vx * 0.18, ball.y + ball.vy * 0.18,
        player.team === 0 ? 244 : diff.pressSpeed, dt, 16);
      return;
    }
  }

  if (oppHasBall) {
    const presser = nearestOutfield(player.team, ball.owner.x, ball.owner.y, null);
    if (presser === player && player.team === 1) {
      steer(player, ball.owner.x, ball.owner.y, diff.pressSpeed, dt, 18);
      if (dist(player.x, player.y, ball.owner.x, ball.owner.y) < 50) {
        tryTackle(player);
      }
      return;
    }
    if (presser === player && player.team === 0 && G.active !== player) {
      const goalSideX = lerp(ball.owner.x, ownGoalX(0), 0.24);
      steer(player, goalSideX, ball.owner.y, 218, dt, 24);
      return;
    }
    const t = formationTarget(player);
    const containX = lerp(t.x, ownGoalX(player.team), 0.16);
    steer(player, containX, t.y, diff.aiSpeed, dt, 34);
    return;
  }

  if (myTeamHasBall) {
    const t = formationTarget(player);
    const dir = G.teams[player.team].dir;
    const runAhead = player.role === 'FW' ? dir * 74 : dir * 30;
    steer(player, clamp(t.x + runAhead, PITCH.x + 26, PITCH.right - 26), t.y,
      player.team === 0 ? 216 : diff.aiSpeed, dt, 36);
    return;
  }

  const t = formationTarget(player);
  steer(player, t.x, t.y, diff.aiSpeed, dt, 36);
}

function controlActive(dt) {
  const player = G.active;
  if (!player) return;
  let ix = 0;
  let iy = 0;
  if (keys.has('a') || keys.has('arrowleft')) ix -= 1;
  if (keys.has('d') || keys.has('arrowright')) ix += 1;
  if (keys.has('w') || keys.has('arrowup')) iy -= 1;
  if (keys.has('s') || keys.has('arrowdown')) iy += 1;
  const wantsSprint = keys.has('shift') && (ix !== 0 || iy !== 0);
  const sprinting = wantsSprint && G.stamina > 0.03;
  if (sprinting) G.stamina = Math.max(0, G.stamina - dt * 0.34);
  else G.stamina = Math.min(1, G.stamina + dt * 0.16);
  if (ix === 0 && iy === 0) {
    steer(player, player.x, player.y, 0, dt, 10);
    if (G.ball.owner === player && mouse.seen) {
      player.face = angleTo(player.x, player.y, mouse.x, mouse.y);
    }
    return;
  }
  const len = Math.hypot(ix, iy);
  const speed = sprinting ? 338 : 242;
  const tx = player.x + (ix / len) * 120;
  const ty = player.y + (iy / len) * 120;
  steer(player, tx, ty, speed, dt, 60);
}

/* ------------------------- ball, goals, restarts ------------------------- */

function puffGrass(x, y, count) {
  for (let i = 0; i < count; i += 1) {
    G.particles.push({
      kind: 'grass', x, y,
      vx: (Math.random() - 0.5) * 90, vy: -20 - Math.random() * 55,
      ttl: 0.42 + Math.random() * 0.25, total: 0.67,
      size: 2 + Math.random() * 3, color: '#b9e6a2',
    });
  }
}

function burstConfetti(x, y, count) {
  const colors = ['#ffb84d', '#e8542f', '#1d9e94', '#ffd98a', '#f6ecd8', '#8b5cf6'];
  for (let i = 0; i < count; i += 1) {
    const ang = Math.random() * Math.PI * 2;
    const speed = 70 + Math.random() * 330;
    G.particles.push({
      kind: 'confetti', x, y,
      vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed - 150,
      ttl: 1.1 + Math.random() * 1.15, total: 2.25,
      size: 3.5 + Math.random() * 5,
      color: colors[Math.floor(Math.random() * colors.length)],
      spin: Math.random() * Math.PI * 2,
    });
  }
}

function updateParticles(dt) {
  for (const p of G.particles) {
    p.ttl -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.kind === 'confetti') {
      p.vy += 330 * dt;
      p.vx *= Math.pow(0.35, dt);
      p.spin += dt * 9;
    } else {
      p.vy += 260 * dt;
    }
  }
  G.particles = G.particles.filter((p) => p.ttl > 0);
  for (const f of G.floaters) {
    f.ttl -= dt;
    f.y -= dt * 34;
  }
  G.floaters = G.floaters.filter((f) => f.ttl > 0);
}

function onGoal(scoringTeam) {
  G.score[scoringTeam] += 1;
  G.lastScorer = scoringTeam;
  const minute = Math.max(1, Math.ceil(G.clock));
  G.goalsLog.push(`${G.teams[scoringTeam].short} ${minute}'`);
  G.mode = 'goal';
  G.stateTimer = 2.6;
  G.ball.owner = null;
  G.ball.vx *= 0.22;
  G.ball.vy *= 0.22;
  const scorer = G.ball.shotBy || G.ball.lastTouch;
  if (scorer) scorer.celebrate = 2.4;
  for (const p of G.teams[scoringTeam].players) {
    if (p.role !== 'GK') p.celebrate = Math.max(p.celebrate, 1.7);
  }
  setBanner('GOAL!', `${G.teams[scoringTeam].name} score — `
    + `${G.score[0]} : ${G.score[1]}`, 2.6);
  burstConfetti(G.ball.x, G.ball.y, 110);
  burstConfetti(PITCH.cx, PITCH.cy - 120, 55);
  G.shake = Math.max(G.shake, 5);
  goalSound();
}

function restartWithBall(teamIndex, x, y, label) {
  const ball = G.ball;
  const taker = nearestOutfield(teamIndex, x, y, null);
  taker.x = clamp(x, PITCH.x + 22, PITCH.right - 22);
  taker.y = clamp(y, PITCH.y + 22, PITCH.bottom - 22);
  taker.vx = 0;
  taker.vy = 0;
  taker.face = angleTo(taker.x, taker.y, attackGoalX(teamIndex), PITCH.cy);
  ball.owner = taker;
  ball.lastTouch = taker;
  ball.intended = null;
  ball.shotBy = null;
  ball.vx = 0;
  ball.vy = 0;
  ball.trail.length = 0;
  placeBallAtOwner();
  if (teamIndex === 0) G.active = taker;
  addFloater(taker.x, taker.y - 36, label, '#fff3d6');
  whistle(1);
}

function handleOutOfBounds() {
  const ball = G.ball;
  const lastTeam = ball.lastTouch ? ball.lastTouch.team : 0;
  const other = 1 - lastTeam;
  if (ball.y < PITCH.y - BALL_R || ball.y > PITCH.bottom + BALL_R) {
    const edgeY = ball.y < PITCH.cy ? PITCH.y + 16 : PITCH.bottom - 16;
    restartWithBall(other, clamp(ball.x, PITCH.x + 40, PITCH.right - 40),
      edgeY, 'Throw-in');
    return true;
  }
  if (ball.x < PITCH.x - BALL_R || ball.x > PITCH.right + BALL_R) {
    const atRight = ball.x > PITCH.cx;
    const defendingTeam = G.teams[0].dir > 0
      ? (atRight ? 1 : 0)
      : (atRight ? 0 : 1);
    const lineX = atRight ? PITCH.right : PITCH.x;
    if (lastTeam === defendingTeam) {
      const cornerY = ball.y < PITCH.cy ? PITCH.y + 18 : PITCH.bottom - 18;
      restartWithBall(other, lineX + (atRight ? -20 : 20), cornerY, 'Corner!');
    } else {
      const gk = G.teams[defendingTeam].players[0];
      gk.x = lineX + G.teams[defendingTeam].dir * 52;
      gk.y = PITCH.cy;
      ball.owner = gk;
      ball.lastTouch = gk;
      ball.intended = null;
      ball.shotBy = null;
      ball.vx = 0;
      ball.vy = 0;
      gk.face = angleTo(gk.x, gk.y, PITCH.cx, PITCH.cy);
      gk.decide = 0.75;
      placeBallAtOwner();
      addFloater(gk.x, gk.y - 38, 'Goal kick', '#e6fbff');
      whistle(1);
    }
    return true;
  }
  return false;
}

function tryCapture(player) {
  const ball = G.ball;
  if (ball.owner || ball.captureLock > 0) return false;
  if (player === ball.lastTouch && ball.captureLock > -0.12) return false;
  const d = dist(player.x, player.y, ball.x, ball.y);
  const speed = Math.hypot(ball.vx, ball.vy);
  const reach = player.role === 'GK' ? 34 : PLAYER_R + BALL_R + 5;

  if (player.role === 'GK' && d < reach + 8) {
    const headingToGoal = Math.sign(ball.vx) === -G.teams[player.team].dir
      && Math.abs(ball.y - PITCH.cy) < GOAL_HALF + 26;
    if (ball.shotBy && ball.shotBy.team !== player.team && headingToGoal
        && speed > 330) {
      const skill = player.team === 1 ? DIFFICULTY[G.difficulty].keeper : 0.66;
      const closeness = clamp(1 - d / (reach + 10), 0, 1);
      if (Math.random() < skill * (0.45 + closeness * 0.75)) {
        if (Math.random() < 0.42) {
          ball.owner = player;
          ball.lastTouch = player;
          ball.intended = null;
          ball.shotBy = null;
          ball.vx = 0;
          ball.vy = 0;
          player.decide = 0.85;
          player.face = angleTo(player.x, player.y, PITCH.cx, PITCH.cy);
          placeBallAtOwner();
          addFloater(player.x, player.y - 40, 'Caught it!', '#ffd98a');
        } else {
          const side = ball.y < PITCH.cy ? -1 : 1;
          ball.vx = G.teams[player.team].dir * (190 + Math.random() * 130);
          ball.vy = side * (240 + Math.random() * 150);
          ball.shotBy = null;
          ball.intended = null;
          ball.lastTouch = player;
          ball.captureLock = 0.22;
          addFloater(player.x, player.y - 40, 'Saved!', '#ffd98a');
          burstConfetti(player.x, player.y, 12);
        }
        noiseBurst(0.12, 0.10, 800);
        return true;
      }
      return false;   // beaten: the shot carries on into the net
    }
    if (speed < 420 && d < reach) {
      ball.owner = player;
      ball.lastTouch = player;
      ball.intended = null;
      ball.shotBy = null;
      ball.vx = 0;
      ball.vy = 0;
      player.decide = 0.8;
      placeBallAtOwner();
      return true;
    }
    return false;
  }

  if (d >= reach) return false;
  const isIntended = ball.intended === player;
  if (speed > 470 && !isIntended) {
    /* A driven shot or clearance deflects off an outfield body. */
    const ang = angleTo(player.x, player.y, ball.x, ball.y);
    ball.vx = Math.cos(ang) * speed * 0.38;
    ball.vy = Math.sin(ang) * speed * 0.38;
    ball.shotBy = null;
    ball.lastTouch = player;
    ball.captureLock = 0.18;
    addFloater(player.x, player.y - 32, 'Blocked!', '#e6fbff');
    noiseBurst(0.08, 0.08, 650);
    return true;
  }
  if (speed > 660 && isIntended && Math.random() < 0.4) return false;
  ball.owner = player;
  ball.lastTouch = player;
  ball.intended = null;
  ball.shotBy = null;
  ball.vx = 0;
  ball.vy = 0;
  player.face = angleTo(player.x, player.y, attackGoalX(player.team), PITCH.cy);
  placeBallAtOwner();
  if (player.team === 0) G.active = player;
  puffGrass(player.x, player.y + 12, 3);
  return true;
}

function updateBall(dt) {
  const ball = G.ball;
  ball.captureLock -= dt;
  if (ball.owner) {
    placeBallAtOwner();
    ball.spin += dt * Math.hypot(ball.owner.vx, ball.owner.vy) * 0.03;
    ball.trail.length = 0;
    return;
  }
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  const friction = Math.pow(0.42, dt);
  ball.vx *= friction;
  ball.vy *= friction;
  if (Math.hypot(ball.vx, ball.vy) < 14) { ball.vx = 0; ball.vy = 0; }
  ball.spin += dt * Math.hypot(ball.vx, ball.vy) * 0.045;
  ball.trail.unshift({ x: ball.x, y: ball.y });
  if (ball.trail.length > 14) ball.trail.pop();

  /* Posts: two small circles at each end of the goal mouth. */
  for (const lineX of [PITCH.x, PITCH.right]) {
    for (const side of [-1, 1]) {
      const px = lineX;
      const py = PITCH.cy + side * GOAL_HALF;
      const d = dist(ball.x, ball.y, px, py);
      if (d < BALL_R + 5 && d > 0.01) {
        const nx = (ball.x - px) / d;
        const ny = (ball.y - py) / d;
        const dot = ball.vx * nx + ball.vy * ny;
        if (dot < 0) {
          ball.vx -= 1.72 * dot * nx;
          ball.vy -= 1.72 * dot * ny;
          ball.x = px + nx * (BALL_R + 6);
          ball.y = py + ny * (BALL_R + 6);
          addFloater(px, py - 24, 'Off the post!', '#ffd98a');
          postSound();
          G.shake = Math.max(G.shake, 3);
        }
      }
    }
  }

  /* Goal: fully across a line, inside the mouth. */
  const inMouth = Math.abs(ball.y - PITCH.cy) < GOAL_HALF - 4;
  if (inMouth && ball.x > PITCH.right + BALL_R) {
    onGoal(G.teams[0].dir > 0 ? 0 : 1);
    return;
  }
  if (inMouth && ball.x < PITCH.x - BALL_R) {
    onGoal(G.teams[0].dir > 0 ? 1 : 0);
    return;
  }
  if (handleOutOfBounds()) return;

  const everyone = [...G.teams[1].players, ...G.teams[0].players];
  everyone.sort((a, b) => dist2(a.x, a.y, ball.x, ball.y)
    - dist2(b.x, b.y, ball.x, ball.y));
  for (const player of everyone) {
    if (tryCapture(player)) break;
  }
}

/* ------------------------- match flow ------------------------- */

function updatePlay(dt) {
  G.clock += dt;
  if (G.half === 1 && G.clock >= HALF_MINUTES) {
    G.clock = HALF_MINUTES;
    G.mode = 'halftime';
    G.stateTimer = 2.8;
    setBanner('HALF TIME', `${G.teams[0].name} ${G.score[0]} : ${G.score[1]} `
      + `${G.teams[1].name}`, 2.8);
    whistle(2);
    return;
  }
  if (G.clock >= MATCH_MINUTES) {
    G.clock = MATCH_MINUTES;
    finishMatch();
    return;
  }
  controlActive(dt);
  for (const team of G.teams) {
    for (const player of team.players) {
      if (player !== G.active) aiPlayer(player, dt);
    }
  }
  for (const team of G.teams) {
    for (const player of team.players) integrate(player, dt);
  }
  separatePlayers();
  updateBall(dt);
}

function update(dt) {
  G.tGlobal += dt;
  updateParticles(dt);
  if (G.banner) {
    G.banner.ttl -= dt;
    if (G.banner.ttl <= 0) G.banner = null;
  }
  G.shake = Math.max(0, G.shake - dt * 14);

  if (G.mode === 'play') {
    updatePlay(dt);
    return;
  }
  if (G.mode === 'kickoff') {
    G.stateTimer -= dt;
    placeBallAtOwner();
    if (G.stateTimer <= 0) {
      G.mode = 'play';
      setBanner('', '', 0);
      G.banner = null;
    }
    return;
  }
  if (G.mode === 'goal') {
    G.stateTimer -= dt;
    for (const team of G.teams) {
      for (const p of team.players) {
        if (p.celebrate > 0) {
          p.runPhase += dt * 10;
          p.celebrate -= dt;
        }
      }
    }
    if (!G.ball.owner) {
      G.ball.x += G.ball.vx * dt;
      G.ball.y += G.ball.vy * dt;
      G.ball.vx *= Math.pow(0.1, dt);
      G.ball.vy *= Math.pow(0.1, dt);
      G.ball.x = clamp(G.ball.x, PITCH.x - GOAL_DEPTH + 8, PITCH.right + GOAL_DEPTH - 8);
    }
    if (G.stateTimer <= 0) {
      if (G.clock >= MATCH_MINUTES) { finishMatch(); return; }
      if (G.half === 1 && G.clock >= HALF_MINUTES) {
        G.mode = 'halftime';
        G.stateTimer = 2.4;
        setBanner('HALF TIME', `${G.score[0]} : ${G.score[1]} at the break`, 2.4);
        whistle(2);
        return;
      }
      resetPositions(1 - G.lastScorer);
      G.mode = 'kickoff';
      G.stateTimer = 1.0;
      setBanner('KICK OFF', `${G.teams[1 - G.lastScorer].name} restart`, 1.0);
      whistle(1);
    }
    return;
  }
  if (G.mode === 'halftime') {
    G.stateTimer -= dt;
    if (G.stateTimer <= 0) beginSecondHalf();
    return;
  }
  /* menu / fulltime / paused: gentle idle only */
  if (G.mode === 'menu' && G.ball && !G.ball.owner) {
    G.ball.x = PITCH.cx;
    G.ball.y = PITCH.cy;
  }
}

/* ------------------------- rendering ------------------------- */

function roundedRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawSkyAndStands() {
  const sky = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  sky.addColorStop(0, '#141d3d');
  sky.addColorStop(0.24, '#1b2a52');
  sky.addColorStop(1, '#0a0f20');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  /* distant rooftops */
  ctx.fillStyle = '#101830';
  const roofs = [0, 150, 330, 520, 720, 900, 1080];
  roofs.forEach((x, i) => {
    const h = 34 + ((i * 37) % 26);
    ctx.fillRect(x, 64 - h, 190, h + 8);
    ctx.beginPath();
    ctx.moveTo(x - 8, 64 - h);
    ctx.lineTo(x + 95, 38 - h);
    ctx.lineTo(x + 198, 64 - h);
    ctx.closePath();
    ctx.fill();
  });
  ctx.fillStyle = 'rgba(255, 214, 140, 0.85)';
  for (let i = 0; i < 46; i += 1) {
    const x = 24 + ((i * 173) % 1230);
    const y = 18 + ((i * 41) % 34);
    ctx.fillRect(x, y, 4, 5);
  }

  /* stands */
  ctx.fillStyle = '#232c52';
  ctx.fillRect(0, 58, VIEW_W, 56);
  ctx.fillStyle = '#1b2344';
  ctx.fillRect(0, 606, VIEW_W, 78);
  ctx.fillStyle = 'rgba(255, 217, 138, 0.16)';
  ctx.fillRect(0, 58, VIEW_W, 3);
  ctx.fillRect(0, 606, VIEW_W, 3);
  const excitement = G.mode === 'goal' || G.mode === 'fulltime' ? 3.2 : 1;
  for (const fan of CROWD) {
    const bounce = Math.abs(Math.sin(G.tGlobal * 3.1 * excitement + fan.phase))
      * (G.mode === 'goal' ? 4.5 : 1.4);
    ctx.fillStyle = `hsl(${fan.hue} 55% ${52 + (fan.phase % 1) * 18}%)`;
    ctx.beginPath();
    ctx.arc(fan.x, fan.y - bounce, fan.r, 0, Math.PI * 2);
    ctx.fill();
  }

  /* floodlight glow from the four corners */
  for (const [lx, ly] of [[70, 96], [VIEW_W - 70, 96], [70, 640], [VIEW_W - 70, 640]]) {
    const glow = ctx.createRadialGradient(lx, ly, 4, lx, ly, 330);
    glow.addColorStop(0, 'rgba(255, 240, 200, 0.30)');
    glow.addColorStop(1, 'rgba(255, 240, 200, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(lx - 330, ly - 330, 660, 660);
    ctx.fillStyle = '#ffeec2';
    ctx.beginPath();
    ctx.arc(lx, ly, 7, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawLanternStrings() {
  for (let row = 0; row < 2; row += 1) {
    const yBase = row === 0 ? 8 : 34;
    const sag = row === 0 ? 30 : 24;
    ctx.strokeStyle = 'rgba(20, 16, 10, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= 40; i += 1) {
      const t = i / 40;
      const x = t * VIEW_W;
      const y = yBase + Math.sin(t * Math.PI) * sag;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    for (const lantern of LANTERNS) {
      if (lantern.row !== row) continue;
      const sway = Math.sin(G.tGlobal * 1.4 + lantern.phase) * 3;
      const x = lantern.t * VIEW_W + sway;
      const y = yBase + Math.sin(lantern.t * Math.PI) * sag + 13;
      const flicker = 0.86 + Math.sin(G.tGlobal * 5 + lantern.phase * 3) * 0.14;
      const halo = ctx.createRadialGradient(x, y, 2, x, y, 30);
      halo.addColorStop(0, lantern.warm
        ? `rgba(255, 184, 77, ${0.5 * flicker})`
        : `rgba(64, 224, 208, ${0.38 * flicker})`);
      halo.addColorStop(1, 'rgba(255, 184, 77, 0)');
      ctx.fillStyle = halo;
      ctx.fillRect(x - 30, y - 30, 60, 60);
      ctx.fillStyle = lantern.warm ? '#ffb84d' : '#3fd8c8';
      ctx.beginPath();
      ctx.ellipse(x, y, 8, 10.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = lantern.warm ? '#ffe3ae' : '#c8fff8';
      ctx.beginPath();
      ctx.ellipse(x, y, 4.4, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(90, 40, 10, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(x, y, 8, 10.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function drawGoal(lineX, outward) {
  const top = PITCH.cy - GOAL_HALF;
  const gx = outward < 0 ? lineX - GOAL_DEPTH : lineX;
  ctx.fillStyle = 'rgba(240, 248, 255, 0.14)';
  ctx.fillRect(gx, top, GOAL_DEPTH, GOAL_HALF * 2);
  ctx.strokeStyle = 'rgba(240, 248, 255, 0.4)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i += 1) {
    ctx.beginPath();
    ctx.moveTo(gx + (GOAL_DEPTH / 4) * i, top);
    ctx.lineTo(gx + (GOAL_DEPTH / 4) * i, top + GOAL_HALF * 2);
    ctx.stroke();
  }
  for (let i = 1; i < 7; i += 1) {
    ctx.beginPath();
    ctx.moveTo(gx, top + (GOAL_HALF * 2 / 7) * i);
    ctx.lineTo(gx + GOAL_DEPTH, top + (GOAL_HALF * 2 / 7) * i);
    ctx.stroke();
  }
  ctx.strokeStyle = '#f6fbff';
  ctx.lineWidth = 4;
  ctx.strokeRect(gx, top, GOAL_DEPTH, GOAL_HALF * 2);
  ctx.fillStyle = '#ffffff';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(lineX, PITCH.cy + side * GOAL_HALF, 5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawPitch() {
  /* apron */
  ctx.fillStyle = '#14532f';
  roundedRect(PITCH.x - 44, PITCH.y - 14, PITCH.w + 88, PITCH.h + 28, 18);
  ctx.fill();

  /* mowing stripes */
  const stripes = 12;
  for (let i = 0; i < stripes; i += 1) {
    ctx.fillStyle = i % 2 === 0 ? '#1e7a43' : '#1a6c3a';
    ctx.fillRect(PITCH.x + (PITCH.w / stripes) * i, PITCH.y,
      PITCH.w / stripes + 1, PITCH.h);
  }
  const sheen = ctx.createLinearGradient(PITCH.x, PITCH.y, PITCH.right, PITCH.bottom);
  sheen.addColorStop(0, 'rgba(255, 244, 200, 0.10)');
  sheen.addColorStop(0.5, 'rgba(255, 244, 200, 0)');
  sheen.addColorStop(1, 'rgba(6, 30, 18, 0.18)');
  ctx.fillStyle = sheen;
  ctx.fillRect(PITCH.x, PITCH.y, PITCH.w, PITCH.h);

  /* speckled grass texture, fixed pattern */
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  for (let i = 0; i < 240; i += 1) {
    const x = PITCH.x + ((i * 389) % PITCH.w);
    const y = PITCH.y + ((i * 211) % PITCH.h);
    ctx.fillRect(x, y, 5, 1.6);
  }

  drawGoal(PITCH.x, -1);
  drawGoal(PITCH.right, 1);

  ctx.strokeStyle = 'rgba(250, 255, 250, 0.92)';
  ctx.lineWidth = 3;
  ctx.strokeRect(PITCH.x, PITCH.y, PITCH.w, PITCH.h);
  ctx.beginPath();
  ctx.moveTo(PITCH.cx, PITCH.y);
  ctx.lineTo(PITCH.cx, PITCH.bottom);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(PITCH.cx, PITCH.cy, 74, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#fafffa';
  ctx.beginPath();
  ctx.arc(PITCH.cx, PITCH.cy, 4.5, 0, Math.PI * 2);
  ctx.fill();

  for (const side of [-1, 1]) {
    const lineX = side < 0 ? PITCH.x : PITCH.right;
    const boxW = 138;
    const boxH = 252;
    const boxX = side < 0 ? lineX : lineX - boxW;
    ctx.strokeRect(boxX, PITCH.cy - boxH / 2, boxW, boxH);
    const sixW = 54;
    const sixH = 142;
    const sixX = side < 0 ? lineX : lineX - sixW;
    ctx.strokeRect(sixX, PITCH.cy - sixH / 2, sixW, sixH);
    const spotX = lineX - side * 96;
    ctx.beginPath();
    ctx.arc(spotX, PITCH.cy, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(spotX, PITCH.cy, 58,
      side < 0 ? -0.93 : Math.PI - 0.93,
      side < 0 ? 0.93 : Math.PI + 0.93);
    ctx.stroke();
  }

  /* corner arcs */
  const corners = [
    [PITCH.x, PITCH.y, 0], [PITCH.right, PITCH.y, Math.PI / 2],
    [PITCH.right, PITCH.bottom, Math.PI], [PITCH.x, PITCH.bottom, Math.PI * 1.5],
  ];
  for (const [cx, cy, start] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, 15, start, start + Math.PI / 2);
    ctx.stroke();
  }
}

function drawPlayer(player) {
  const team = G.teams[player.team];
  const speed = Math.hypot(player.vx, player.vy);
  const bob = player.celebrate > 0
    ? Math.abs(Math.sin(G.tGlobal * 11 + player.slot)) * 9
    : (speed > 30 ? Math.abs(Math.sin(player.runPhase)) * 2.4 : 0);
  const x = player.x;
  const y = player.y - bob;

  /* shadow */
  ctx.fillStyle = 'rgba(4, 26, 14, 0.38)';
  ctx.beginPath();
  ctx.ellipse(player.x + 3, player.y + 15, 15, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();

  /* active marker */
  if (player === G.active && (G.mode === 'play' || G.mode === 'kickoff')) {
    const pulse = 1 + Math.sin(G.tGlobal * 6) * 0.08;
    ctx.strokeStyle = '#ffd98a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(player.x, player.y + 13, 21 * pulse, 8 * pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ffd98a';
    ctx.beginPath();
    ctx.moveTo(player.x - 7, y - 42);
    ctx.lineTo(player.x + 7, y - 42);
    ctx.lineTo(player.x, y - 32);
    ctx.closePath();
    ctx.fill();
  }

  const stride = speed > 30 ? Math.sin(player.runPhase) * 8 : 0;
  const fx = Math.cos(player.face);
  const fy = Math.sin(player.face);
  const px = -fy;
  const py = fx;

  /* legs and boots */
  ctx.strokeStyle = player.skin;
  ctx.lineWidth = 5.5;
  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    const hipX = x + px * side * 6;
    const hipY = y + 7 + py * side * 6;
    const footX = hipX + fx * stride * side + px * side * 3;
    const footY = hipY + 11 + fy * stride * side;
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.lineTo(footX, footY);
    ctx.stroke();
    ctx.fillStyle = '#191919';
    ctx.beginPath();
    ctx.ellipse(footX + fx * 3, footY + fy * 3, 5, 3.2, player.face, 0, Math.PI * 2);
    ctx.fill();
  }

  /* arms */
  ctx.strokeStyle = player.role === 'GK' ? team.keeperShirt : team.shirtDark;
  ctx.lineWidth = 5;
  const armSwing = player.celebrate > 0 ? -13 : -stride * 0.7;
  for (const side of [-1, 1]) {
    const shoulderX = x + px * side * 12;
    const shoulderY = y - 3 + py * side * 12;
    const handX = shoulderX + fx * armSwing + px * side * 5;
    const handY = shoulderY + (player.celebrate > 0 ? -13 : 9) + fy * armSwing;
    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    ctx.lineTo(handX, handY);
    ctx.stroke();
    ctx.fillStyle = player.skin;
    ctx.beginPath();
    ctx.arc(handX, handY, 3.4, 0, Math.PI * 2);
    ctx.fill();
  }

  /* shorts */
  ctx.fillStyle = team.shorts;
  ctx.beginPath();
  ctx.ellipse(x, y + 7, 12.5, 8.5, 0, 0, Math.PI * 2);
  ctx.fill();

  /* shirt */
  const shirt = player.role === 'GK' ? team.keeperShirt : team.shirt;
  ctx.fillStyle = shirt;
  ctx.beginPath();
  ctx.ellipse(x, y - 3, 15.5, 14.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(20, 12, 6, 0.35)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  /* sash stripe, clipped to the shirt */
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(x, y - 3, 15.5, 14.5, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = player.role === 'GK' ? '#2a1a05' : team.stripe;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(x - 17, y + 8);
  ctx.lineTo(x + 17, y - 15);
  ctx.stroke();
  ctx.restore();

  /* head */
  ctx.fillStyle = player.skin;
  ctx.beginPath();
  ctx.arc(x + fx * 2.5, y - 15 + fy * 2.5, 8.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = player.hair;
  ctx.beginPath();
  ctx.arc(x + fx * 0.5, y - 17.5 + fy * 0.5, 8.2, Math.PI * 0.95, Math.PI * 2.05);
  ctx.fill();

  /* shirt number */
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.font = '800 10px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(player.num), x, y - 1);

  if (player.stumble > 0.25) {
    ctx.fillStyle = '#ffd98a';
    ctx.font = '800 13px "Trebuchet MS", sans-serif';
    ctx.fillText('*', x + 13, y - 24);
    ctx.fillText('*', x - 13, y - 20);
  }
}

function drawBall() {
  const ball = G.ball;
  for (let i = ball.trail.length - 1; i >= 0; i -= 1) {
    const t = ball.trail[i];
    ctx.fillStyle = `rgba(255, 240, 200, ${0.16 * (1 - i / ball.trail.length)})`;
    ctx.beginPath();
    ctx.arc(t.x, t.y, BALL_R * (1 - i / (ball.trail.length + 4)), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(4, 26, 14, 0.4)';
  ctx.beginPath();
  ctx.ellipse(ball.x + 3, ball.y + 8, 9.5, 3.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fdfdf8';
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30, 30, 40, 0.45)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = '#23232e';
  for (let i = 0; i < 5; i += 1) {
    const ang = ball.spin + (i / 5) * Math.PI * 2;
    const px = ball.x + Math.cos(ang) * 5.4;
    const py = ball.y + Math.sin(ang) * 5.4;
    ctx.beginPath();
    ctx.arc(px, py, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, 2.8, 0, Math.PI * 2);
  ctx.fill();
}

function drawAimGuide() {
  if (G.mode !== 'play' || !G.ball.owner || G.ball.owner !== G.active) return;
  if (!mouse.seen) return;
  const from = G.active;
  const d = dist(from.x, from.y, mouse.x, mouse.y);
  const len = clamp(d, 42, 230);
  const ang = angleTo(from.x, from.y, mouse.x, mouse.y);
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 217, 138, 0.85)';
  ctx.lineWidth = 3;
  ctx.setLineDash([8, 8]);
  ctx.lineDashOffset = -G.tGlobal * 42;
  ctx.beginPath();
  ctx.moveTo(from.x + Math.cos(ang) * 24, from.y + Math.sin(ang) * 24);
  ctx.lineTo(from.x + Math.cos(ang) * len, from.y + Math.sin(ang) * len);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = '#ffd98a';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(mouse.x, mouse.y, 11, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(mouse.x - 16, mouse.y);
  ctx.lineTo(mouse.x - 6, mouse.y);
  ctx.moveTo(mouse.x + 6, mouse.y);
  ctx.lineTo(mouse.x + 16, mouse.y);
  ctx.moveTo(mouse.x, mouse.y - 16);
  ctx.lineTo(mouse.x, mouse.y - 6);
  ctx.moveTo(mouse.x, mouse.y + 6);
  ctx.lineTo(mouse.x, mouse.y + 16);
  ctx.stroke();
  ctx.restore();
}

function drawParticles() {
  for (const p of G.particles) {
    const alpha = clamp(p.ttl / (p.total || 1), 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.color;
    if (p.kind === 'confetti') {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin || 0);
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const f of G.floaters) {
    ctx.globalAlpha = clamp(f.ttl / 0.7, 0, 1);
    ctx.font = '800 19px "Trebuchet MS", sans-serif';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(10, 18, 10, 0.75)';
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
}

const DIFF_BUTTONS = [
  { key: 'easy', label: 'Easy', x: 406, y: 438, w: 138, h: 46 },
  { key: 'normal', label: 'Normal', x: 571, y: 438, w: 138, h: 46 },
  { key: 'hard', label: 'Hard', x: 736, y: 438, w: 138, h: 46 },
];
const START_BUTTON = { x: 505, y: 506, w: 270, h: 58 };
const AGAIN_BUTTON = { x: 505, y: 540, w: 270, h: 56 };

function drawButton(rect, label, selected, primary) {
  ctx.fillStyle = primary ? '#e8542f' : (selected ? '#ffb84d' : 'rgba(22, 32, 62, 0.92)');
  roundedRect(rect.x, rect.y, rect.w, rect.h, 14);
  ctx.fill();
  ctx.strokeStyle = selected || primary ? '#ffe3ae' : 'rgba(255, 217, 138, 0.45)';
  ctx.lineWidth = selected || primary ? 3 : 1.6;
  ctx.stroke();
  ctx.fillStyle = primary ? '#fff7e8' : (selected ? '#2a1a05' : '#f6ecd8');
  ctx.font = `800 ${primary ? 25 : 20}px "Trebuchet MS", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 1);
}

function drawHud() {
  if (G.mode === 'menu') return;
  /* scoreboard */
  const w = 470;
  const x = PITCH.cx - w / 2;
  const y = 66;
  ctx.fillStyle = 'rgba(10, 16, 34, 0.88)';
  roundedRect(x, y, w, 44, 13);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 217, 138, 0.5)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = G.teams[0].shirt;
  roundedRect(x + 14, y + 11, 22, 22, 6);
  ctx.fill();
  ctx.fillStyle = G.teams[1].shirt;
  roundedRect(x + w - 36, y + 11, 22, 22, 6);
  ctx.fill();
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f6ecd8';
  ctx.font = '800 21px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('EMB', x + 44, y + 23);
  ctx.textAlign = 'right';
  ctx.fillText('TID', x + w - 44, y + 23);
  ctx.textAlign = 'center';
  ctx.font = '900 27px "Trebuchet MS", sans-serif';
  ctx.fillText(`${G.score[0]} : ${G.score[1]}`, PITCH.cx - 42, y + 23);
  const minute = Math.floor(G.clock);
  ctx.fillStyle = '#ffd98a';
  ctx.font = '800 22px "Trebuchet MS", sans-serif';
  ctx.fillText(`${minute}'`, PITCH.cx + 48, y + 23);
  ctx.fillStyle = '#c9b896';
  ctx.font = '700 14px "Trebuchet MS", sans-serif';
  ctx.fillText(G.half === 1 ? '1st half' : '2nd half', PITCH.cx + 112, y + 23);

  /* stamina + who you control */
  const sx = 26;
  const sy = VIEW_H - 42;
  ctx.fillStyle = 'rgba(10, 16, 34, 0.78)';
  roundedRect(sx - 8, sy - 24, 252, 52, 11);
  ctx.fill();
  ctx.fillStyle = '#f6ecd8';
  ctx.font = '700 14px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'left';
  const who = G.active ? `You: #${G.active.num} ${G.active.role}` : 'You';
  ctx.fillText(`${who}   ${DIFFICULTY[G.difficulty].label}${G.muted ? '   muted' : ''}`,
    sx, sy - 10);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  roundedRect(sx, sy + 2, 220, 10, 5);
  ctx.fill();
  ctx.fillStyle = G.stamina > 0.3 ? '#ffb84d' : '#e8542f';
  roundedRect(sx, sy + 2, Math.max(8, 220 * G.stamina), 10, 5);
  ctx.fill();

  ctx.fillStyle = 'rgba(246, 236, 216, 0.82)';
  ctx.font = '600 13.5px "Trebuchet MS", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Space pass · click shoot · Q switch · X tackle · P pause',
    VIEW_W - 24, VIEW_H - 22);
}

function drawBanner() {
  if (!G.banner || !G.banner.title) return;
  const fade = clamp(Math.min(G.banner.ttl / 0.35,
    (G.banner.total - G.banner.ttl) / 0.22 + 0.15), 0, 1);
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.fillStyle = 'rgba(10, 16, 34, 0.72)';
  roundedRect(PITCH.cx - 330, 238, 660, 128, 20);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 217, 138, 0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd98a';
  ctx.font = '900 58px "Trebuchet MS", sans-serif';
  ctx.fillText(G.banner.title, PITCH.cx, 284);
  ctx.fillStyle = '#f6ecd8';
  ctx.font = '700 21px "Trebuchet MS", sans-serif';
  ctx.fillText(G.banner.sub, PITCH.cx, 332);
  ctx.restore();
}

function drawMenu() {
  ctx.fillStyle = 'rgba(7, 11, 26, 0.62)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd98a';
  ctx.font = '900 66px "Trebuchet MS", sans-serif';
  ctx.fillText('LANTERN LEAGUE', PITCH.cx, 150);
  ctx.fillStyle = '#f6ecd8';
  ctx.font = '800 30px "Trebuchet MS", sans-serif';
  ctx.fillText('S O C C E R', PITCH.cx, 198);
  ctx.font = '600 20px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#e8dcc0';
  ctx.fillText('Ember Foxes vs Tide Herons — six-a-side under the festival lights',
    PITCH.cx, 240);
  ctx.fillText('Two halves, ninety minutes on the clock, sides swap at half time.',
    PITCH.cx, 270);

  ctx.font = '800 18px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#ffd98a';
  ctx.fillText('DIFFICULTY  (keys 1 / 2 / 3)', PITCH.cx, 414);
  for (const btn of DIFF_BUTTONS) {
    drawButton(btn, btn.label, G.difficulty === btn.key, false);
  }
  drawButton(START_BUTTON, 'KICK OFF', false, true);

  ctx.fillStyle = 'rgba(10, 16, 34, 0.82)';
  roundedRect(286, 588, 708, 92, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 217, 138, 0.35)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = '#f6ecd8';
  ctx.font = '600 17px "Trebuchet MS", sans-serif';
  ctx.fillText('WASD / arrows move · Shift sprint · Space pass · mouse aim + click shoot',
    PITCH.cx, 616);
  ctx.fillText('Q switch player · X tackle · P pause · R restart · M mute',
    PITCH.cx, 648);
}

function drawFulltime() {
  ctx.fillStyle = 'rgba(7, 11, 26, 0.58)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.fillStyle = 'rgba(12, 20, 42, 0.94)';
  roundedRect(340, 128, 600, 462, 24);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 217, 138, 0.65)';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd98a';
  ctx.font = '900 48px "Trebuchet MS", sans-serif';
  ctx.fillText('FULL TIME', PITCH.cx, 182);
  const verdict = G.score[0] > G.score[1]
    ? 'Ember Foxes win the lanterns!'
    : G.score[0] < G.score[1]
      ? 'Tide Herons take it tonight'
      : 'Honours shared under the lights';
  ctx.fillStyle = '#f6ecd8';
  ctx.font = '800 25px "Trebuchet MS", sans-serif';
  ctx.fillText(verdict, PITCH.cx, 232);
  ctx.font = '900 76px "Trebuchet MS", sans-serif';
  ctx.fillText(`${G.score[0]} : ${G.score[1]}`, PITCH.cx, 312);
  ctx.font = '700 21px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#e8dcc0';
  ctx.fillText('Ember Foxes        Tide Herons', PITCH.cx, 366);
  ctx.font = '600 18px "Trebuchet MS", sans-serif';
  ctx.fillStyle = '#c9b896';
  const log = G.goalsLog.length ? G.goalsLog.join('   ·   ') : 'No goals — a keeper\'s night';
  ctx.fillText(log, PITCH.cx, 412);
  ctx.fillText(`${DIFFICULTY[G.difficulty].label} difficulty · press R for a rematch`,
    PITCH.cx, 452);
  drawButton(AGAIN_BUTTON, 'PLAY AGAIN', false, true);
}

function drawPaused() {
  ctx.fillStyle = 'rgba(7, 11, 26, 0.55)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd98a';
  ctx.font = '900 54px "Trebuchet MS", sans-serif';
  ctx.fillText('PAUSED', PITCH.cx, 320);
  ctx.fillStyle = '#f6ecd8';
  ctx.font = '700 21px "Trebuchet MS", sans-serif';
  ctx.fillText('Press P to play on · R to restart the match', PITCH.cx, 376);
}

function render() {
  ctx.save();
  if (G.shake > 0.05) {
    ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);
  }
  drawSkyAndStands();
  drawPitch();
  drawAimGuide();
  const everyone = [...G.teams[0].players, ...G.teams[1].players]
    .sort((a, b) => a.y - b.y);
  for (const player of everyone) drawPlayer(player);
  drawBall();
  drawParticles();
  drawLanternStrings();
  ctx.restore();
  drawHud();
  if (G.mode === 'menu') drawMenu();
  else if (G.mode === 'fulltime') drawFulltime();
  else if (G.mode === 'paused') drawPaused();
  else drawBanner();
}

/* ------------------------- input ------------------------- */

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * (VIEW_W / rect.width),
    y: (event.clientY - rect.top) * (VIEW_H / rect.height),
  };
}

function inside(point, rect) {
  return point.x >= rect.x && point.x <= rect.x + rect.w
    && point.y >= rect.y && point.y <= rect.y + rect.h;
}

canvas.addEventListener('pointermove', (event) => {
  const p = canvasPoint(event);
  mouse.x = p.x;
  mouse.y = p.y;
  mouse.seen = true;
});

canvas.addEventListener('pointerdown', (event) => {
  canvas.focus();
  ensureAudio();
  const p = canvasPoint(event);
  mouse.x = p.x;
  mouse.y = p.y;
  mouse.seen = true;
  mouse.down = true;
  if (G.mode === 'menu') {
    for (const btn of DIFF_BUTTONS) {
      if (inside(p, btn)) {
        G.difficulty = btn.key;
        uiSound();
        return;
      }
    }
    if (inside(p, START_BUTTON)) startMatch();
    return;
  }
  if (G.mode === 'fulltime') {
    if (inside(p, AGAIN_BUTTON)) startMatch();
    return;
  }
  if (G.mode !== 'play') return;
  if (G.ball.owner === G.active) {
    shootBall(G.active, p.x, p.y, 1);
  } else if (G.ball.owner && G.ball.owner.team === 1) {
    if (!tryTackle(G.active)) switchActive();
  } else {
    switchActive();
  }
});

window.addEventListener('pointerup', () => { mouse.down = false; });

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)
      || event.key === 'Tab') {
    event.preventDefault();
  }
  if (event.repeat) { keys.add(key === ' ' ? 'space' : key); return; }
  keys.add(key === ' ' ? 'space' : key);
  if (event.shiftKey) keys.add('shift');
  ensureAudio();

  if (key === 'm') {
    G.muted = !G.muted;
    if (!G.muted) ensureAudio();
    return;
  }
  if (G.mode === 'menu') {
    if (key === '1') G.difficulty = 'easy';
    else if (key === '2') G.difficulty = 'normal';
    else if (key === '3') G.difficulty = 'hard';
    else if (key === 'enter' || key === ' ') startMatch();
    return;
  }
  if (key === 'r') { startMatch(); return; }
  if (key === 'p' || key === 'escape') {
    if (G.mode === 'paused') G.mode = G.modeBeforePause;
    else if (G.mode === 'play' || G.mode === 'kickoff') {
      G.modeBeforePause = G.mode;
      G.mode = 'paused';
    }
    return;
  }
  if (G.mode !== 'play') return;
  if (key === 'q' || event.key === 'Tab') switchActive();
  else if (key === ' ') {
    if (G.ball.owner === G.active) {
      const aim = mouse.seen
        ? angleTo(G.active.x, G.active.y, mouse.x, mouse.y)
        : G.active.face;
      passBall(G.active, aim);
    } else {
      switchActive();
    }
  } else if (key === 'j') {
    if (G.ball.owner === G.active) {
      const goalX = attackGoalX(0);
      const cornerY = G.active.y < PITCH.cy ? PITCH.cy + 42 : PITCH.cy - 42;
      shootBall(G.active, goalX, cornerY, 1);
    }
  } else if (key === 'x' || key === 'k') {
    tryTackle(G.active);
  } else if (key === 'e') {
    if (G.ball.owner === G.active) {
      passBall(G.active, G.teams[0].dir > 0 ? 0 : Math.PI);
    }
  }
});

window.addEventListener('keyup', (event) => {
  const key = event.key.toLowerCase();
  keys.delete(key === ' ' ? 'space' : key);
  if (!event.shiftKey) keys.delete('shift');
});
window.addEventListener('blur', () => keys.clear());

document.getElementById('btn-start').addEventListener('click', () => {
  ensureAudio();
  startMatch();
  canvas.focus();
});
document.getElementById('btn-pause').addEventListener('click', () => {
  if (G.mode === 'paused') G.mode = G.modeBeforePause;
  else if (G.mode === 'play' || G.mode === 'kickoff') {
    G.modeBeforePause = G.mode;
    G.mode = 'paused';
  }
  canvas.focus();
});
document.getElementById('btn-restart').addEventListener('click', () => {
  ensureAudio();
  startMatch();
  canvas.focus();
});

/* ------------------------- screenshot scenes ------------------------- */
/* ?shot=1..4 stages a deterministic real frame of the game so the
 * entry screenshots are honest renders: an attack, the menu, a goal
 * celebration and the full-time screen. Gameplay pauses in shot mode. */

function place(player, x, y, face) {
  player.x = x;
  player.y = y;
  player.vx = 0;
  player.vy = 0;
  if (face !== undefined) player.face = face;
}

function applyShotScene(scene) {
  G.shotScene = scene;
  createTeams();
  G.difficulty = 'normal';
  G.tGlobal = 7.35;
  if (scene === 2) {
    G.mode = 'menu';
    resetPositions(0);
    G.ball.owner = null;
    G.ball.x = PITCH.cx;
    G.ball.y = PITCH.cy;
    return;
  }
  G.score = [2, 1];
  G.clock = 37;
  G.half = 1;
  resetPositions(0);
  const ember = G.teams[0].players;
  const tide = G.teams[1].players;
  if (scene === 1) {
    G.mode = 'play';
    place(ember[0], 150, 352, 0.2);
    place(ember[1], 430, 250, 0.4);
    place(ember[2], 455, 478, -0.3);
    place(ember[3], 690, 300, 0.15);
    place(ember[4], 872, 392, -0.35);
    place(ember[5], 790, 205, 0.5);
    place(tide[0], 1128, 338, Math.PI);
    place(tide[1], 985, 262, 2.7);
    place(tide[2], 1005, 468, -2.8);
    place(tide[3], 760, 452, 2.9);
    place(tide[4], 585, 190, 3.0);
    place(tide[5], 620, 535, -3.0);
    G.active = ember[4];
    G.ball.owner = ember[4];
    G.ball.lastTouch = ember[4];
    ember[4].vx = 150;
    ember[4].vy = -55;
    placeBallAtOwner();
    mouse.x = 1168;
    mouse.y = 318;
    mouse.seen = true;
    G.stamina = 0.78;
    addFloater(690, 252, 'Through ball!', '#ffd98a');
    return;
  }
  if (scene === 3) {
    G.mode = 'goal';
    G.stateTimer = 2.2;
    place(ember[0], 150, 352, 0.2);
    place(ember[1], 520, 250, 0.4);
    place(ember[2], 540, 478, -0.3);
    place(ember[3], 800, 285, 0.2);
    place(ember[4], 1015, 330, -0.5);
    place(ember[5], 930, 455, -0.9);
    place(tide[0], 1105, 402, Math.PI);
    place(tide[1], 985, 262, 2.7);
    place(tide[2], 1005, 468, -2.8);
    place(tide[3], 760, 452, 2.9);
    place(tide[4], 585, 190, 3.0);
    place(tide[5], 620, 535, -3.0);
    for (const p of ember) if (p.role !== 'GK') p.celebrate = 2;
    G.active = ember[4];
    G.ball.owner = null;
    G.ball.x = PITCH.right + 17;
    G.ball.y = PITCH.cy - 26;
    G.ball.vx = 0;
    G.ball.vy = 0;
    setBanner('GOAL!', 'Ember Foxes score — 2 : 1', 2.6);
    G.banner.ttl = 1.9;   // mid-celebration frame, banner fully faded in
    burstConfetti(1085, 320, 90);
    burstConfetti(PITCH.cx, 220, 45);
    for (const p of G.particles) {
      p.x += p.vx * 0.32;
      p.y += p.vy * 0.32 + 26;
    }
    return;
  }
  /* scene 4: full time */
  G.mode = 'fulltime';
  G.score = [3, 2];
  G.clock = 90;
  G.half = 2;
  G.goalsLog = ['EMB 12\'', 'TID 31\'', 'EMB 44\'', 'TID 63\'', 'EMB 82\''];
  burstConfetti(PITCH.cx, 180, 70);
  for (const p of G.particles) {
    p.x += p.vx * 0.4;
    p.y += p.vy * 0.4 + 40;
  }
}

/* ------------------------- boot & main loop ------------------------- */

createTeams();
resetPositions(0);
G.mode = 'menu';
G.ball.owner = null;
G.ball.x = PITCH.cx;
G.ball.y = PITCH.cy;

const shotParam = new URLSearchParams(window.location.search).get('shot');
if (shotParam) applyShotScene(clamp(parseInt(shotParam, 10) || 1, 1, 4));

let lastFrame = performance.now();
function frame(now) {
  const dt = clamp((now - lastFrame) / 1000, 0, 0.05);
  lastFrame = now;
  if (!G.shotScene) update(dt);
  else G.tGlobal += dt * 0.25;
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
canvas.focus();

/* Small handle for automated smoke tests; not used by the game itself. */
window.__lanternLeague = { G, startMatch, applyShotScene };
