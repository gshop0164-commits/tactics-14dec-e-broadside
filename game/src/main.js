// Broadside: Iron Seas — naval turn-based tactics.
// Three ironclads against four pirate raiders among islands and reefs. Ships
// have a HEADING: cannons fire in broadsides from the flanks (range 3), with
// only a weak bow chaser ahead. Sailing costs sail points — running before
// the wind is cheap, beating into it is dear, and turning costs too. The wind
// veers every few turns. Cross a stern for raking fire (+50%), ram at speed,
// repair under way, and sink the raiders before they sink you.
// Mouse: click a ship, then a sea tile or a target in arc. Keys: Q/E turn,
// Tab next ship, Space end turn, R restart, H help.
'use strict';

const W = 1280, H = 720;
const COLS = 11, ROWS = 7, TILE = 68, BX = 16, BY = 92;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
let seed = (parseInt(params.get('seed') || '41', 10) || 41) >>> 0;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function ri(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function tilePx(x, y) { return { px: BX + x * TILE + TILE / 2, py: BY + y * TILE + TILE / 2 }; }

// Headings: 0 east, 1 south, 2 west, 3 north.
const DIRS = [{ x: 1, y: 0, name: 'East' }, { x: 0, y: 1, name: 'South' }, { x: -1, y: 0, name: 'West' }, { x: 0, y: -1, name: 'North' }];
const MAP = [
  '...........',
  '..##....r..',
  '......##...',
  '.r.........',
  '....##...r.',
  '..r....##..',
  '...........',
];
const terrain = MAP.map(row => [...row].map(c => c === '#' ? 1 : c === 'r' ? 2 : 0)); // 1 island, 2 reef
function terr(x, y) { return (x < 0 || y < 0 || x >= COLS || y >= ROWS) ? 1 : terrain[y][x]; }

const SHIPS = {
  ironclad: { name: 'Ironclad', hp: 64, sail: 4, broad: 17, bow: 7, color: '#7a8aa0', dark: '#3a4658', sailColor: '#e8eef5' },
  frigate:  { name: 'Frigate', hp: 46, sail: 5, broad: 14, bow: 6, color: '#4c9ec9', dark: '#1f4e6d', sailColor: '#dff4ff' },
  sloop:    { name: 'Sloop', hp: 34, sail: 6, broad: 11, bow: 5, color: '#6fe8c9', dark: '#1f6d5a', sailColor: '#eafff6' },
  raider:   { name: 'Raider', hp: 42, sail: 5, broad: 14, bow: 6, color: '#c2564a', dark: '#5c241e', sailColor: '#2a2a33' },
  brig:     { name: 'Brig', hp: 52, sail: 4, broad: 16, bow: 7, color: '#e84c6a', dark: '#701c30', sailColor: '#33161e' },
  cutter:   { name: 'Cutter', hp: 30, sail: 6, broad: 11, bow: 5, color: '#f0a44c', dark: '#7d4a1e', sailColor: '#3a2a18' },
};
let nextId = 1;
function makeShip(kind, side, x, y, heading, label) {
  const s = SHIPS[kind], p = tilePx(x, y);
  return { id: nextId++, kind, side, x, y, px: p.px, py: p.py, heading, hp: s.hp, maxHp: s.hp,
    sailLeft: s.sail, acted: false, repairCd: 0, label: label || s.name,
    alive: true, flash: 0, bob: rnd() * 6.28, wake: [] };
}

let ships = [], selected = null;
let turn = 1, phase = 'title', winner = null;
let wind = 0; // heading the wind blows TOWARD
let log = [], floaters = [], particles = [], balls = [];
let anim = null, banner = null, hover = null, shake = 0, time = 0, showHelp = false;
let sunk = 0;

function setup() {
  nextId = 1; ships = []; turn = 1; winner = null; log = []; sunk = 0;
  floaters = []; particles = []; balls = []; anim = null;
  wind = 0;
  ships.push(makeShip('ironclad', 'hero', 1, 3, 0, 'IRON DUKE'));
  ships.push(makeShip('frigate', 'hero', 1, 1, 0, 'KESTREL'));
  ships.push(makeShip('sloop', 'hero', 1, 5, 0, 'DART'));
  ships.push(makeShip('brig', 'foe', 9, 3, 2, 'RED MAW'));
  ships.push(makeShip('raider', 'foe', 9, 1, 2));
  ships.push(makeShip('raider', 'foe', 9, 5, 2));
  ships.push(makeShip('cutter', 'foe', 8, 6, 3));
  selected = ships[0];
  say('Wind astern, eastward. Bring your broadsides to bear!');
}
function say(s) { log.unshift(s); if (log.length > 7) log.pop(); statusEl.textContent = s; }
function shipAt(x, y) { return ships.find(s => s.alive && s.x === x && s.y === y) || null; }
function heroes() { return ships.filter(s => s.alive && s.side === 'hero'); }
function foes() { return ships.filter(s => s.alive && s.side === 'foe'); }

// Sailing costs: step direction vs heading (tacking) and vs wind.
function stepCost(ship, dir) {
  let cost = 1;
  const rel = (dir - ship.heading + 4) % 4;
  if (rel === 2) cost += 2;       // sailing backwards is slow work
  else if (rel !== 0) cost += 1;  // tacking across
  if (dir === (wind + 2) % 4) cost += 1; // beating into the wind
  return cost;
}
// Dijkstra over (x, y, heading): turning in place costs 1 sail point.
function reachable(ship) {
  const startKey = ship.x + ',' + ship.y + ',' + ship.heading;
  const seen = new Map([[startKey, { x: ship.x, y: ship.y, heading: ship.heading, cost: 0, from: null }]]);
  const queue = [seen.get(startKey)];
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift();
    const options = [];
    for (let d = 0; d < 4; d++) {
      const nx = cur.x + DIRS[d].x, ny = cur.y + DIRS[d].y;
      if (terr(nx, ny) === 1) continue;
      const occ = shipAt(nx, ny);
      if (occ && occ !== ship) continue;
      const probe = { heading: cur.heading };
      options.push({ x: nx, y: ny, heading: d, cost: cur.cost + stepCost(probe, d) });
    }
    options.push({ x: cur.x, y: cur.y, heading: (cur.heading + 1) % 4, cost: cur.cost + 1 });
    options.push({ x: cur.x, y: cur.y, heading: (cur.heading + 3) % 4, cost: cur.cost + 1 });
    for (const o of options) {
      if (o.cost > ship.sailLeft) continue;
      const key = o.x + ',' + o.y + ',' + o.heading;
      if (!seen.has(key) || seen.get(key).cost > o.cost) {
        const node = { x: o.x, y: o.y, heading: o.heading, cost: o.cost, from: cur };
        seen.set(key, node); queue.push(node);
      }
    }
  }
  // Best (cheapest) node per tile, excluding the start tile.
  const byTile = new Map();
  seen.forEach(node => {
    if (node.x === ship.x && node.y === ship.y) return;
    const key = node.x + ',' + node.y;
    if (!byTile.has(key) || byTile.get(key).cost > node.cost) byTile.set(key, node);
  });
  return byTile;
}
function pathTo(node) { const p = []; let n = node; while (n) { p.unshift(n); n = n.from; } return p; }

// Which arc is a target in, relative to the shooter's heading?
function arcOf(shooter, target) {
  const dx = target.x - shooter.x, dy = target.y - shooter.y;
  const adx = Math.abs(dx), ady = Math.abs(dy);
  const h = DIRS[shooter.heading];
  const forward = dx * h.x + dy * h.y;      // >0 ahead, <0 astern
  const side = Math.abs(dx * h.y - dy * h.x); // lateral distance
  const range = Math.max(adx, ady);
  if (range === 0 || range > 3) return null;
  // Island between? Sample the line.
  for (let i = 1; i < 10; i++) {
    const t = i / 10;
    const sx = Math.round(shooter.x + dx * t), sy = Math.round(shooter.y + dy * t);
    if (terr(sx, sy) === 1 && !(sx === target.x && sy === target.y)) return null;
  }
  if (side >= 1 && Math.abs(forward) <= 1) return 'broadside';
  if (forward >= 1 && side <= 1) return 'bow';
  return null;
}
function isRaking(shooter, target) {
  // Shooting along the target's keel from bow or stern: devastating.
  const h = DIRS[target.heading];
  const dx = shooter.x - target.x, dy = shooter.y - target.y;
  const along = dx * h.x + dy * h.y;
  const side = Math.abs(dx * h.y - dy * h.x);
  return side === 0 && Math.abs(along) >= 1;
}
function hitChance(shooter, target, arc) {
  const range = Math.max(Math.abs(target.x - shooter.x), Math.abs(target.y - shooter.y));
  let ch = arc === 'broadside' ? 88 : 78;
  ch -= (range - 1) * 9;
  if (terr(target.x, target.y) === 2) ch -= 8; // reef shallows, hard to judge
  return clamp(ch, 35, 95);
}

function addFloater(x, y, text, color, big) {
  const p = tilePx(x, y);
  floaters.push({ px: p.px, py: p.py - 40, text, color, life: 1.4, big: !!big });
}
function splash(x, y, color, n, speed) {
  const p = tilePx(x, y);
  for (let i = 0; i < (n || 14); i++) {
    const a = rnd() * 6.283, s = (speed || 85) * (0.3 + rnd());
    particles.push({ px: p.px, py: p.py, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 55, life: 0.45 + rnd() * 0.55, color, r: 1.8 + rnd() * 2.6 });
  }
}
let audio = null;
function beep(freq, dur, type, vol) {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type || 'triangle'; o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.04, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + (dur || 0.12));
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + (dur || 0.12));
  } catch (e) { /* optional */ }
}

function damage(target, amount) {
  target.hp -= amount; target.flash = 0.25;
  addFloater(target.x, target.y, '-' + amount, target.side === 'hero' ? '#ff7a6b' : '#ffd76b', amount >= 18);
  splash(target.x, target.y, '#ffb84c', 12, 95);
  splash(target.x, target.y, '#cfeaff', 10, 70);
  if (amount >= 18) shake = Math.max(shake, 5);
  if (target.hp <= 0 && target.alive) {
    target.alive = false; target.hp = 0;
    splash(target.x, target.y, '#ffffff', 36, 150);
    splash(target.x, target.y, SHIPS[target.kind].color, 22, 110);
    addFloater(target.x, target.y, 'SUNK!', '#ffffff', true);
    say(target.label + ' goes down with all hands!');
    if (target.side === 'foe') sunk++;
    if (selected === target) selected = heroes()[0] || null;
    checkEnd();
  }
}
function fire(shooter, target) {
  const arc = arcOf(shooter, target);
  if (!arc) return false;
  const spec = SHIPS[shooter.kind];
  const p1 = tilePx(shooter.x, shooter.y), p2 = tilePx(target.x, target.y);
  const volleys = arc === 'broadside' ? 5 : 2;
  for (let i = 0; i < volleys; i++) {
    balls.push({ x1: p1.px, y1: p1.py - 10, x2: p2.px + ri(-16, 16), y2: p2.py - 6 + ri(-12, 12),
      t: -i * 0.09, color: '#2a2a33', onDone: () => splash(target.x, target.y, '#cfeaff', 5, 60) });
  }
  // Smoke along the firing side.
  const sideDir = DIRS[(shooter.heading + (target.x - shooter.x) * DIRS[shooter.heading].y - (target.y - shooter.y) * DIRS[shooter.heading].x > 0 ? 1 : 3) % 4];
  for (let i = 0; i < 10; i++) {
    particles.push({ px: p1.px + sideDir.x * 26 + ri(-14, 14), py: p1.py + sideDir.y * 26 + ri(-10, 10),
      vx: sideDir.x * 36, vy: -16 - rnd() * 14, life: 0.9 + rnd() * 0.7, color: 'rgba(230,235,240,0.8)', r: 5 + rnd() * 6 });
  }
  beep(85, 0.32, 'sawtooth', 0.06);
  shake = Math.max(shake, arc === 'broadside' ? 4 : 2);
  const raking = isRaking(shooter, target);
  setTimeout(() => {
    if (!target.alive) return;
    if (rnd() * 100 > hitChance(shooter, target, arc)) {
      addFloater(target.x, target.y, 'SPLASH — MISS', '#cfeaff');
      say(shooter.label + '\'s ' + arc + ' splashes around ' + target.label + '.');
      return;
    }
    let dmg = (arc === 'broadside' ? spec.broad : spec.bow) + ri(-3, 3);
    if (raking) { dmg = Math.round(dmg * 1.5); addFloater(target.x, target.y, 'RAKING FIRE!', '#ffd76b', true); }
    // Bow chasers shred rigging: a bow hit cripples the target's sails next turn.
    if (arc === 'bow' && target.alive) {
      target.crippled = true;
      addFloater(target.x, target.y, 'RIGGING SHREDDED', '#bfe9ff');
    }
    say(shooter.label + ' fires a ' + arc + ' into ' + target.label + ' for ' + dmg + (raking ? ' (raking!)' : '') + '.');
    damage(target, dmg);
  }, 420);
  return true;
}
function checkEnd() {
  if (phase === 'over') return;
  if (foes().length === 0) {
    phase = 'over'; winner = 'hero';
    banner = { text: 'THE SEAS ARE YOURS', sub: 'Every raider sleeps with the fishes.', t: 0 };
    beep(523, 0.3, 'triangle', 0.06); setTimeout(() => beep(784, 0.45, 'triangle', 0.06), 180);
  } else if (heroes().length === 0) {
    phase = 'over'; winner = 'foe';
    banner = { text: 'ALL HANDS LOST', sub: 'The raiders take the strait.', t: 0 };
    beep(164, 0.5, 'triangle', 0.06);
  }
}
function sailTo(ship, node, done) {
  const path = pathTo(node);
  ship.sailLeft -= node.cost;
  anim = { ship, path, t: 0, done: () => {
    ship.x = node.x; ship.y = node.y; ship.heading = node.heading;
    const p = tilePx(node.x, node.y); ship.px = p.px; ship.py = p.py;
    if (terr(node.x, node.y) === 2) {
      addFloater(node.x, node.y, 'REEF!', '#ffd76b', true);
      say(ship.label + ' grinds over a reef!');
      damage(ship, 6);
    }
    if (done) done();
  } };
  ship.x = node.x; ship.y = node.y;
}
function turnShip(ship, delta) {
  if (ship.sailLeft < 1 || phase !== 'player' || anim) return;
  ship.sailLeft -= 1;
  ship.heading = (ship.heading + delta + 4) % 4;
  beep(500, 0.06, 'sine', 0.025);
  say(ship.label + ' turns to ' + DIRS[ship.heading].name + '.');
}
function repair(ship) {
  if (ship.acted || ship.repairCd > 0 || phase !== 'player') return;
  ship.acted = true; ship.repairCd = 3;
  ship.hp = Math.min(ship.maxHp, ship.hp + 14);
  addFloater(ship.x, ship.y, '+14 REPAIRS', '#8aff9a', true);
  splash(ship.x, ship.y, '#8aff9a', 14, 55);
  say(ship.label + '\'s crew patches the hull (+14).');
  afterAction(ship);
}
function ram(ship, target) {
  // Ram: must be adjacent and pointing at the target; costs the action + 2 sail.
  const ahead = { x: ship.x + DIRS[ship.heading].x, y: ship.y + DIRS[ship.heading].y };
  if (ahead.x !== target.x || ahead.y !== target.y || ship.acted) return false;
  ship.acted = true; ship.sailLeft = Math.max(0, ship.sailLeft - 2);
  shake = Math.max(shake, 7);
  beep(70, 0.35, 'sawtooth', 0.07);
  addFloater(target.x, target.y, 'RAMMED!', '#ffd76b', true);
  say(ship.label + ' rams ' + target.label + '!');
  damage(target, 16);
  damage(ship, 6);
  afterAction(ship);
  return true;
}
function afterAction(ship) {
  const nxt = heroes().find(h => !h.acted || h.sailLeft > 0);
  if (phase === 'player' && ship.acted && ship.sailLeft <= 0 && nxt) selected = nxt;
}

// ---- pirate AI -----------------------------------------------------------
function aiShip(u, done) {
  if (!u.alive || phase === 'over') { done(); return; }
  u.sailLeft = Math.max(1, SHIPS[u.kind].sail - (u.crippled ? 2 : 0));
  u.crippled = false; u.acted = false;
  const act = () => {
    if (!u.alive || phase === 'over') { setTimeout(done, 160); return; }
    // Fire if a target is already in arc.
    const targets = heroes().slice().sort((a, b) => a.hp - b.hp);
    const inArc = targets.filter(t => arcOf(u, t));
    if (inArc.length && !u.acted) {
      fire(u, inArc[0]);
      u.acted = true;
      setTimeout(act, 650); return;
    }
    if (u.sailLeft > 0 && targets.length) {
      const target = targets[0];
      const reach = reachable(u);
      let best = null, bestScore = 1e9;
      reach.forEach(node => {
        // Score the position as if the ship were already there.
        const probe = { x: node.x, y: node.y, heading: node.heading };
        const d = Math.max(Math.abs(node.x - target.x), Math.abs(node.y - target.y));
        let score = Math.abs(d - 2) * 12 + node.cost * 2;
        if (arcOf(probe, target) === 'broadside') score -= 40;
        else if (arcOf(probe, target) === 'bow') score -= 12;
        if (terr(node.x, node.y) === 2) score += 18;
        if (score < bestScore) { bestScore = score; best = node; }
      });
      // Also consider just turning in place to bring guns to bear.
      for (const delta of [1, 3]) {
        const probe = { x: u.x, y: u.y, heading: (u.heading + delta) % 4 };
        if (arcOf(probe, target) === 'broadside' && -30 < bestScore) {
          u.heading = probe.heading; u.sailLeft -= 1;
          setTimeout(act, 320); return;
        }
      }
      if (best && bestScore < 60) { sailTo(u, best, () => setTimeout(act, 200)); return; }
      u.sailLeft = 0;
    }
    if (!u.acted) {
      // Repair if badly hurt, else hold fire.
      if (u.hp < u.maxHp * 0.35 && u.repairCd <= 0) {
        u.hp = Math.min(u.maxHp, u.hp + 12); u.repairCd = 3;
        addFloater(u.x, u.y, '+12 REPAIRS', '#8aff9a');
        say(u.label + ' patches up under sail.');
      }
      u.acted = true;
    }
    setTimeout(done, 280);
  };
  act();
}
function endTurn() {
  if (phase !== 'player' || anim) return;
  phase = 'enemy'; selected = null;
  banner = { text: 'PIRATE TURN', sub: '', t: 0, small: true };
  const queue = foes().slice();
  const step = () => {
    if (phase === 'over') return;
    const u = queue.shift();
    if (!u) { startTurn(); return; }
    aiShip(u, step);
  };
  setTimeout(step, 650);
}
function startTurn() {
  turn++;
  if (turn % 3 === 1 && turn > 1) {
    wind = (wind + ri(1, 3)) % 4;
    banner = { text: 'WIND VEERS ' + DIRS[wind].name.toUpperCase(), sub: 'Sailing into it costs more.', t: 0, small: true };
    say('The wind veers to blow toward the ' + DIRS[wind].name + '.');
  } else {
    banner = { text: 'TURN ' + turn, sub: 'Wind toward the ' + DIRS[wind].name + '.', t: 0, small: true };
  }
  for (const s of ships) {
    if (!s.alive) continue;
    s.sailLeft = Math.max(1, SHIPS[s.kind].sail - (s.crippled ? 2 : 0));
    s.crippled = false;
    s.acted = false;
    if (s.repairCd > 0) s.repairCd--;
  }
  phase = 'player';
  selected = heroes()[0] || null;
  say('Turn ' + turn + '. ' + foes().length + ' raiders remain.');
}

// ---- input ---------------------------------------------------------------
const BUTTONS = [
  { id: 'port', x: 806, y: 548, w: 132, h: 46, label: () => '⟲ Port (Q)' },
  { id: 'starboard', x: 946, y: 548, w: 150, h: 46, label: () => 'Starboard ⟳ (E)' },
  { id: 'repair', x: 1104, y: 548, w: 152, h: 46, label: () => selected && selected.repairCd > 0 ? 'Repair (' + selected.repairCd + ')' : 'Repair +14' },
  { id: 'end', x: 806, y: 606, w: 450, h: 54, label: () => 'END TURN  (Space)' },
];
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
canvas.addEventListener('mousemove', e => {
  const p = canvasPos(e);
  const tx = Math.floor((p.x - BX) / TILE), ty = Math.floor((p.y - BY) / TILE);
  hover = (tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS) ? { x: tx, y: ty } : null;
});
canvas.addEventListener('click', e => {
  const p = canvasPos(e);
  if (phase === 'title') { phase = 'player'; banner = { text: 'TURN 1', sub: 'Wind toward the East.', t: 0, small: true }; return; }
  if (phase === 'over') { setup(); phase = 'player'; return; }
  if (showHelp) { showHelp = false; return; }
  for (const b of BUTTONS) {
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      if (b.id === 'end') endTurn();
      else if (selected && phase === 'player') {
        if (b.id === 'port') turnShip(selected, 3);
        else if (b.id === 'starboard') turnShip(selected, 1);
        else if (b.id === 'repair') repair(selected);
      }
      return;
    }
  }
  if (phase !== 'player' || anim) return;
  const tx = Math.floor((p.x - BX) / TILE), ty = Math.floor((p.y - BY) / TILE);
  if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return;
  const clicked = shipAt(tx, ty);
  if (clicked && clicked.side === 'hero') { selected = clicked; beep(600, 0.05, 'sine', 0.02); return; }
  if (!selected) return;
  if (clicked && clicked.side === 'foe') {
    if (selected.acted) { addFloater(tx, ty, 'GUNS ALREADY FIRED', '#cfeaff'); return; }
    if (ram(selected, clicked)) return;
    if (arcOf(selected, clicked)) {
      fire(selected, clicked);
      selected.acted = true;
      afterAction(selected);
    } else {
      addFloater(tx, ty, 'NOT IN ARC', '#cfeaff', true);
      say(clicked.label + ' is outside ' + selected.label + '\'s arcs — turn or sail to bring broadsides to bear.');
      beep(180, 0.09, 'sine', 0.03);
    }
    return;
  }
  if (selected.sailLeft > 0) {
    const node = reachable(selected).get(tx + ',' + ty);
    if (node) sailTo(selected, node, null);
    else if (terr(tx, ty) === 1) say('An island blocks that water.');
  }
});
window.addEventListener('keydown', e => {
  if (e.code === 'Space') { e.preventDefault(); if (phase === 'title') phase = 'player'; else endTurn(); }
  else if (e.key === 'Tab') {
    e.preventDefault();
    const hs = heroes().filter(h => !h.acted || h.sailLeft > 0);
    if (hs.length) selected = hs[(hs.indexOf(selected) + 1) % hs.length];
  }
  else if ((e.key === 'q' || e.key === 'Q') && selected) turnShip(selected, 3);
  else if ((e.key === 'e' || e.key === 'E') && selected) turnShip(selected, 1);
  else if (e.key === 'Escape') showHelp = false;
  else if (e.key === 'r' || e.key === 'R') { setup(); phase = 'player'; }
  else if (e.key === 'h' || e.key === 'H') showHelp = !showHelp;
});

// ---- drawing -------------------------------------------------------------
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawSea() {
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const px = BX + x * TILE, py = BY + y * TILE, t = terrain[y][x];
    const g = ctx.createLinearGradient(px, py, px, py + TILE);
    if (t === 2) { g.addColorStop(0, '#2a7a8a'); g.addColorStop(1, '#1f5e6d'); }
    else { g.addColorStop(0, (x + y) % 2 ? '#17506e' : '#1a5878'); g.addColorStop(1, '#123f59'); }
    ctx.fillStyle = g; ctx.fillRect(px, py, TILE, TILE);
    // wave strokes drifting with the wind
    ctx.strokeStyle = 'rgba(190,230,255,0.35)'; ctx.lineWidth = 2;
    for (let i = 0; i < 2; i++) {
      const drift = ((time * 14 + x * 23 + i * 31) % 44) - 8;
      const wx = px + 12 + (wind === 0 ? drift : wind === 2 ? 44 - drift : 16 + i * 18);
      const wy = py + 18 + i * 30 + Math.sin(time * 1.8 + x + y * 2 + i) * 3
        + (wind === 1 ? drift * 0.4 : wind === 3 ? -drift * 0.4 : 0);
      ctx.beginPath(); ctx.moveTo(wx - 11, wy);
      ctx.quadraticCurveTo(wx, wy - 5, wx + 11, wy); ctx.stroke();
    }
    if (t === 2) { // reef rocks
      ctx.fillStyle = '#5a6d72';
      for (const [ox, oy, r] of [[20, 26, 10], [44, 20, 8], [34, 44, 11]]) {
        ctx.beginPath(); ctx.ellipse(px + ox, py + oy, r, r * 0.65, 0.3, 0, 6.29); ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.beginPath(); ctx.ellipse(px + 34, py + 40, 15, 5, 0, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#dff4ff'; ctx.font = 'bold 10px Verdana'; ctx.textAlign = 'center';
      ctx.fillText('REEF', px + TILE / 2, py + TILE - 6);
    }
    if (t === 1) { // island
      ctx.fillStyle = '#d9c48a';
      ctx.beginPath(); ctx.ellipse(px + TILE / 2, py + TILE / 2 + 6, 30, 20, 0, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#3d7a3a';
      ctx.beginPath(); ctx.ellipse(px + TILE / 2, py + TILE / 2, 24, 16, 0, 0, 6.29); ctx.fill();
      // palm
      ctx.strokeStyle = '#6d4a2a'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(px + 34, py + 40); ctx.quadraticCurveTo(px + 38, py + 22, px + 44, py + 14); ctx.stroke();
      ctx.strokeStyle = '#2f8a3c'; ctx.lineWidth = 3.5;
      for (let i = 0; i < 5; i++) {
        const a = -0.4 - i * 0.55;
        ctx.beginPath(); ctx.moveTo(px + 44, py + 14);
        ctx.quadraticCurveTo(px + 44 + Math.cos(a) * 16, py + 14 + Math.sin(a) * 12 - 4, px + 44 + Math.cos(a) * 24, py + 14 + Math.sin(a) * 16 + 6);
        ctx.stroke();
      }
    }
  }
  ctx.strokeStyle = 'rgba(140,200,240,0.22)'; ctx.lineWidth = 1;
  for (let x = 0; x <= COLS; x++) { ctx.beginPath(); ctx.moveTo(BX + x * TILE, BY); ctx.lineTo(BX + x * TILE, BY + ROWS * TILE); ctx.stroke(); }
  for (let y = 0; y <= ROWS; y++) { ctx.beginPath(); ctx.moveTo(BX, BY + y * TILE); ctx.lineTo(BX + COLS * TILE, BY + y * TILE); ctx.stroke(); }
  ctx.strokeStyle = '#c9a44c'; ctx.lineWidth = 3;
  ctx.strokeRect(BX - 2, BY - 2, COLS * TILE + 4, ROWS * TILE + 4);
}
function drawArcs() {
  if (phase !== 'player' || !selected || !selected.alive || anim) return;
  if (selected.sailLeft > 0) {
    reachable(selected).forEach(node => {
      ctx.fillStyle = 'rgba(140,225,255,0.30)';
      ctx.beginPath(); ctx.arc(BX + node.x * TILE + TILE / 2, BY + node.y * TILE + TILE / 2, 8, 0, 6.29); ctx.fill();
      ctx.fillStyle = '#dff4ff'; ctx.font = 'bold 11px Verdana'; ctx.textAlign = 'center';
      ctx.fillText(node.cost, BX + node.x * TILE + TILE / 2, BY + node.y * TILE + TILE / 2 + 4);
    });
  }
  if (!selected.acted) {
    // Broadside arc shading on both flanks + bow arc.
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const arc = arcOf(selected, { x, y });
      if (!arc || (x === selected.x && y === selected.y)) continue;
      ctx.fillStyle = arc === 'broadside' ? 'rgba(255,150,60,0.20)' : 'rgba(255,215,107,0.14)';
      ctx.fillRect(BX + x * TILE + 2, BY + y * TILE + 2, TILE - 4, TILE - 4);
    }
    for (const f of foes()) {
      const arc = arcOf(selected, f);
      if (arc) {
        const p = tilePx(f.x, f.y);
        ctx.strokeStyle = '#ff5a4a'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(p.px, p.py, 32 + Math.sin(time * 5) * 2, 0, 6.29); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.font = 'bold 12px Verdana'; ctx.textAlign = 'center';
        ctx.fillText((arc === 'broadside' ? 'BROADSIDE ' : 'BOW ') + hitChance(selected, f, arc) + '%', p.px, p.py - 44);
      }
    }
  }
  if (hover) {
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2;
    ctx.strokeRect(BX + hover.x * TILE + 2, BY + hover.y * TILE + 2, TILE - 4, TILE - 4);
  }
}
function drawShip(s) {
  const spec = SHIPS[s.kind];
  const px = s.px, py = s.py + Math.sin(time * 1.9 + s.bob) * 2;
  const ang = s.heading * Math.PI / 2;
  // wake
  ctx.strokeStyle = 'rgba(220,245,255,0.4)'; ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.ellipse(px - DIRS[s.heading].x * 26, py - DIRS[s.heading].y * 26 + 8, 20, 7, ang, 0, 6.29);
  ctx.stroke();
  if (selected === s && phase === 'player') {
    ctx.strokeStyle = '#ffd76b'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(px, s.py + 14, 38 + Math.sin(time * 5) * 2, 14, 0, 0, 6.29); ctx.stroke();
  }
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(ang);
  // hull: pointed bow to +x
  const g = ctx.createLinearGradient(0, -18, 0, 18);
  g.addColorStop(0, spec.color); g.addColorStop(1, spec.dark);
  ctx.fillStyle = s.flash > 0 ? '#ffffff' : g;
  ctx.beginPath();
  ctx.moveTo(34, 0); ctx.quadraticCurveTo(18, -17, -14, -15);
  ctx.lineTo(-28, -10); ctx.lineTo(-28, 10); ctx.lineTo(-14, 15);
  ctx.quadraticCurveTo(18, 17, 34, 0);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = s.side === 'hero' ? '#ffe9a8' : '#1c0d10'; ctx.lineWidth = 2.5; ctx.stroke();
  // deck + cannon ports
  ctx.fillStyle = 'rgba(90,66,48,0.9)';
  ctx.beginPath(); ctx.ellipse(0, 0, 24, 11, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#14141c';
  for (const sideSign of [-1, 1]) for (let i = 0; i < 4; i++) {
    ctx.beginPath(); ctx.arc(-14 + i * 10, sideSign * 14, 2.8, 0, 6.29); ctx.fill();
  }
  // masts and sails
  for (const mx of [10, -12]) {
    ctx.strokeStyle = '#4a3520'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(mx, 0); ctx.lineTo(mx, -30); ctx.stroke();
    ctx.fillStyle = spec.sailColor;
    const billow = Math.sin(time * 2.2 + s.bob + mx) * 2;
    ctx.beginPath();
    ctx.moveTo(mx, -30); ctx.quadraticCurveTo(mx + 13 + billow, -19, mx, -8);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(60,50,40,0.5)'; ctx.lineWidth = 1; ctx.stroke();
  }
  // flag
  ctx.fillStyle = s.side === 'hero' ? '#ffd76b' : '#ff3c2a';
  ctx.beginPath(); ctx.moveTo(10, -30); ctx.lineTo(24, -26); ctx.lineTo(10, -22); ctx.closePath(); ctx.fill();
  ctx.restore();
  // heading arrow
  const hx = px + DIRS[s.heading].x * 44, hy = s.py + DIRS[s.heading].y * 44;
  ctx.fillStyle = s.side === 'hero' ? '#ffd76b' : '#ff8a70';
  ctx.save(); ctx.translate(hx, hy); ctx.rotate(ang);
  ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-6, -6); ctx.lineTo(-6, 6); ctx.closePath(); ctx.fill();
  ctx.restore();
  // hp + sail
  const bw = 56;
  ctx.fillStyle = 'rgba(6,14,22,0.78)'; rr(px - bw / 2, s.py + 30, bw, 9, 3); ctx.fill();
  const frac = s.hp / s.maxHp;
  ctx.fillStyle = frac > 0.5 ? '#6fe86f' : frac > 0.25 ? '#ffc84c' : '#ff5a4a';
  if (frac > 0) { rr(px - bw / 2 + 1, s.py + 31, (bw - 2) * frac, 7, 3); ctx.fill(); }
  ctx.fillStyle = '#fff'; ctx.font = 'bold 11px Verdana'; ctx.textAlign = 'center';
  ctx.fillText(s.hp, px, s.py + 52);
  if (s.side === 'hero' && phase === 'player') {
    ctx.fillStyle = '#bfe9ff'; ctx.font = 'bold 11px Verdana';
    ctx.fillText('sail ' + s.sailLeft + (s.acted ? ' · guns fired' : ' · guns ready'), px, s.py - 42);
  }
}
function drawPanel() {
  const x = 780;
  const g = ctx.createLinearGradient(x, 0, W, 0);
  g.addColorStop(0, '#12283c'); g.addColorStop(1, '#0a1a2a');
  ctx.fillStyle = g; ctx.fillRect(x, 0, W - x, H);
  ctx.strokeStyle = '#4c9ec9'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#bfe9ff'; ctx.font = 'bold 29px Georgia';
  ctx.fillText('BROADSIDE', x + 18, 44);
  ctx.fillStyle = '#7ab8d9'; ctx.font = 'italic 15px Georgia';
  ctx.fillText('iron seas · wind · raking fire', x + 18, 68);
  // wind compass
  ctx.fillStyle = '#eaf6ff'; ctx.font = 'bold 16px Verdana';
  ctx.fillText('Turn ' + turn + '  ·  Raiders ' + foes().length + '  ·  Sunk ' + sunk, x + 18, 100);
  const cx = x + 52, cy = 152;
  ctx.strokeStyle = '#4c9ec9'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, 34, 0, 6.29); ctx.stroke();
  ctx.fillStyle = '#7ab8d9'; ctx.font = 'bold 12px Verdana'; ctx.textAlign = 'center';
  ctx.fillText('N', cx, cy - 40); ctx.fillText('S', cx, cy + 50);
  ctx.fillText('W', cx - 44, cy + 4); ctx.fillText('E', cx + 44, cy + 4);
  const wa = wind * Math.PI / 2;
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(wa);
  ctx.strokeStyle = '#ffd76b'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-22, 0); ctx.lineTo(16, 0); ctx.stroke();
  ctx.fillStyle = '#ffd76b';
  ctx.beginPath(); ctx.moveTo(28, 0); ctx.lineTo(12, -8); ctx.lineTo(12, 8); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffe9a8'; ctx.font = 'bold 16px Verdana';
  ctx.fillText('Wind blows toward the ' + DIRS[wind].name, x + 112, cy - 6);
  ctx.fillStyle = '#cfe4f8'; ctx.font = '14px Verdana';
  ctx.fillText('Sailing into it costs +1 per tile.', x + 112, cy + 16);
  ctx.fillText('Veers every 3 turns.', x + 112, cy + 36);
  // selected ship card
  const s = selected && selected.alive ? selected : (hover ? shipAt(hover.x, hover.y) : null);
  ctx.fillStyle = 'rgba(76,158,201,0.10)'; rr(x + 18, 210, 446, 132, 10); ctx.fill();
  ctx.strokeStyle = 'rgba(76,158,201,0.55)'; ctx.lineWidth = 1; rr(x + 18, 210, 446, 132, 10); ctx.stroke();
  if (s) {
    const spec = SHIPS[s.kind];
    ctx.fillStyle = spec.color; ctx.beginPath(); ctx.arc(x + 52, 246, 22, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#0a1a2a'; ctx.font = 'bold 17px Georgia'; ctx.textAlign = 'center';
    ctx.fillText(s.label[0], x + 52, 253); ctx.textAlign = 'left';
    ctx.fillStyle = '#fff3d6'; ctx.font = 'bold 20px Georgia';
    ctx.fillText(s.label, x + 86, 240);
    ctx.fillStyle = '#a8cce0'; ctx.font = '14px Verdana';
    ctx.fillText(spec.name + (s.side === 'hero' ? ' — your squadron' : ' — pirate'), x + 86, 262);
    ctx.fillStyle = '#eaf6ff'; ctx.font = '15px Verdana';
    ctx.fillText('Hull ' + s.hp + '/' + s.maxHp + '   Heading ' + DIRS[s.heading].name + '   Sail ' + s.sailLeft + '/' + spec.sail, x + 34, 292);
    ctx.fillText('Broadside ' + spec.broad + ' (flanks, range 3) · Bow ' + spec.bow, x + 34, 316);
  } else {
    ctx.fillStyle = '#a8cce0'; ctx.font = '15px Verdana';
    ctx.fillText(phase === 'enemy' ? 'Pirates manoeuvring…' : 'Select a ship.', x + 34, 252);
  }
  ctx.fillStyle = '#7ab8d9'; ctx.font = 'bold 12px Verdana';
  ctx.fillText('CAPTAIN\'S NOTES', x + 18, 368);
  ctx.fillStyle = '#cfe4f8'; ctx.font = '14px Verdana';
  ctx.fillText('Orange tiles: broadside arc · pale: bow chaser', x + 18, 390);
  ctx.fillText('Cross a stern for RAKING fire (+50% damage)', x + 18, 412);
  ctx.fillText('Ram: point your bow at an adjacent foe and click it', x + 18, 434);
  ctx.fillText('Reefs bite (6 hull) · islands block shot and sail', x + 18, 456);
  ctx.fillStyle = '#7ab8d9'; ctx.font = 'bold 12px Verdana';
  ctx.fillText('SHIP\'S LOG', x + 18, 486);
  ctx.font = '14px Verdana';
  log.slice(0, 3).forEach((line, i) => {
    ctx.fillStyle = i === 0 ? '#fff3d6' : 'rgba(207,228,248,' + (0.75 - i * 0.15) + ')';
    ctx.fillText(line, x + 18, 508 + i * 20);
  });
  for (const b of BUTTONS) {
    const disabled = phase !== 'player';
    ctx.fillStyle = disabled ? '#1c3044' : b.id === 'end' ? '#155a78' : '#1d3a52';
    rr(b.x, b.y, b.w, b.h, 9); ctx.fill();
    ctx.strokeStyle = '#4c9ec9'; ctx.lineWidth = 2; rr(b.x, b.y, b.w, b.h, 9); ctx.stroke();
    ctx.fillStyle = disabled ? '#5a7d99' : '#eaf6ff';
    ctx.font = 'bold ' + (b.id === 'end' ? 19 : 14.5) + 'px Verdana'; ctx.textAlign = 'center';
    ctx.fillText(b.label(), b.x + b.w / 2, b.y + b.h / 2 + 6); ctx.textAlign = 'left';
  }
  ctx.fillStyle = '#5a7d99'; ctx.font = '13px Verdana';
  ctx.fillText('Tab next ship · Q/E turn · H help · R restart', x + 18, 692);
}
function drawTopBar() {
  ctx.fillStyle = 'rgba(8,24,38,0.94)'; ctx.fillRect(0, 0, 780, 80);
  ctx.fillStyle = '#bfe9ff'; ctx.font = 'bold 25px Georgia'; ctx.textAlign = 'left';
  ctx.fillText('Broadside: Iron Seas', 20, 36);
  ctx.fillStyle = '#cfe4f8'; ctx.font = '15px Verdana';
  const msg = phase === 'title' ? 'Click to weigh anchor'
    : phase === 'enemy' ? 'Pirate turn — brace for broadsides!'
    : phase === 'over' ? 'Click to sail again.'
    : selected ? selected.label + ': sail with the blue dots, fire at red-ringed raiders.'
    : 'Select a ship.';
  ctx.fillText(msg, 20, 62);
  ctx.textAlign = 'right'; ctx.fillStyle = '#ffd76b'; ctx.font = 'bold 17px Verdana';
  ctx.fillText('TURN ' + turn, 760, 36); ctx.textAlign = 'left';
}
function drawOverlay() {
  if (phase === 'title') {
    ctx.fillStyle = 'rgba(6,18,30,0.55)'; ctx.fillRect(0, 80, 780, 500);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#bfe9ff'; ctx.font = 'bold 64px Georgia';
    ctx.shadowColor = '#4c9ec9'; ctx.shadowBlur = 22;
    ctx.fillText('BROADSIDE', 390, 290);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#eaf6ff'; ctx.font = 'italic 21px Georgia';
    ctx.fillText('iron seas · mind the wind · rake their sterns', 390, 332);
    ctx.font = 'bold 19px Verdana';
    if (Math.sin(time * 3) > -0.3) ctx.fillText('— click to weigh anchor —', 390, 394);
    ctx.font = '15px Verdana'; ctx.fillStyle = '#cfe4f8';
    ctx.fillText('Cannons fire from the flanks. Heading is everything.', 390, 436);
    ctx.textAlign = 'left';
  }
  if (showHelp) {
    ctx.fillStyle = 'rgba(6,18,30,0.94)'; rr(80, 105, 640, 460, 14); ctx.fill();
    ctx.strokeStyle = '#4c9ec9'; ctx.lineWidth = 2; rr(80, 105, 640, 460, 14); ctx.stroke();
    ctx.fillStyle = '#bfe9ff'; ctx.font = 'bold 28px Georgia'; ctx.fillText('Captain\'s manual', 120, 158);
    ctx.fillStyle = '#eaf6ff'; ctx.font = '16px Verdana';
    const lines = [
      'Click a ship, then a blue-dotted tile to sail there',
      '(the number is the sail cost) or a red-ringed raider',
      'to fire. Each ship sails and fires once per turn.',
      'Broadsides fire from the flanks at range 3; the bow',
      'chaser ahead is weak. Astern you cannot fire at all.',
      'Sail costs: tacking +1, backwards +2, into the wind',
      '+1. Turning in place (Q/E) costs 1. Wind veers often.',
      'Raking fire: shoot along a foe\'s keel from bow or',
      'stern for +50% damage. Ram an adjacent foe you face.',
      'Repair restores 14 hull (3-turn cooldown). Reefs deal',
      '6 damage. Islands block movement and cannon fire.',
    ];
    lines.forEach((s, i) => ctx.fillText(s, 120, 198 + i * 28));
  }
  if (banner && phase !== 'title') {
    const t = banner.t;
    const alpha = banner.small ? clamp(Math.min(t * 4, (1.6 - t) * 2), 0, 1) : clamp(t * 2, 0, 1);
    if (alpha > 0) {
      ctx.globalAlpha = alpha;
      if (!banner.small) { ctx.fillStyle = 'rgba(6,18,30,0.62)'; ctx.fillRect(0, 80, 780, 500); }
      ctx.textAlign = 'center';
      ctx.fillStyle = winner === 'foe' && !banner.small ? '#ff8a70' : '#ffd76b';
      ctx.font = 'bold ' + (banner.small ? 40 : 56) + 'px Georgia';
      ctx.shadowColor = '#000'; ctx.shadowBlur = 16;
      ctx.fillText(banner.text, 390, banner.small ? 320 : 300);
      ctx.shadowBlur = 0;
      if (banner.sub) { ctx.fillStyle = '#eaf6ff'; ctx.font = 'italic 19px Georgia'; ctx.fillText(banner.sub, 390, (banner.small ? 320 : 300) + 38); }
      if (!banner.small) { ctx.fillStyle = '#cfe4f8'; ctx.font = '15px Verdana'; ctx.fillText('Turns: ' + turn + ' · Raiders sunk: ' + sunk + ' — click to sail again', 390, 398); }
      ctx.textAlign = 'left'; ctx.globalAlpha = 1;
    }
  }
}
function draw() {
  ctx.save();
  if (shake > 0.2) ctx.translate((rnd() - 0.5) * shake, (rnd() - 0.5) * shake);
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0e2c42'); bg.addColorStop(1, '#081826');
  ctx.fillStyle = bg; ctx.fillRect(-10, -10, W + 20, H + 20);
  drawSea();
  drawArcs();
  ships.filter(s => s.alive).slice().sort((a, b) => a.py - b.py).forEach(drawShip);
  for (const b of balls) {
    if (b.t < 0) continue;
    const x = b.x1 + (b.x2 - b.x1) * b.t;
    const y = b.y1 + (b.y2 - b.y1) * b.t - Math.sin(b.t * Math.PI) * 26;
    ctx.fillStyle = b.color; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 6.29); ctx.fill();
  }
  for (const pt of particles) {
    ctx.globalAlpha = clamp(pt.life, 0, 1); ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(pt.px, pt.py, pt.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1; ctx.textAlign = 'center';
  for (const f of floaters) {
    ctx.globalAlpha = clamp(f.life, 0, 1);
    ctx.font = 'bold ' + (f.big ? 22 : 16) + 'px Verdana';
    ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineWidth = 4;
    ctx.strokeText(f.text, f.px, f.py);
    ctx.fillStyle = f.color; ctx.fillText(f.text, f.px, f.py);
  }
  ctx.globalAlpha = 1; ctx.textAlign = 'left';
  ctx.restore();
  drawTopBar();
  drawPanel();
  drawOverlay();
}
function update(dt) {
  time += dt;
  shake = Math.max(0, shake - dt * 22);
  if (banner) banner.t += dt;
  for (const s of ships) if (s.flash > 0) s.flash -= dt;
  floaters = floaters.filter(f => (f.life -= dt) > 0);
  floaters.forEach(f => { f.py -= dt * 32; });
  particles = particles.filter(p => (p.life -= dt) > 0);
  particles.forEach(p => { p.px += p.vx * dt; p.py += p.vy * dt; p.vy += 150 * dt; });
  for (let i = balls.length - 1; i >= 0; i--) {
    const b = balls[i]; b.t += dt * 2.4;
    if (b.t >= 1) { balls.splice(i, 1); if (b.onDone) b.onDone(); }
  }
  if (anim) {
    anim.t += dt * 3.4;
    const path = anim.path;
    const idx = Math.min(path.length - 2, Math.floor(anim.t));
    const frac = clamp(anim.t - idx, 0, 1);
    if (path.length >= 2 && idx >= 0) {
      const a = tilePx(path[idx].x, path[idx].y), b = tilePx(path[idx + 1].x, path[idx + 1].y);
      anim.ship.px = a.px + (b.px - a.px) * frac;
      anim.ship.py = a.py + (b.py - a.py) * frac;
      anim.ship.heading = path[idx + 1].heading;
    }
    if (anim.t >= path.length - 1) {
      const done = anim.done; anim = null; if (done) done();
    }
  }
}
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(innerWidth * dpr); canvas.height = Math.floor(innerHeight * dpr);
  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
}
window.addEventListener('resize', resize);
resize();

function stageShot(name) {
  setup();
  phase = 'player';
  const byLabel = l => ships.find(s => s.label === l);
  const move = (l, x, y, heading, hp) => {
    const s = byLabel(l); s.x = x; s.y = y; s.heading = heading;
    const p = tilePx(x, y); s.px = p.px; s.py = p.py;
    if (hp) s.hp = hp;
    return s;
  };
  if (name === 'play') {
    turn = 2;
    move('IRON DUKE', 3, 3, 0); move('KESTREL', 2, 2, 0); move('DART', 3, 5, 0);
    const r = ships.filter(s => s.kind === 'raider')[0];
    r.x = 7; r.y = 2; r.heading = 2; const p = tilePx(7, 2); r.px = p.px; r.py = p.py;
    selected = byLabel('IRON DUKE');
    say('Turn 2. 4 raiders remain.');
  } else if (name === 'end') {
    turn = 9; sunk = 4;
    ships.forEach(s => { if (s.side === 'foe') s.alive = false; });
    move('IRON DUKE', 6, 3, 0, 38); move('KESTREL', 5, 1, 1, 29); move('DART', 7, 5, 0, 21);
    phase = 'over'; winner = 'hero';
    banner = { text: 'THE SEAS ARE YOURS', sub: 'Every raider sleeps with the fishes.', t: 1 };
    say('RED MAW goes down with all hands!');
  } else { // cover: broadsides exchanged at close range
    turn = 4; wind = 1; sunk = 1;
    move('IRON DUKE', 6, 4, 0, 49);
    move('KESTREL', 3, 0, 1, 46);
    move('DART', 5, 6, 0, 27);
    move('RED MAW', 7, 3, 2, 35);
    const raiders = ships.filter(s => s.kind === 'raider');
    raiders[0].x = 6; raiders[0].y = 1; raiders[0].heading = 1;
    let p = tilePx(6, 1); raiders[0].px = p.px; raiders[0].py = p.py; raiders[0].hp = 28;
    raiders[1].alive = false;
    const cutter = ships.find(s => s.kind === 'cutter');
    cutter.x = 7; cutter.y = 5; cutter.heading = 3;
    p = tilePx(7, 5); cutter.px = p.px; cutter.py = p.py; cutter.hp = 19;
    selected = byLabel('IRON DUKE');
    hover = { x: 7, y: 3 };
    const p1 = tilePx(6, 4), p2 = tilePx(7, 3);
    for (let i = 0; i < 5; i++) {
      balls.push({ x1: p1.px, y1: p1.py - 10, x2: p2.px + ri(-16, 16), y2: p2.py - 6 + ri(-12, 12),
        t: 0.25 + i * 0.11, color: '#2a2a33', onDone: () => {} });
    }
    for (let i = 0; i < 12; i++) {
      particles.push({ px: p1.px + 28 + ri(-10, 10), py: p1.py + ri(-14, 14),
        vx: 40, vy: -18 - rnd() * 12, life: 1.1, color: 'rgba(230,235,240,0.8)', r: 6 + rnd() * 6 });
    }
    addFloater(7, 3, '-17', '#ffd76b', true);
    splash(7, 3, '#ffb84c', 16, 95);
    say('IRON DUKE fires a broadside into RED MAW for 17.');
    log.push('The wind veers to blow toward the South.');
    log.push('DART rakes the Cutter for 16 (raking!).');
  }
}
if (SHOT) stageShot(SHOT); else { setup(); phase = 'title'; }
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  update(dt); draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
