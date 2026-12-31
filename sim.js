/* Game rules. No drawing, no DOM, no clock: the same file can run on a game server.
   The world is plain JSON. step(world, inputs, dt) is the only way it changes.
   inputs = { playerId: { mx, mz, ax, az, fire, use, build, order, assist, jump, hit } }
     mx,mz  where to walk        ax,az  direction to shoot (a direction, never a screen position)
     use, build  true only on the tick the button goes down
     jump  true on the tick it is pressed      hit  true while the melee button is held
     assist  true for thumbs: help aim at a target that is close and in front
     order  a LADDER id for the crew to build, only on the tick it is given (same id again cancels) */
const Sim = (() => {
  /* What a stack turns into. It is the SHAPE that counts, not just the number of blocks.
     A pad is 2 x 2 and 2 high. Cells 0 1 / 2 3 are the ground (left to right, back to front); add 4 for the one on top.
     Any rotation or mirror image of a shape counts. Edit this table to change what makes what. */
  const LADDER = [
    { id: 'blaster', pts: 1, name: 'Blaster', make: 'weapon', cells: [0] },
    { id: 'rocket', pts: 4, name: 'Rockets', make: 'weapon', cells: [0, 1] },               // two side by side
    { id: 'minigun', pts: 3, name: 'Minigun', make: 'weapon', cells: [0, 4] },              // a tower of two
    { id: 'shotgun', pts: 2, name: 'Shotgun', make: 'weapon', cells: [0, 1, 4] },           // a step
    { id: 'grenade', pts: 2, name: 'Nades', make: 'weapon', cells: [0, 1, 2] },             // a flat corner
    { id: 'nuke', pts: 5, name: 'Big One', make: 'weapon', cells: [0, 1, 2, 4, 5], needs: true },   // an upright wall with a foot: one less than a tank; only works with an explosive crate in it
    { id: 'mate', name: 'Mate', make: 'unit', cells: [0, 1, 2, 3] },                // a flat square
    { id: 'tank', pts: 4, name: 'Tank', make: 'unit', cells: [0, 1, 2, 3, 4, 5] },          // a square with two on top
    { id: 'mech', pts: 5, name: 'Mech', make: 'unit', cells: [0, 1, 2, 3, 4, 5, 6, 7], needs: true },    // the full cube, with an explosive crate in it
    // The newer things. Different, not better: each is best at one job and poor at the rest.
    { id: 'hook', pts: 2, name: 'Hook', make: 'weapon', cells: [1, 2] },            // two corners, not touching
    { id: 'flame', pts: 2, name: 'Flamer', make: 'weapon', cells: [1, 2, 5] },      // the same with one on top
    { id: 'sniper', pts: 3, name: 'Sniper', make: 'weapon', cells: [0, 1, 2, 4] },  // a flat corner with a tower in the bend
    { id: 'jeep', pts: 2, name: 'Jeep', make: 'unit', cells: [0, 1, 4, 5] },        // an upright wall
    { id: 'magnet', pts: 3, name: 'Magnet', make: 'unit', cells: [0, 1, 2, 3, 4] }  // a flat square with one on top
  ];
  /* A loadout: what a team can build in this match. A Mate is always possible and costs nothing. Everything else has a
     price, and there is a limit on both how many and how much, so nobody brings all the big things. */
  const CLASSIC = ['blaster', 'rocket', 'minigun', 'shotgun', 'grenade', 'nuke', 'mate', 'tank', 'mech'], DECK = { slots: 8, points: 20, start: ['blaster', 'shotgun', 'rocket', 'minigun', 'flame', 'hook', 'jeep', 'tank'] };
  const priceOf = ids => ids.reduce((n, i) => n + (LADDER.find(l => l.id === i)?.pts || 0), 0);
  function checkDeck(ids) {
    const l = ids.filter(i => i !== 'mate').map(i => LADDER.find(l => l.id === i)), pts = priceOf(ids);
    const why = l.some(x => !x) || new Set(ids).size !== ids.length ? 'Something in here doesn’t exist' : l.length > DECK.slots ? `Only ${DECK.slots} items fit` : pts > DECK.points ? `${pts - DECK.points} ${pts - DECK.points === 1 ? 'point' : 'points'} too many` : !l.some(x => x.make === 'weapon' && x.n <= 2) ? 'Bring at least one weapon made from 1 or 2 crates' : '';
    return { ok: !why, why, pts, n: l.length };
  }
  // For the computer's teams: a different legal loadout every match, always with something that cracks armour.
  function dealDeck(roll, may = () => true) {
    const pool = LADDER.filter(l => l.id !== 'mate' && may(l.id)), pick = f => { const c = pool.filter(l => !got.includes(l.id) && f(l)); return c.length ? c[Math.floor(roll() * c.length)] : null; }, got = [];
    got.push(pick(l => l.make === 'weapon' && l.n <= 2).id); const b = pick(l => ['rocket', 'grenade', 'tank'].includes(l.id)); if (b) got.push(b.id); got.push(pick(l => l.make === 'unit' || l.id === 'nuke').id);
    while (got.length < DECK.slots) { const l = pick(l => priceOf(got) + l.pts <= DECK.points); if (!l) break; got.push(l.id); }
    return ['mate', ...got];
  }
  for (const l of LADDER) {                                    // every way round each shape can be built
    l.n = l.cells.length; l.ways = [];
    for (let m = 0; m < 2; m++) for (let q = 0; q < 4; q++) {
      const c = l.cells.map(i => { let x = i % 2, z = i % 4 >> 1; if (m) x = 1 - x; for (let k = 0; k < q; k++) [x, z] = [1 - z, x]; return x + 2 * z + (i > 3 ? 4 : 0); }).sort((a, b) => a - b);
      if (!l.ways.some(w => w.join() === c.join())) l.ways.push(c);
    }
  }
  /* range: how far a shot flies. lock: how near a target must be for aim assist to catch it.
     start: rounds in a new one. block: rounds from breaking one block. max: most you can hold.
     crate: how much one bullet takes off a loose block (they have 2). Explosives use their blast instead. */
  const GUNS = {
    blaster: { every: .2, speed: 27, dmg: 1.5, spread: .02, range: 13, lock: 9, start: 20, block: 20, max: 60, crate: .7 },
    rocket: { every: .8, speed: 17, dmg: 5, blast: 3.2, spread: 0, range: 12, lock: 8, start: 6, block: 4, max: 12 },
    minigun: { every: .065, speed: 30, dmg: 1, spread: .13, range: 11, lock: 8, start: 90, block: 40, max: 200, crate: .25 },
    grenade: { every: .7, dmg: 6, blast: 3.4, spread: .02, lob: true, range: 11, lock: 9.5, start: 6, block: 3, max: 12 },
    shotgun: { every: .75, speed: 27, dmg: 1.5, pellets: 7, spread: .24, range: 8, lock: 6.5, start: 10, block: 5, max: 25, crate: .5 },
    cannon: { every: 1, speed: 25, dmg: 6, blast: 3.6, spread: 0, range: 14, lock: 9, start: 8, block: 4, max: 16 },
    mechgun: { every: .11, speed: 32, dmg: 2.3, spread: .05, rocketEvery: 7, range: 13, lock: 9.5, start: 70, block: 30, max: 150, crate: 1 }
  };
  /* Advanced versions: what you get when an explosive crate is part of the stack. Same gun, new trick. */
  Object.assign(GUNS, {
    blaster_x: { ...GUNS.blaster, every: .24, dmg: 2, blast: 1.7, knock: .4, start: 24, block: 16 },             // bullets that burst
    rocket_x: { ...GUNS.rocket, dmg: 3.2, pellets: 3, spread: .22 },                                                       // three at once
    minigun_x: { ...GUNS.minigun, every: .05, dmg: 1.7, crate: .5, range: 14, start: 150, block: 60, max: 300 }, // faster, harder, further
    shotgun_x: { ...GUNS.shotgun, pellets: 12, spread: .34, dmg: 1.8, range: 11, lock: 8, start: 12, block: 6 }, // a wall of shot
    grenade_x: { ...GUNS.grenade, cluster: 5 },                                                                 // splits into five more
    cannon_x: { ...GUNS.cannon, dmg: 9, blast: 4.8 },
    mechgun_x: { ...GUNS.mechgun, dmg: 3, rocketEvery: 3, start: 110, max: 200 },
    nuke: { every: 1.6, speed: 11, dmg: 60, blast: 11, core: 5.5, spread: 0, range: 19, lock: 12, start: 1, block: 0, max: 2, heavy: .65 }   // one shot, then it's gone. core: only this close does it hurt; from there out to blast it just throws you. heavy: walking speed while you hold it
  });
  Object.assign(GUNS, {
    flame: { every: .07, speed: 11, dmg: .8, burn: 2, spread: .17, range: 4.9, lock: 5, start: 110, block: 45, max: 220, crate: .16 },       // melts anyone close, and they keep burning. Useless past five steps
    flame_x: { every: .06, speed: 13, dmg: 1.1, burn: 3, spread: .24, range: 6.6, lock: 6.5, start: 150, block: 55, max: 280, crate: .2 },
    sniper: { every: 1.5, speed: 46, dmg: 11, spread: 0, range: 25, lock: 14, start: 6, block: 3, max: 14, crate: 2 },                         // two hits and they're out, from anywhere. Hopeless when rushed
    sniper_x: { every: 1.25, speed: 50, dmg: 15, spread: 0, range: 30, lock: 16, start: 8, block: 3, max: 16, crate: 2 },
    hook: { every: 1.05, speed: 27, dmg: 1, hook: 1, spread: 0, range: 13, lock: 9, start: 14, block: 7, max: 28, crate: 0 },                  // hardly hurts: it yanks people, crates and stacks towards you
    hook_x: { every: .8, speed: 30, dmg: 2, hook: 2.4, spread: 0, range: 16, lock: 11, start: 18, block: 8, max: 32, crate: 0 },              // everything near where it lands
    jeepgun: { every: .14, speed: 30, dmg: 1.4, spread: .07, range: 12, lock: 9, start: 60, block: 25, max: 120, crate: .4 },
    jeepgun_x: { every: .11, speed: 32, dmg: 1.9, spread: .06, range: 13, lock: 9.5, start: 90, block: 35, max: 170, crate: .6 },
    magnetgun: { every: .95, speed: 26, dmg: 1, hook: 2.8, tow: 4, spread: 0, range: 16, lock: 12, start: 24, block: 10, max: 48, crate: 0 },
    magnetgun_x: { every: .7, speed: 29, dmg: 1.5, hook: 3.8, tow: 6, spread: 0, range: 19, lock: 14, start: 34, block: 14, max: 60, crate: 0 }
  });
  // Aim assist catches a target inside this half-angle of where you face, and lets go outside the wider one.
  const CATCH = Math.PI / 6, HOLD = Math.PI * .28, LET_GO = 1.2;
  const KINDS = {
    guy: { hp: 22, r: .5, speed: 7.2, muzzle: [.45, 1, .9] },
    mate: { hp: 22, r: .5, speed: 6.6, muzzle: [.45, 1, .9] },
    tank: { hp: 55, r: 1.35, speed: 6, muzzle: [0, 1.55, 2.3], gun: 'cannon', ride: true, wheels: true },
    jeep: { hp: 30, r: 1.15, speed: 9.4, muzzle: [0, 1.7, 1.5], gun: 'jeepgun', ride: true, wheels: true, worth: 3 },
    magnet: { hp: 45, r: 1.35, speed: 6.6, muzzle: [0, 2.1, 2.1], gun: 'magnetgun', ride: true, wheels: true, worth: 1.2 },
    mech: { hp: 100, r: 1.5, speed: 5.4, muzzle: [1.45, 2.9, 1.6], gun: 'mechgun', ride: true }
  };
  const GRAVITY = 26, JUMP = 9.4;                              // clears one block; from a block you can reach a rock
  const MELEE = { every: .38, reach: 1.7, arc: Math.PI / 2.8, dmg: 1.2, stun: .85, slide: 15, grip: 4.6, combo: 3, window: 3 }, BLOCK_HP = 2, HOT = { fuse: 3, blast: 4, dmg: 7, most: 2, every: 7 }, MAX_AMMO_BOXES = 10;
  // Grenades: air is the flight time to where you aimed; near, far limit the throw; usual is used when nothing says how far.
  // Golden crates: first team to bank the goal wins. next: seconds until another falls after one is banked. lock: how long a banked one can't be stolen.
  const GOLD = { toss: 9.6, throws: 7,                         // heavy: a throw is still quicker than carrying, but it takes several to cross the bowl
    goal: 5, many: 3, manyLock: 14, next: 16, reach: 2.3, lock: 6, slow: .78 };
  // Headquarters: red at ten o'clock, blue at four. hp: how much punishment one takes. crate: extra damage from an explosive crate.
  const HQ = { armour: g => /^nuke/.test(g) ? 1.6 : /^(rocket|grenade|cannon|blaster_x)/.test(g) ? 1 : /^mechgun/.test(g) ? .8 : .3, hp: 480, many: 280, three: { 1: .75, 2: 1.5, 3: 1.6 }, late: 240,   // bullets and slaps mostly bounce off
     r: 2.3, out: 19.4, crate: 4 };
  // Medipacks: now and then a crate broken open holds one instead of ammo. heal: share of full health it gives back.
  const MEDS = { chance: .4, heal: .25, most: 5 };
  const BOMB = { fuse: 1.5, air: .7, near: 3, far: 11, usual: 7, r: .25 };
  const PAD_R = 1.95, PAD_REACH = 3.6, FULL = 8, MAX_UNITS = 36, MAX_CREW = 5, RESPAWN = { solo: 4, friends: 3 }, SAFE = 4, SLAM = 5.5, REAR = 2, STAGGER = 2.6;
  const NAMES = { 1: ['Pip', 'Moss', 'Juno', 'Tate', 'Wren', 'Olli', 'Bex', 'Finn'], 2: ['Grit', 'Rusk', 'Vex', 'Dross', 'Kilo', 'Brack', 'Nox', 'Sal'], 3: ['Zuri', 'Echo', 'Indi', 'Lux', 'Nova', 'Remy', 'Skye', 'Yara'], 4: ['Basil', 'Fern', 'Huck', 'Jade', 'Clove', 'Perry', 'Reed', 'Twig'] }, WEAPONS = LADDER.filter(l => l.make === 'weapon' && !l.needs).map(l => l.id);
  /* ---- maps ----
     A height is always measured from the ground under it, so every rule here works as if the world were flat;
     the screen adds the terrain back, and loose things roll downhill. rocks: [x, z, radius, height]. */
  const spin = l => [...l, ...l.map(([x, z, ...q]) => [-x, -z, ...q])];           // half a map, turned round for the other team
  const row = (x, z, dx, dz, n) => Array.from({ length: n }, (_, i) => [x + dx * i, z + dz * i, .8, 1.15]);
  const quarter = l => [0, 1, 2, 3].flatMap(k => l.map(([x, z, ...q]) => [[x, z], [z, -x], [-x, -z], [-z, x]][k].concat(q)));      // a quarter of a map, turned round for four teams
  /* Which way each team's home lies from the middle: 1 at six o'clock, 2 at twelve, 3 at three, 4 at nine.
     out points from the middle to their pad, along points sideways past it. */
  const HOME = { 1: 0, 2: Math.PI, 3: Math.PI / 2, 4: -Math.PI / 2 }, tidy = n => Math.abs(n) < 1e-9 ? 0 : n;
  const out = t => ({ x: tidy(Math.sin(HOME[t])), z: tidy(Math.cos(HOME[t])) }), along = t => ({ x: tidy(Math.cos(HOME[t])), z: tidy(-Math.sin(HOME[t])) });
  const smooth = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  const MAPS = {
    bowl: { name: 'The Bowl', size: 24.4, height: (x, z) => 4.2 * smooth((Math.hypot(x, z) - 7) / 10),
      // Every gap is either shut or wide enough for a mech (3 across) with room to spare. Low walls lean against rocks so they never make a new squeeze.
      rocks: spin([[0, 10.2, 1.4, 2.1], [1.9, 10.2, .8, 1.15], [-1.9, 10.2, .8, 1.15], [8.4, 8.7, 1.8, 2.6], [-8.4, 8.7, 1.7, 2.4], [14.2, 0, 1.6, 2.4], [14.2, 2.1, .8, 1.15], [14.2, -2.1, .8, 1.15], [-14.6, 12.3, 1.8, 2.7], [8.8, 17.5, 1.5, 2.2]]),
      pads: [{ x: 0, z: 19.4, team: 1 }, { x: 0, z: -19.4, team: 2 }], drop: { r: 5.6, most: 20, every: 1, first: 16 }, targets: [], goal: 10, teams: true },
    // the same dish for three or four teams: every quarter identical, and mirrored, so no base has a better view
    arena: { name: 'The Bowl', size: 24.4, height: (x, z) => 4.2 * smooth((Math.hypot(x, z) - 7) / 10),
      rocks: quarter([[0, 10.2, 1.4, 2.1], [1.9, 10.2, .8, 1.15], [-1.9, 10.2, .8, 1.15], [8.9, 8.9, 1.7, 2.5], [-9.6, 16.6, 1.6, 2.5]]),
      pads: [1, 2, 3, 4].map(team => ({ x: out(team).x * 19.4, z: out(team).z * 19.4, team })), drop: { r: 6.2, most: 24, every: .7, first: 20 }, targets: [], goal: 10, teams: true },
    /* The Spinner: the pads stay put on the inside, and everything on the outer ring (headquarters, racks, whoever is standing there)
       goes round when it spins. Nothing else is fixed to the ring, so wherever it stops nobody is boxed in. */
    spinner: { name: 'The Spinner', size: 30, ring: 20.6, base: 25.4, land: [18.8, 13.2], height: (x, z) => 2.9 * smooth((Math.hypot(x, z) - 7) / 8),
      rocks: quarter([[0, 10.2, 1.4, 2.1], [1.9, 10.2, .8, 1.15], [-1.9, 10.2, .8, 1.15], [8.9, 8.9, 1.7, 2.5], [-6.9, 17.2, 1.4, 2.3]]),
      pads: [1, 2, 3, 4].map(team => ({ x: out(team).x * 16.2, z: out(team).z * 16.2, team })), drop: { r: 6, most: 22, every: .85, first: 18 }, targets: [], goal: 10, teams: true },
    yard: { name: 'Practice yard', size: 22, square: true, height: () => 0,
      rocks: [[-9, -7, 1.7], [10, -9, 2.1], [-13, 8, 1.9], [8, 9, 1.4], [0, -15, 1.5], [16, 3, 1.3], [-4, 14, 1.6]].map(([x, z, R]) => [x, z, R, R * 1.3]),
      pads: [{ x: 0, z: 0, team: 1 }, { x: -7, z: 0, team: 1 }], drop: { r: 17, most: 20, every: 1.2, first: 20 },
      targets: [[-6, -13, 0], [5, -12, 3], [14, -15, 0], [-16, -14, 0], [-17, 0, 4], [18, -4, 0], [15, 11, 3], [-10, 16, 0], [4, 18, 4], [19, 18, 0]], goal: 100 }
  };
  const mapOf = w => MAPS[w.map], ground = (w, x, z) => mapOf(w).height(x, z);
  const topOf = (w, [a, b, , h], x, z) => ground(w, a, b) + h - ground(w, x, z);  // how far a rock sticks up, seen from (x, z)
  /* ---- the spinning ring ----
     Where it is comes straight from the clock, so every screen in an online match works out the same angle for the same moment.
     a: where it rests, by: how far the next spin goes, at: when that starts. */
  const RING = { every: 30, spin: 5, warn: 3, drag: 17, shove: 2.3 };
  const spinning = w => !!w.ring && w.t >= w.ring.at && w.t < w.ring.at + RING.spin;
  const ringAngle = w => { if (!w.ring) return 0; const p = Math.max(0, Math.min(1, (w.t - w.ring.at) / RING.spin)); return w.ring.a + w.ring.by * p * p * (3 - 2 * p); };
  const ringPace = w => { if (!spinning(w)) return 0; const p = (w.t - w.ring.at) / RING.spin; return w.ring.by * 6 * p * (1 - p) / RING.spin; };
  const onRing = (w, o) => !!w.ring && Math.hypot(o.x, o.z) > mapOf(w).ring;
  const ringSpot = (w, team) => { const a = HOME[team] + ringAngle(w), R = mapOf(w).base; return { x: Math.sin(a) * R, z: Math.cos(a) * R }; };
  function placeRing(w) { if (w.ring) for (const t of w.targets) if (t.hq) Object.assign(t, ringSpot(w, t.team)); }
  // One to two times round, either way, stopping anywhere at all. Never where it started: that would feel like nothing happened.
  function nextSpin(w) { let q; do { q = 1.1 + rnd(w) * .95; } while (Math.abs(q - Math.round(q)) < .08); return q * Math.PI * 2 * (rnd(w) < .5 ? -1 : 1); }
  // Dragged round, though not as fast as the floor itself, and worked towards the inside edge. A jump gets your feet off it.
  function drag(w, o, dt, k = 1) {
    const v = ringPace(w), r = Math.hypot(o.x, o.z); if (!v || r < mapOf(w).ring || (o.y || 0) > .8) return false;
    const go = Math.max(-RING.drag, Math.min(RING.drag, v * r)) * k * dt, inw = RING.shove * Math.min(1, Math.abs(v)) * k * dt, x = o.x / r, z = o.z / r; o.x += z * go - x * inw; o.z += -x * go - z * inw; return true;
  }
  function turnRing(w, dt) {
    const R = w.ring; if (R.hold && !spinning(w)) { R.at = w.t + RING.every; R.told = 0; } const left = R.at - w.t; if (left <= RING.warn && !R.told) { R.told = 1; say(w, 'spinsoon', { in: RING.warn }); } if (left <= 0 && R.told < 2) { R.told = 2; say(w, 'spin', { by: R.by }); }
    if (w.t >= R.at + RING.spin) { R.a = (R.a + R.by) % (Math.PI * 2); R.by = nextSpin(w); R.at += RING.every; R.told = 0; placeRing(w); return say(w, 'spun', {}); }
    placeRing(w); const v = ringPace(w); if (!v) return;
    for (const b of w.blocks) if (!b.held && b.y < 1.3) drag(w, b, dt, .9);
    for (const p of w.pickups) { const x = p.x, z = p.z; if (drag(w, p, dt, .9) && p.x0 !== undefined) { p.x0 += p.x - x; p.z0 += p.z - z; } }
    for (const f of w.fx) if (f.kind === 'peel' || f.kind === 'mystery' || f.kind === 'chicken') drag(w, f, dt, .9);
    if (Math.abs(v) > .35) for (const t of w.targets) if (t.hq && t.hp > 0) for (const u of w.units) if (!u.riding && !u.held && u.y < 4 && !(u.swept > w.t) && Math.hypot(u.x - t.x, u.z - t.z) < t.r + size(u) + .3) {      // a building coming round at speed bats you off the ring
      const r = Math.hypot(u.x, u.z) || 1, x = u.x / r, z = u.z / r, s = Math.sign(v); u.swept = w.t + 1; fling(w, { team: 0 }, u, z * s * 15 - x * 17, -x * s * 15 - z * 17, 9, .6); }
  }
  function confine(w, o) {                                     // keeps something inside the map; true if it hit the edge
    const m = mapOf(w);
    if (m.square) { const x = o.x, z = o.z; o.x = Math.max(-m.size, Math.min(m.size, x)); o.z = Math.max(-m.size, Math.min(m.size, z)); return x !== o.x || z !== o.z; }
    const d = Math.hypot(o.x, o.z); if (d <= m.size) return false; o.x *= m.size / d; o.z *= m.size / d; return true;
  }

  const rnd = w => { w.seed = (w.seed * 1664525 + 1013904223) >>> 0; return w.seed / 4294967296; };
  const id = w => ++w.lastId;
  const say = (w, type, data) => w.events.push({ type, ...data });
  const filled = p => p.cells.reduce((a, c, i) => (c && a.push(i), a), []);
  const count = p => filled(p).length;
  const padTop = p => p.cells.some((c, i) => c && i > 3) ? 2.6 : count(p) ? 1.4 : 0;
  const isHot = p => p.cells.includes('boom');                 // an explosive crate is in the stack
  const inDeck = p => { const d = p.deck || CLASSIC; return LADDER.filter(l => d.includes(l.id)); };
  const shapeOf = p => { const have = filled(p).join(); return inDeck(p).find(l => l.ways.some(w => w.join() === have)); };
  const recipe = p => { const l = shapeOf(p); return l && (!l.needs || isHot(p)) ? l : undefined; };
  const possible = (p, l) => { const have = filled(p); return l.ways.some(w => have.every(i => w.includes(i))); };   // can this still become that?
  const colAt = (p, c) => [p.x + (c % 2 ? .62 : -.62), p.z + (c > 1 ? .62 : -.62)];
  // Which cell a character is dealing with: the column under the mouse, or, on a touch screen, the one they stand nearest to.
  function cellFor(p, u, taking) {
    let [x, z] = [u.x, u.z]; if (u.pt && Math.hypot(u.pt[0] - p.x, u.pt[1] - p.z) < 3) [x, z] = u.pt;
    const cols = [0, 1, 2, 3].filter(c => taking ? p.cells[c] : !p.cells[c + 4]).sort((a, b) => { const [ax, az] = colAt(p, a), [bx, bz] = colAt(p, b); return Math.hypot(ax - x, az - z) - Math.hypot(bx - x, bz - z); });
    const c = cols[0]; if (c === undefined) return -1;
    return taking ? (p.cells[c + 4] ? c + 4 : c) : p.cells[c] ? c + 4 : c;
  }
  // For the crew: the way round that fits what is already there best, the next cell to fill, and any block in the wrong place.
  function guide(p, l) {
    const have = filled(p), way = [...l.ways].sort((a, b) => b.filter(i => have.includes(i)).length - a.filter(i => have.includes(i)).length)[0];
    return { next: way.find(i => !p.cells[i]) ?? -1, wrong: have.filter(i => !way.includes(i)).pop() ?? -1 };
  }

  const HQ_AT = { 2: { 1: 4, 2: 10 }, more: { 1: 5, 2: 11, 3: 2, 4: 8 } };        // where on the clock each headquarters stands. With three or four teams, always one hour anticlockwise of its own pad
  // No enemies: a shooting range. [x, z, how far it slides, armoured]. Near ones, far ones, movers, a cluster for explosives.
  const RANGE = [[-4, -5.6, 0], [4.4, -5.6, 0], [-9.5, 1.5, 2], [9.5, -2.5, 2], [0, -14.6, 5], [-13.8, -9.5, 0], [13.6, -7.6, 0], [4.6, -20, 0], [6.4, -21.2, 0], [7, -19.2, 0], [-3, -20.5, 0, 1], [19.5, 3.4, 0, 1], [-19.6, -4, 0], [-19.4, 5, 0], [20.4, -5.6, 0], [-14.6, -14, 2]];
  function create(seed = 7, map = 'yard', mode = 'solo', game = 'kills', sides = 2, decks = null, bots = null, picks = null) {     // mode 'friends': players share a team, start together and come back after a knock-out
    if (map === 'bowl' && sides > 2) map = 'arena'; if (sides === 1) game = 'practice'; const m = MAPS[map], zero = () => ({ 1: 0, 2: 0, 3: 0, 4: 0 }), w = { v: 16, fx: [], moon: 0, teams: [1, 2, 3, 4].slice(0, m.teams ? sides : 2), out: {}, map, mode, game, goldIn: 22, kills: zero(), aid: zero(), seed, lastId: 0, t: 0, players: {}, units: [], dead: [], blocks: [], shots: [], bombs: [], pickups: [], targets: [], score: zero(), minds: {}, over: null,
      pads: m.pads.filter(p => !m.teams || p.team <= sides).map(p => ({ ...p, cells: Array(8).fill(null), info: Array(8).fill(null), plan: null, touch: -99 })), smashed: 0, goal: game === 'gold' ? (sides > 2 ? GOLD.many : GOLD.goal) : sides === 1 ? 1e9 : m.goal, won: 0, drop: 0, hotIn: m.teams ? 5 : 0, events: [] };
    m.targets.forEach(([x, z, slide], i) => {
      const big = i % 4 === 3;
      w.targets.push({ id: id(w), x, z, x0: x, slide, big, hp: big ? 12 : 3, max: big ? 12 : 3, back: 0 });
    });
    if (game === 'practice') for (const [x, z, slide, big] of RANGE) w.targets.push({ id: id(w), x, z, x0: x, slide, big: !!big, hp: big ? 14 : 3, max: big ? 14 : 3, back: 0 });
    if (game === 'hq') for (const t of w.teams) { const a = (sides > 2 ? HQ_AT.more : HQ_AT[2])[t] * 30 * Math.PI / 180; w.targets.push({ id: id(w), hq: true, team: t, r: HQ.r, big: true, x: Math.sin(a) * HQ.out, z: -Math.cos(a) * HQ.out, x0: Math.sin(a) * HQ.out, slide: 0, y: 0, hp: sides > 2 ? HQ.many : HQ.hp, max: sides > 2 ? HQ.many : HQ.hp, back: 0 }); }
    // three teams leave a gap at nine o'clock: purple, in the middle, is hit from both sides, and blue has the quiet corner. Tougher walls even it out
    if (game === 'hq' && sides === 3) for (const t of w.targets) t.hp = t.max = Math.round(HQ.many * HQ.three[t.team]);
    for (let i = 0; i < m.drop.first; i++) rain(w, .6, m.teams && i % 9 === 4 ? 'boom' : 'plain');
    if (decks) { let q = (seed * 48271 + 11) % 2147483647; const roll = () => (q = q * 48271 % 2147483647) / 2147483647; for (let i = 0; i < 3; i++) roll(); for (const p of w.pads) p.deck = decks[p.team] ? ['mate', ...decks[p.team].filter(i => i !== 'mate')] : dealDeck(roll); }     // its own dice, so a loadout never changes anything else about a match
    if (m.teams) for (const t of w.teams) w.minds[t] = { greed: rnd(w), nerve: rnd(w), trick: rnd(w), next: 0, stance: 'skirmish', why: '' };   // every match, a different temper
    if (bots) w.bots = bots;                                   // which teams the computer fields. A team that isn't listed stays empty until a player joins it
    if (m.ring) { w.ring = { a: 0, by: 0, at: RING.every, told: 0 }; w.ring.by = nextSpin(w); placeRing(w); if (sides === 3) for (const t of w.targets) t.hp = t.max = Math.round(HQ.many * [0, 1, .9, 1.8][t.team]); }
    if (picks) { let q = (seed * 69621 + 7) % 2147483647; const roll = () => (q = q * 48271 % 2147483647) / 2147483647; for (let i = 0; i < 3; i++) roll(); w.picks = {}; for (const t of w.teams) w.picks['t' + t] = dealPicks(roll); for (const k in picks) w.picks[k] = checkPicks(picks[k]); }      // killstreaks: 'p1' is a player's own choice, 't2' what team 2's crew use
    w.events = [];
    return w;
  }
  function addBlock(w, x, z, y, type = 'plain') {
    const b = { id: id(w), type, x, y, z, vx: 0, vy: 0, vz: 0 };
    w.blocks.push(b); return b;
  }
  /* A block is { type, hp, fuse } wherever it is: loose, in someone's hands (u.carry + u.load) or on a pad
     (cells + info). These move it between the three without losing its damage or its countdown. */
  const infoOf = b => ({ hp: b.hp, fuse: b.fuse, who: b.who });
  function hold(w, u, b) { u.carry = b.type; u.load = infoOf(b); w.blocks.splice(w.blocks.indexOf(b), 1); }
  function letGo(w, u, x, y, z, vx, vy, vz) {
    const b = addBlock(w, x, z, y, u.carry); Object.assign(b, u.load, { vx, vy, vz }); u.carry = u.load = null; return b;
  }
  function lift(w, u, p, i) { u.carry = p.cells[i]; u.load = p.info[i] || {}; p.cells[i] = p.info[i] = null; }
  function knockOff(w, p, i, vx, vy, vz) {                     // off a pad and onto the ground; whatever was on top drops into its place
    const [x, z] = colAt(p, i % 4), b = addBlock(w, x, z, i > 3 ? 2 : .8, p.cells[i]); Object.assign(b, p.info[i], { vx, vy, vz, off: .5 });
    if (b.type !== 'boom') b.hp = undefined;
    p.cells[i] = p.info[i] = null;
    if (i < 4 && p.cells[i + 4]) { p.cells[i] = p.cells[i + 4]; p.info[i] = p.info[i + 4]; p.cells[i + 4] = p.info[i + 4] = null; }
    return b;
  }
  // Explosive crates: at zero hp they start ticking instead of breaking.
  function light(w, b, x, y, z, who) { if (b.fuse === undefined) { b.fuse = HOT.fuse; b.who = who; say(w, 'lit', { x, y, z }); } }
  function damage(w, type, b, n, x, y, z, who) {                    // true if an ordinary block just came apart
    if (type === 'gold') return false;                         // golden crates can be thrown about but never broken
    b.hp = (b.hp ?? BLOCK_HP) - n; if (b.hp > .001) return false;
    if (type === 'boom') { b.hp = 0; light(w, b, x, y, z, who); return false; }
    return true;
  }
  // Every crate that is ticking right now, wherever it is. The screen draws the countdown from this.
  function ticking(w) {
    const out = [];
    for (const b of w.blocks) if (b.fuse !== undefined) out.push({ key: 'b' + b.id, b, x: b.x, y: b.y, z: b.z });
    for (const u of w.units) if (u.carry && u.load && u.load.fuse !== undefined) out.push({ key: 'u' + u.id, b: u.load, unit: u, x: u.x, y: u.y + 2.4, z: u.z });
    for (const p of w.pads) p.info.forEach((f, i) => { if (p.cells[i] && f && f.fuse !== undefined) { const [x, z] = colAt(p, i % 4); out.push({ key: 'p' + p.x + i, b: f, pad: p, cell: i, x, y: i > 3 ? 2 : .8, z }); } });
    return out;
  }
  function tick(w, dt) {
    for (const c of ticking(w)) {
      const was = Math.ceil(c.b.fuse); c.b.fuse -= dt;
      if (Math.ceil(c.b.fuse) < was && c.b.fuse > 0) say(w, 'beep', { n: Math.ceil(c.b.fuse), x: c.x, z: c.z });
      if (c.b.fuse > 0) continue;
      let yaw = 0;
      if (c.unit) { c.unit.carry = c.unit.load = null; yaw = c.unit.yaw; }
      else if (c.pad) { if (c.pad.info[c.cell] !== c.b) continue; c.pad.cells[c.cell] = c.pad.info[c.cell] = null; if (c.cell < 4 && c.pad.cells[c.cell + 4]) knockOff(w, c.pad, c.cell + 4, 0, 8, 0); }
      else { const i = w.blocks.indexOf(c.b); if (i < 0) continue; w.blocks.splice(i, 1); }
      const who = c.b.who || {}; boom(w, { by: who.by || 0, team: who.team || 0, any: true, ...(who.k ? { k: true, gun: who.gun } : {}), x: c.x, y: c.unit ? 1 : c.y, z: c.z, vx: -Math.sin(yaw), vz: -Math.cos(yaw), blast: HOT.blast, dmg: HOT.dmg, crate: true });
    }
  }
  // How badly a team needs a hand: kills behind, plus being outnumbered. Some crates then land by its pad instead of in the middle.
  function need(w, t) {
    if (!mapOf(w).teams || w.t < 12 || w.out[t] || !others(w, t).length) return 0; const size = q => w.units.filter(u => u.team === q && person(u)).length;
    return Math.max(0, -edge(w, t)) + Math.max(0, Math.max(...others(w, t).map(size)) - size(t) - 1) * 1.2;
  }
  function rain(w, y, type = 'plain') {
    const m = mapOf(w), weak = m.teams && w.t > 1 ? w.teams.filter(t => need(w, t) >= 2).sort((a, b) => need(w, b) - need(w, a))[0] || 0 : 0;
    if (weak && rnd(w) < Math.min(.5, .1 + need(w, weak) * .07)) {
      const p = w.pads.find(p => p.team === weak), near = w.blocks.filter(b => Math.hypot(b.x - p.x, b.z - p.z) < 9).length;
      if (near < 5) for (let i = 0; i < 20; i++) { const a = rnd(w) * 6.283, d = 4 + rnd(w) * 3.6, o = out(weak), sx = Math.sin(a) * d * 1.4, sz = Math.cos(a) * d * .6, x = p.x + (o.z ? sx : sz), z = p.z + (o.z ? sz : sx); if (Math.hypot(x, z) > m.size - 1.2 || Math.hypot(x, z) < 15.5 || m.rocks.some(([a, b, r]) => Math.hypot(x - a, z - b) < r + 1)) continue; w.aid[weak]++; say(w, 'supply', { team: weak, x, z }); return addBlock(w, x, z, y, type); }
    }
    for (let i = 0; i < 30; i++) {
      const a = rnd(w) * 6.283, q = m.drop.r * Math.sqrt(rnd(w)), x = m.square ? (rnd(w) * 2 - 1) * m.drop.r : Math.sin(a) * q, z = m.square ? (rnd(w) * 2 - 1) * m.drop.r : Math.cos(a) * q;
      if (w.pads.some(p => Math.hypot(x - p.x, z - p.z) < 3.4) || m.rocks.some(([a, b, r]) => Math.hypot(x - a, z - b) < r + 1.2) || (y < 1 && w.blocks.some(b => Math.hypot(x - b.x, z - b.z) < 1.25))) continue;
      return addBlock(w, x, z, y, type);
    }
  }
  function addUnit(w, kind, x, z, team, owner) {
    const u = { id: id(w), kind, team, owner, x, z, y: 0, vy: 0, hitCool: 0, swings: 0, reach: 0, stun: 0, jumpAt: -1, kx: 0, kz: 0, yaw: Math.PI, aim: Math.PI, walked: 0, hp: KINDS[kind].hp, max: KINDS[kind].hp, hurtAt: -99, safe: 0, ai: kind === 'mate', role: '', side: 1, gun: KINDS[kind].gun || null, ammo: KINDS[kind].gun ? GUNS[KINDS[kind].gun].start : 0, lock: null,
      cool: 0, shots: 0, carry: null, load: null, riding: null, driver: null, born: w.t };
    if (kind === 'mate') { const names = NAMES[team] || NAMES[1], used = [...w.units, ...w.dead].map(v => v.name); u.name = names.find(n => !used.includes(n)) || names[u.id % names.length]; }
    w.units.push(u); return u;
  }
  const homes = (t, w) => [0, -3, 3, -6, 6].map(q => { const o = out(t), R = w && mapOf(w).land?.[0] || 22.3; if (R < 22) q *= .8; return o.z ? { x: q, z: R * o.z } : { x: R * o.x, z: q }; });
  const NOBODY = { x: 0, z: -19.4, team: 0, cells: Array(8).fill(null), info: Array(8).fill(null), plan: null, touch: -99 };        // stands in for an enemy pad when there are no enemies
  // The other teams still in the match.
  const others = (w, t) => w.teams.filter(q => q !== t && !w.out[q]);
  /* With more than one enemy a team has a favourite to go after, and stays on it for a while: whoever is close, weak,
     ahead, holding the gold, or was last seen hitting their headquarters. Everybody else still gets shot on sight. */
  function rival(w, t) {
    const l = others(w, t), m = w.minds[t]; if (l.length < 2) return l[0] || t;                       // nobody else here: practising
    if (l.includes(m.rival) && w.t < m.rivalAt) return m.rival;
    const home = w.pads.find(p => p.team === t), g = goldNow(w); let best = 0, top = -1e9;
    for (const q of l) {
      const p = w.pads.find(p => p.team === q), h = w.game === 'hq' ? hqOf(w, q) : p; let s = rnd(w) * 4 - Math.hypot(h.x - home.x, h.z - home.z) / 14 - strength(w, q) * .3 - w.teams.filter(k => k !== t && !w.out[k] && w.minds[k].rival === q).length * 3 + (q === m.rival ? 1.5 : 0) + (m.grudge === q && w.t - m.grudgeAt < 20 ? 3 : 0);
      if (w.game === 'hq') s += w.teams.length === 3 && h.hp > h.max * .3 ? h.hp / h.max * 4 + strength(w, q) * .5 : (1 - h.hp / h.max) * 5;      // three teams: two against the strongest, or the one left alone always wins
      else s += (w.score[q] - w.score[t]) * (w.game === 'gold' ? 1.4 : .5) + (w.game === 'gold' && w.score[q] > 0 ? 2 : 0) + (g && g.team === q ? 6 : 0);
      if (s > top) { top = s; best = q; }
    }
    m.rivalAt = w.t + 9; return m.rival = best;
  }
  const facing = t => t === 2 ? 0 : HOME[t] + Math.PI;        // looking at the middle
  function join(w, pid, team = 1) {
    const teams = mapOf(w).teams, n = Object.keys(w.players).length, u = addUnit(w, 'guy', teams ? 0 : n * 2, teams ? homes(team, w)[0].z : 5.2, team, pid);
    w.players[pid] = u.id; u.name = n ? 'Friend ' + n : 'You';
    if (!teams) addUnit(w, 'mate', u.x - 3, 5.6, team, pid);
    else {                                                     // one character each; more have to be built. Friends all start together, against as many opponents.
      const i = Object.keys(w.players).length - 1, h = homes(team, w)[i % 5]; Object.assign(u, { x: h.x, z: h.z, base: true });
      if (team !== 1) u.yaw = u.aim = facing(team);
      // the computer fields as many as the biggest team of players
      const on = {}; for (const p in w.players) { const v = me(w, p); if (v) on[v.team] = (on[v.team] || 0) + 1; } const most = Math.max(...Object.values(on));
      if (w.mode === 'friends' || i === 0) for (const t of w.bots || w.teams) if (t !== team && !(w.bots && crowd(w, t).filter(v => v.base).length >= most)) { const g = homes(t, w)[i % 5], m = addUnit(w, 'mate', g.x, g.z, t, null); m.base = true; m.yaw = m.aim = facing(t); }
    }
    return u;
  }
  const unit = (w, i) => w.units.find(u => u.id === i);
  const me = (w, pid) => unit(w, w.players[pid]) || w.dead.find(u => u.id === w.players[pid]);
  const played = (w, u) => Object.keys(w.players).find(p => w.players[p] === u.id);   // which player is this, if any
  const isDead = (w, u) => w.dead.includes(u);
  const person = u => !KINDS[u.kind]?.ride;
  // Everything a team may shoot at: enemy characters, their machines, practice targets.
  const foes = (w, team, hq) => [...w.units.filter(u => u.team !== team && !u.riding && u.safe < w.t && (person(u) || u.driver !== null)), ...w.targets.filter(t => t.hp > 0 && (t.hq ? hq && t.team !== team : true))];
  const hqOf = (w, team) => w.targets.find(t => t.hq && t.team === team);
  const open = (t, s) => t.hp > 0 && (!t.hq || s.any || t.team !== s.team), wide = t => t.r || (t.big ? 1.25 : .85);   // can this shot hit that target, and how big is it
  // How far ahead a team is, in kills or the nearest thing to it.
  const edge = (w, t) => w.game === 'hq' ? (hqOf(w, t).hp / hqOf(w, t).max - Math.max(0, ...others(w, t).map(q => hqOf(w, q).hp / hqOf(w, q).max))) * 9 : (w.score[t] - Math.max(0, ...others(w, t).map(q => w.score[q]))) * (w.game === 'gold' ? 1.6 : 1);
  // What a player's body is right now: themselves, or the thing they climbed into.
  const body = (w, pid) => { const u = me(w, pid); return u && u.riding ? unit(w, u.riding) : u; };

  /* The rack beside each pad where golden crates are banked. Carry one there, or throw it in. Anyone else can lift one back out. */
  const rackOf = (w, team) => { if (w.ring) return { ...ringSpot(w, team), team }; const p = w.pads.find(p => p.team === team); const c = along(team); return { x: p.x + c.x * 4.6, z: p.z + c.z * 4.6, team }; };
  const goldNow = w => { if (w.game !== 'gold') return null; const b = w.blocks.find(b => b.type === 'gold'); if (b) return { loose: b, x: b.x, z: b.z }; const u = w.units.find(u => u.carry === 'gold'); return u ? { by: u, team: u.team, x: u.x, z: u.z } : null; };
  function bank(w, team, by) {
    if (w.over) return; w.score[team]++; w.lock = { ...(w.lock || {}), [team]: w.t + (w.teams.length > 2 ? GOLD.manyLock : GOLD.lock) }; const q = rackOf(w, team); say(w, 'bank', { team, by: by ? by.name : null, unit: by ? by.id : 0, x: q.x, z: q.z, n: w.score[team] });
    if (!goldNow(w)) w.goldIn = GOLD.next; if (w.score[team] >= w.goal) { w.over = { team, t: w.t }; say(w, 'over', { team }); }
  }
  function goldRules(w, dt) {
    if (w.game !== 'gold' || w.over) return;
    for (const u of [...w.units]) if (u.carry === 'gold') { const q = rackOf(w, u.team); if (Math.hypot(u.x - q.x, u.z - q.z) < GOLD.reach) { u.carry = u.load = null; u.golds = (u.golds || 0) + 1; bank(w, u.team, u); scoreStreak(w, u); } }
    for (const b of [...w.blocks]) if (b.type === 'gold' && b.y < 2.4 && !spinning(w)) for (const t of w.teams) { const q = rackOf(w, t); if (Math.hypot(b.x - q.x, b.z - q.z) < 1.8 && w.blocks.includes(b)) { w.blocks.splice(w.blocks.indexOf(b), 1); const by = unit(w, b.from); bank(w, t, by && by.team === t ? by : null); } }
    if (!goldNow(w) && (w.goldIn -= dt) <= 0) { w.goldIn = GOLD.next; const a = rnd(w) * 6.283, d = rnd(w) * 2.5; addBlock(w, Math.sin(a) * d, Math.cos(a) * d, 17, 'gold'); say(w, 'gold', { x: 0, z: 0 }); }
  }
  const padNear = (w, u, reach = PAD_REACH, anyone) => w.pads.filter(p => (anyone || p.team === u.team) && Math.hypot(p.x - u.x, p.z - u.z) < reach)
    .sort((a, b) => Math.hypot(a.x - u.x, a.z - u.z) - Math.hypot(b.x - u.x, b.z - u.z))[0];
  const byId = i => LADDER.find(l => l.id === i);

  // What pressing "use" would do. The screen reads this too, to show the right hint.
  function useTarget(w, u) {
    if (u.riding) return { what: 'exit' };
    const pad = padNear(w, u);
    if (u.carry === 'gold') return { what: 'drop' };
    if (u.carry) {
      if (!pad || count(pad) >= FULL) return { what: 'drop' };
      const g = pad.plan?.ordered ? guide(pad, byId(pad.plan.id)).next : -1;   // helping the crew: it goes where they need it
      return { what: 'place', pad, cell: g >= 0 ? g : cellFor(pad, u) };
    }
    if (w.game === 'gold') { const q = nearest(others(w, u.team).filter(t => w.score[t] > 0).map(t => rackOf(w, t)), u) || rackOf(w, others(w, u.team)[0] || u.team); if (q.team !== u.team && w.score[q.team] > 0 && Math.hypot(u.x - q.x, u.z - q.z) < GOLD.reach + .4) return { what: 'steal', team: q.team, locked: (w.lock?.[q.team] || 0) > w.t }; }
    let best = null, d = 1.9;
    for (const b of [...w.blocks].sort((a, b) => (b.type === 'gold') - (a.type === 'gold'))) { if (best && best.type === 'gold') break; const k = Math.hypot(b.x - u.x, b.z - u.z); if (k < d && b.y < 2) { d = k; best = b; } }
    const lying = nearest(w.pickups.filter(p => swappable(w, u, p)), u, 1.9);     // a gun on the floor: whichever is closer, it or the crate, is what the button is for
    // With a loaded gun in hand you probably came for the crate: the gun only wins if you are standing right on it.
    const gap = o => Math.hypot(o.x - u.x, o.z - u.z), content = lying && best && !u.ai && u.gun && u.ammo > 0 && u.gun !== lying.gun && (gap(lying) > .8 || gap(best) - gap(lying) < .8);
    if (lying && !content && !(best && (best.type === 'gold' || Math.hypot(best.x - u.x, best.z - u.z) < Math.hypot(lying.x - u.x, lying.z - u.z)))) return { what: 'arm', gun: lying };
    if (best) return { what: 'grab', block: best };
    const v = nearest(w.units.filter(v => KINDS[v.kind].ride && v.driver === null && Math.hypot(v.x - u.x, v.z - u.z) < KINDS[v.kind].r + 1.8), u);     // whoever's it was: empty means free
    if (v) return { what: 'enter', unit: v };
    const from = padNear(w, u, PAD_REACH, true);               // you can help yourself to anybody's pad
    if (from && count(from)) return { what: 'take', pad: from, cell: cellFor(from, u, true) };
    return null;
  }
  function put(w, u, pad, cell) {
    if (!u.ai) pad.touch = w.t; pad.cells[cell] = u.carry; pad.info[cell] = u.load || {}; u.carry = u.load = null; const [x, z] = colAt(pad, cell % 4); say(w, 'place', { n: count(pad), x, z, top: cell > 3 });
  }
  function toss(w, u, dir) {                                    // throw what you are holding, a good long way
    const s = Math.sin(dir), c = Math.cos(dir), v = u.carry === 'gold' ? GOLD.toss : 15, b = letGo(w, u, u.x + s * .9, u.y + 2, u.z + c * .9, s * v, v < 15 ? 6.4 : 7.5, c * v); b.from = u.id; u.cool = Math.max(u.cool, .35); say(w, 'toss', { unit: u.id, x: u.x, z: u.z });
  }
  function steal(w, u, from) {
    if ((w.lock?.[from] || 0) > w.t || w.score[from] <= 0 || w.over) return say(w, 'nope', { locked: true, unit: u.id });
    w.score[from]--; u.carry = 'gold'; u.load = {}; u.safe = 0; say(w, 'stolen', { from, team: u.team, by: u.name, unit: u.id, x: u.x, z: u.z });
  }
  // Into the driving seat. An empty machine belongs to whoever climbs in, friend or foe, just as it stands: same damage, same ammo.
  function board(w, u, v) {
    const from = v.team; u.riding = v.id; u.lock = null; Object.assign(v, { driver: u.id, claim: null, keep: 0, lock: null, foe: null, slaps: 0, team: u.team, owner: u.owner });
    if (from !== u.team) say(w, 'hijack', { unit: v.id, by: u.id, name: u.name, team: u.team, from, kind: v.kind, x: v.x, y: v.y + 1.5, z: v.z });
  }
  // Any gun on the ground with something in it, as long as it isn't one a teammate has just made for himself.
  const leftIn = p => p.dropped ? p.ammoLeft : GUNS[p.gun].start;
  const swappable = (w, u, p) => !!p.gun && !p.gone && p.age > .5 && leftIn(p) > 0 && !(p.gun === u.gun && u.ammo >= GUNS[p.gun].max) && (p.dropped || p.team !== u.team || p.owner === u.id);
  // Trade by choice: theirs in your hands, yours on the floor where it lay, with whatever was left in it.
  function arm(w, u, p) {
    const gun = u.gun, ammo = u.ammo, n = leftIn(p); p.gone = true; w.pickups.splice(w.pickups.indexOf(p), 1);
    if (gun === p.gun) { u.ammo = Math.min(GUNS[gun].max, ammo + n); return say(w, 'ammo', { unit: u.id, n: u.ammo - ammo, x: u.x, z: u.z }); }
    if (gun && ammo > 0) w.pickups.push({ id: id(w), gun, ammoLeft: ammo, dropped: true, owner: null, x: p.x, z: p.z, x0: u.x, z0: u.z, age: 0 });
    Object.assign(u, { gun: p.gun, ammo: n, lock: null, spent: false, cool: Math.max(u.cool, .25), swapAt: w.t }); say(w, 'pickup', { unit: u.id, was: ammo > 0 ? gun : null, gun: p.gun, x: u.x, z: u.z });
  }
  function use(w, u) {
    const t = useTarget(w, u); if (!t) return;
    const s = Math.sin(u.yaw), c = Math.cos(u.yaw);
    if (t.what === 'exit') {
      const v = unit(w, u.riding); v.driver = null; u.y = v.y; u.vy = 0; u.riding = null;
      u.x = v.x + 2.6; u.z = v.z + .6; confine(w, u);
    } else if (t.what === 'enter') board(w, u, t.unit);
    else if (t.what === 'arm') return arm(w, u, t.gun);
    else if (t.what === 'steal') return steal(w, u, t.team);
    else if (t.what === 'place') return put(w, u, t.pad, t.cell);
    else if (t.what === 'take') { if (!u.ai && t.pad.team === u.team) t.pad.touch = w.t; lift(w, u, t.pad, t.cell); }
    else if (t.what === 'grab') hold(w, u, t.block);
    else if (t.what === 'drop') letGo(w, u, u.x + s * 1.2, u.y + 1.7, u.z + c * 1.2, s * 5, 3, c * 5);
    say(w, t.what, { x: u.x, z: u.z });
  }
  // A loose block comes apart. Slaps and bullets spill its ammo; an explosion destroys that too.
  function smashBlock(w, b, blown) {
    w.blocks.splice(w.blocks.indexOf(b), 1); say(w, 'break', { x: b.x, z: b.z, blown });
    if (blown) return;
    if (mapOf(w).teams && w.pickups.filter(p => p.med).length < MEDS.most && rnd(w) < MEDS.chance) { w.pickups.push({ id: id(w), med: true, x: b.x, z: b.z, x0: b.x, z0: b.z, age: 0 }); return; }
    w.pickups.push({ id: id(w), ammo: true, x: b.x, z: b.z, x0: b.x, z0: b.z, age: 0 });
    const boxes = w.pickups.filter(p => p.ammo); if (boxes.length > MAX_AMMO_BOXES) boxes[0].gone = true;
  }
  // Who may take a dropped weapon: empty hands always; an empty gun is swapped for one with ammo in it;
  // the same weapon as yours is stripped for its ammo.
  const canTake = (u, p) => u.big ? false : !u.gun || (p.ammoLeft > 0 && (u.ammo <= 0 || (u.gun === p.gun && u.ammo < GUNS[u.gun].max)));
  // Weapon out of their hands and onto the ground, with whatever ammo was left in it.
  function disarm(w, v, sx, sz) {
    const side = rnd(w) < .5 ? 1 : -1, p = { id: id(w), gun: v.gun, ammoLeft: v.ammo, dropped: true, owner: null, x: v.x - sz * 1.6 * side, z: v.z + sx * 1.6 * side, x0: v.x, z0: v.z, age: 0 };
    for (const [x, z, R] of mapOf(w).rocks) pushOut(p, .6, x, z, R);
    for (const q of w.pads) pushOut(p, .6, q.x, q.z, 1.9);
    confine(w, p); w.pickups.push(p);
    say(w, 'disarm', { gun: v.gun, unit: v.id, x: v.x, y: v.y + 1.4, z: v.z });
    v.gun = null; v.ammo = 0; v.lock = null;
    const old = w.pickups.filter(p => p.dropped); if (old.length > 8) old[0].gone = true;
  }
  /* The slap. Weak against targets; its real jobs are breaking loose blocks into ammo and
     knocking a block out of someone's hands. Machines do the same with one heavy blow. */
  function melee(w, u, dir) {
    if (u.hitCool > 0) return;
    if (u.carry) { u.hitCool = .5; return say(w, 'nope', { hands: true }); }
    const K = u.big ? { r: BIG.r + .8, ride: true } : KINDS[u.kind], power = K.ride ? 4 : 1, sx = Math.sin(dir), sz = Math.cos(dir);
    u.hitCool = MELEE.every * (K.ride ? 1.6 : 1); u.swings++; if (u.safe > w.t && foes(w, u.team).some(f => dist(f, u) < 4)) u.safe = 0;
    say(w, 'swing', { unit: u.id, dir, reach: K.r + MELEE.reach });
    const inArc = (o, size) => { const dx = o.x - u.x, dz = o.z - u.z, a = Math.atan2(dx, dz) - dir; return Math.hypot(dx, dz) < K.r + MELEE.reach + size && Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < MELEE.arc; };
    let knocked = false;
    for (const v of w.units) if (v !== u && !v.riding && Math.abs(v.y - u.y) < (u.big ? 5 : 1.6) && inArc(v, size(v) - .2)) {
      const heavy = KINDS[v.kind].ride;
      if (v.team === u.team && !heavy) { if (!u.ai) { v.kx = sx * 8; v.kz = sz * 8; knocked = true; say(w, 'thump', { x: v.x, y: v.y + 1.4, z: v.z }); } continue; }       // a friend gets a shove from a player and nothing at all from the crew: no stun, no lost weapon
      if (!heavy || v.kind === 'mech') { v.slaps = w.t - (v.slapAt ?? -9) < MELEE.window ? v.slaps + 1 : 1; v.slapAt = w.t; }
      const count = heavy && v.kind !== 'mech' ? 1 : v.slaps, last = count >= MELEE.combo, dx = v.x - u.x, dz = v.z - u.z, d = Math.hypot(dx, dz) || 1;
      let kx = sx + dx / d * .6, kz = sz + dz / d * .6; const m = Math.hypot(kx, kz) || 1, push = MELEE.slide * (K.ride ? 1.5 : 1) * (heavy ? .22 : 1) * (last ? 1.35 : 1);
      v.kx = kx / m * push; v.kz = kz / m * push;              // sent sliding, grinding to a halt in step()
      if (!heavy) { v.stun = MELEE.stun; v.yaw = Math.atan2(-kx, -kz); v.jumpAt = -1; }
      if (w.moon > w.t) { v.vy = heavy ? 6 : 9; v.kx *= 1.5; v.kz *= 1.5; }
      if (u.big) { v.kx = kx / m * (heavy ? 24 : 32); v.kz = kz / m * (heavy ? 24 : 32); v.vy = heavy ? 9 : 14; }          // a giant's slap clears the yard
      say(w, 'slap', { by: u.id, unit: v.id, n: count, heavy: !!heavy, x: v.x - sx * .4, y: v.y + 1.4, z: v.z - sz * .4 });
      if (v.carry) {
        const b = letGo(w, v, v.x + sx * .8, v.y + 1.9, v.z + sz * .8, sx * 9, 7, sz * 9); if (b.type === 'boom') damage(w, 'boom', b, power, b.x, b.y, b.z, { by: u.id, team: u.team });
        say(w, 'knock', { x: v.x, y: v.y + 1.6, z: v.z });
      }
      if (v.team !== u.team) wound(w, v, MELEE.dmg * power, { by: u.id, team: u.team, gun: u.big ? 'k_giant' : 'slap', k: !!u.big });
      if (last && heavy) { v.slaps = 0; v.stun = STAGGER; say(w, 'stagger', { unit: v.id, x: v.x, y: v.y + 3, z: v.z }); }
      else if (last) { v.slaps = 0; if (v.gun && !isDead(w, v)) disarm(w, v, sx, sz); }
      knocked = true;
    }
    for (const t of w.targets) if (open(t, u) && inArc(t, t.hq ? t.r - .2 : t.big ? .9 : .5)) { hurt(w, t, MELEE.dmg * power, { by: u.id, team: u.team }); say(w, 'thump', { x: t.x, y: 1.2, z: t.z }); }
    for (const f of w.fx) if ((f.kind === 'mystery' || f.kind === 'chicken') && f.y < u.y + 2 && inArc(f, .7)) { knocked = true; say(w, 'thump', { x: f.x, y: f.y + .7, z: f.z }); if (f.kind === 'mystery') unwrap(w, f, u); else { f.hp -= 2 * power; f.vx = sx * 16; f.vz = sz * 16; f.vy = 9; } }
    for (const g of w.bombs) if (Math.abs(g.y - u.y - .8) < 1.4 && inArc(g, .4)) { g.vx = sx * 15; g.vz = sz * 15; g.vy = 5; g.by = u.id; knocked = true; say(w, 'thump', { x: g.x, y: g.y, z: g.z }); }   // slap it away
    const b = !knocked && nearest(w.blocks.filter(b => b.y < u.y + 2 && inArc(b, .5)), u);
    if (!b) return;
    if (b.fuse !== undefined) { b.vx = sx * 14; b.vz = sz * 14; b.vy = 6; return say(w, 'crack', { x: b.x, y: b.y, z: b.z }); }   // already ticking: bat it away
    if (!damage(w, b.type, b, power, b.x, b.y, b.z, { by: u.id, team: u.team })) { b.vx = sx * 2.5; b.vz = sz * 2.5; b.vy = 3; return say(w, 'crack', { x: b.x, y: b.y, z: b.z }); }
    smashBlock(w, b, false);
  }

  /* Things you can stand on: loose blocks, stacks on a pad, rocks. */
  function standOn(w, u) {
    const tops = [0], on = (x, z, half, top) => { if (Math.abs(u.x - x) < half && Math.abs(u.z - z) < half && top <= u.y + .3) tops.push(top); };
    for (const b of w.blocks) if (b.y < 1.2) on(b.x, b.z, .8, b.y + .6);
    for (const p of w.pads) p.cells.forEach((c, i) => { if (c) on(...colAt(p, i % 4), .8, i > 3 ? 2.6 : 1.4); });
    for (const k of mapOf(w).rocks) if (Math.hypot(u.x - k[0], u.z - k[1]) < k[2]) { const top = topOf(w, k, u.x, u.z); if (top <= u.y + .3) tops.push(top); }
    return Math.max(...tops);
  }
  const floaty = (w, u) => w.moon > w.t && u.y > .1;
  function fall(w, u, dt) {
    const floor = standOn(w, u);
    if (u.y <= floor + .02 && u.vy <= 0) {
      if (w.t - u.jumpAt < .13) { u.jumpAt = -1; u.vy = u.kind === 'mech' ? JUMP * .95 : JUMP; say(w, 'jump', { x: u.x, y: u.y, z: u.z }); }
      else { u.y = floor; u.vy = 0; return; }
    }
    u.vy -= GRAVITY * (w.moon > w.t ? MOON : 1) * dt; u.y += u.vy * dt;
    if (u.y <= floor && u.vy <= 0) { say(w, 'land', { x: u.x, y: floor, z: u.z, big: u.kind === 'mech' }); u.y = floor; u.vy = 0; if (u.slam) slam(w, u); }
  }
  /* One player's own movement and nothing else: for a guest in an online match, who can't wait to hear back from the host.
     The same steps as step() takes, minus anything that touches somebody else. */
  function predict(w, u, i, dt) {
    if (u.held) return; const ev = w.events, r = size(u); w.events = []; const slammed = u.slam; u.slam = false; if (!(u.stun > 0)) { walk(w, u, i.mx, i.mz, dt); if (i.assist) u.aim = turnTo(u.aim, u.yaw, 18 * dt); else u.aim = i.ax || i.az ? Math.atan2(i.ax, i.az) : u.yaw; if (i.jump && !KINDS[u.kind].wheels) u.jumpAt = w.t; } u.stun = Math.max(0, u.stun - dt);
    if (u.kx || u.kz) { u.x += u.kx * dt; u.z += u.kz * dt; const k = Math.max(0, 1 - MELEE.grip * (floaty(w, u) ? .3 : 1) * dt); u.kx *= k; u.kz *= k; if (Math.hypot(u.kx, u.kz) < .4) u.kx = u.kz = 0; }
    if (w.ring) drag(w, u, dt, KINDS[u.kind].ride ? .8 : 1);
    for (const k of mapOf(w).rocks) if (u.y < topOf(w, k, u.x, u.z) - .3) pushOut(u, r, k[0], k[1], k[2]);
    for (const p of w.pads) if (u.y < padTop(p) - .3) pushOut(u, r, p.x, p.z, 1.45);
    for (const v of w.units) if (v !== u && !v.riding && !v.held && Math.abs(v.y - u.y) < 1.5 && r <= size(v)) pushOut(u, r, v.x, v.z, size(v));
    for (const t of w.targets) if (t.hp > 0 && u.y < (t.hq ? 9 : 2)) pushOut(u, r, t.x, t.z, t.hq ? t.r : t.big ? 1 : .6);
    confine(w, u); fall(w, u, dt); u.slam = slammed; w.events = ev;
  }
  const crowd = (w, team) => [...w.units, ...w.dead].filter(u => u.team === team && person(u));
  // Build at a pad. The shape has to match exactly. "owner" is the mate a weapon is for.
  const armoury = p => inDeck(p).filter(l => l.make === 'weapon' && !l.needs).map(l => l.id);
  function build(w, u, id0, owner) {
    if (u.riding) return;
    const pad = padNear(w, u, PAD_REACH + 1), r = pad && recipe(pad);
    if (!r || (id0 && r.id !== id0)) return say(w, 'nope', { shape: !!pad && count(pad) > 0 });
    if (r.make === 'unit' && (w.units.length >= MAX_UNITS || (r.id === 'mate' && crowd(w, u.team).length >= MAX_CREW))) return say(w, 'nope', { full: true });
    const reds = pad.cells.filter(c => c === 'boom').length, hot = reds > (r.needs ? 1 : 0) || r.id === 'nuke', gun = r.id + (hot && !r.needs ? '_x' : ''); pad.cells.fill(null); pad.info.fill(null); if (!u.ai) pad.touch = -99; pad.plan = null;
    const o = mapOf(w).teams ? out(pad.team) : { x: 0, z: 1 };        // a machine rolls off towards the middle
    const d = Math.hypot(u.x - pad.x, u.z - pad.z) || 1, ux = (u.x - pad.x) / d, uz = (u.z - pad.z) / d;
    if (r.make === 'weapon') w.pickups.push({ id: id(w), gun, owner: owner || (u.ai ? u.id : null), team: u.team, ...(u.ai ? {} : { by: u.id }), x: pad.x + ux * 2.7, z: pad.z + uz * 2.7, x0: pad.x, z0: pad.z, age: 0 });
    else {
      const big = KINDS[r.id].ride, k = big ? -4 : 2.9;
      const v = addUnit(w, r.id, pad.x + (big ? -o.x * 4.4 : ux * k), pad.z + (big ? -o.z * 4.4 : uz * k), u.team, u.owner);
      v.yaw = v.aim = big ? facing(mapOf(w).teams ? pad.team : 1) : u.yaw; if (big) { v.driver = null; v.keep = !u.ai ? w.t + 8 : 0; }
      if (hot) { v.gun = big ? v.gun + '_x' : armoury(pad)[Math.floor(rnd(w) * armoury(pad).length)] + '_x'; v.ammo = GUNS[v.gun].start; }   // machines get the big gun; a mate turns up armed
    }
    say(w, 'built', { id: r.id, n: r.n, hot, team: u.team, by: u.name, x: pad.x, z: pad.z });
  }

  /* First person. The player looks along a line; whatever that line meets first is what the shot must reach. It leaves the
     gun as drawn on screen (to the right of the eye and a little below) and flies dead straight through the air, up or
     down hill, until it meets something. No help with aiming. eye: height, then how far right, below and ahead the barrel is. */
  const SIGHT = { guy: [1.62, .34, .3, 1.25], mate: [1.62, .34, .3, 1.25], tank: [2.6, 0, .85, 3], jeep: [2.3, 0, .55, 2.1], magnet: [3, 0, .8, 2.8], mech: [3.7, 1.15, .8, 2.9] };
  // How far along a line the first solid thing is: ground, rock, target, enemy or crate.
  function scan(w, team, E, l, from) {
    for (let t = from; t < 45; t += .18) {
      const x = E[0] + l[0] * t, z = E[2] + l[2] * t, y = E[1] + l[1] * t - ground(w, x, z);
      if (y <= 0 || mapOf(w).rocks.some(k => Math.hypot(k[0] - x, k[1] - z) < k[2] && y < topOf(w, k, x, z)) || w.targets.some(q => q.hp > 0 && q.team !== team && y < tallAs(q) && Math.hypot(q.x - x, q.z - z) < wide(q))
        || w.units.some(v => v.team !== team && !v.riding && y > v.y - .1 && y < v.y + tall(v) && Math.hypot(v.x - x, v.z - z) < size(v) + .1) || w.blocks.some(b => Math.abs(b.y - y) < .62 && Math.hypot(b.x - x, b.z - z) < .66)) return t;
    }
    return 45;
  }
  function barrel(w, u, L, side) {
    const [eye, right, drop, ahead] = SIGHT[u.kind], n = Math.hypot(...L) || 1, l = L.map(v => v / n), flat = Math.hypot(l[0], l[2]) || 1e-6, sn = l[0] / flat, cs = l[2] / flat, E = [u.x, ground(w, u.x, u.z) + u.y + eye, u.z];
    const far = scan(w, u.team, E, l, .5);
    const f = Math.min(ahead, Math.max(.5, far - .4)), q = right * side, up = [-l[1] * sn, flat, -l[1] * cs], M = [E[0] + l[0] * f - cs * q - up[0] * drop, E[1] + l[1] * f - up[1] * drop, E[2] + l[2] * f + sn * q - up[2] * drop];
    let d = far > ahead + 1.2 ? [0, 1, 2].map(i => E[i] + l[i] * far - M[i]) : l; const m = Math.hypot(...d); return { at: M, dir: d.map(v => v / m), far: far >= 45 ? 99 : m };
  }
  const tallAs = t => t.hq ? 7.5 : t.big ? 3.1 : 2.3;

  /* The hook. Drags towards whoever fired it: a person off their feet (dropping what they carry), a loose crate, or a crate
     out of a stack.
     The magnet truck's (tow) is a tool, not a weapon. It takes every loose crate round the place it lands and sets them down
     by the truck, pulls stacks apart, and shoves people away from the truck: hardly a scratch, but well out of its way. */
  function yank(w, s, v, crate, pad, cell) {
    const by = unit(w, s.by); if (!by) return; const R = s.hook > 1 ? s.hook : 0;
    const pull = (o, k) => { const x = by.x - o.x, z = by.z - o.z, d = Math.hypot(x, z) || 1; return [x / d, z / d, Math.min(1, d / 9) * k]; };
    const reel = o => { const dx = by.x - o.x + (rnd(w) - .5) * 2.4, dz = by.z - o.z + (rnd(w) - .5) * 2.4, d = Math.hypot(dx, dz) || 1, v = Math.max(0, d - 2.8) / .68; return [dx / d, dz / d, v]; };      // just enough to land beside the truck
    const man = u => { const [x, z, k] = pull(u, 19), ride = KINDS[u.kind].ride; if (ride && !s.tow) return; if (u.carry) { const c = u.carry === 'gold' ? .55 : 1; letGo(w, u, u.x, u.y + 2, u.z, x * 9 * c, 5, z * 9 * c); }
      if (s.tow) { const f = ride ? (u.kind === 'mech' ? 4 : 9) : 23; u.kx = -x * f; u.kz = -z * f; if (!ride) { u.vy = Math.max(u.vy, 5.5); u.stun = Math.max(u.stun, .45); } return; }
      u.kx = x * k; u.kz = z * k; u.vy = Math.max(u.vy, 4.5); u.stun = Math.max(u.stun, .35); };
    const box = b => { const gold = b.type === 'gold', [x, z, k] = s.tow && !gold ? reel(b) : pull(b, gold ? 8 : 15); b.vx = x * k; b.vz = z * k; b.vy = 6.5; };
    const stack = (p, i) => { const [cx, cz] = colAt(p, i % 4), at = { x: cx, z: cz }, [x, z, k] = s.tow ? reel(at) : pull(at, 14), b = knockOff(w, p, i, x * k, 7, z * k); b.off = .5; };
    if (s.hook && !s.tow && !v && !crate && !pad) crate = w.blocks.filter(b => b.y < 1.5 && Math.hypot(b.x - s.x, b.z - s.z) < 1.1)[0];      // let down right on top of one
    if (v) man(v); if (crate && crate.y < 6) box(crate);
    if (pad) stack(pad, cell < 4 && pad.cells[cell + 4] ? cell + 4 : cell);
    if (s.tow) for (const p of w.pads) if (p.team !== by.team && Math.hypot(p.x - s.x, p.z - s.z) < R + 1) { let n = s.tow - (p === pad ? 1 : 0); for (const i of [4, 5, 6, 7, 0, 1, 2, 3]) if (p.cells[i] && n-- > 0) stack(p, i); }     // rakes through a stack from the top down
    if (R) { for (const u of w.units) if (u !== v && u !== by && canHit(s, u) && (person(u) || s.tow) && !u.riding && u.safe <= w.t && Math.hypot(u.x - s.x, u.z - s.z) < R) man(u); for (const b of w.blocks) if (b !== crate && b.y < 2 && !b.off && Math.hypot(b.x - s.x, b.z - s.z) < R) box(b); }
    say(w, 'yank', { by: by.id, x: s.x, y: s.y, z: s.z, tx: by.x, ty: by.y + 1.2, tz: by.z, team: s.team, big: R > 0 });
  }
  // How long a hook stays out: to where it was aimed, or as far as the cable goes.
  const cable = (g, d) => ({ hook: g.hook || 0, life: (g.hook ? Math.min(g.range, Math.max(1, d)) : g.range) / g.speed, ...(g.tow ? { tow: g.tow } : {}) });

  /* A gun fires from a point, in a direction. It never asks where the direction came from,
     so an overhead mouse, a cockpit view and an AI all use this same call. */
  function shoot(w, u, dx, dz) {
    const K = KINDS[u.kind], G = GUNS[u.gun]; if (u.cool > 0) return;
    if (u.ammo <= 0) { u.cool = .4; if (!u.ai) say(w, 'empty', { unit: u.id }); return; }
    u.safe = 0; u.ammo--; if (u.gun === 'nuke' && !u.ammo) u.spent = true;
    u.cool = G.every; u.shots++;
    const a = Math.atan2(dx, dz) + (rnd(w) - .5) * 2 * (G.pellets ? 0 : G.spread), s = Math.sin(a), c = Math.cos(a);
    const side = u.kind === 'mech' && u.shots % 2 ? K.muzzle[0] : -K.muzzle[0];     // right-handed
    const big = G.rocketEvery && u.shots % G.rocketEvery === 0;
    const g = big ? GUNS.rocket : G, x = u.x + s * K.muzzle[2] + c * side, z = u.z + c * K.muzzle[2] - s * side, y = K.muzzle[1] + u.y;
    if (g.lob) lob(w, u, a, x, y, z, g);
    else if (u.sight) {
      const { at, dir, far } = barrel(w, u, u.sight, u.kind === 'mech' && u.shots % 2 ? -1 : 1), yaw = Math.atan2(dir[0], dir[2]), tilt = Math.asin(Math.max(-1, Math.min(1, dir[1]))), n = g.pellets || 1;
      for (let k = 0; k < n; k++) {
        const spin = k / n * 6.283 + rnd(w), wide = n > 1 ? g.spread * (k ? .35 + rnd(w) * .6 : 0) : (rnd(w) - .5) * 2 * G.spread, e = yaw + Math.sin(spin) * wide, p = tilt + Math.cos(spin) * wide * .7;
        w.shots.push({ id: id(w), team: u.team, by: u.id, any: false, free: true, h: at[1], vh: Math.sin(p) * g.speed, x: at[0], y: at[1] - ground(w, at[0], at[2]), z: at[2], vx: Math.sin(e) * Math.cos(p) * g.speed, vy: 0, vz: Math.cos(e) * Math.cos(p) * g.speed,
          dmg: g.dmg, blast: g.blast || 0, core: g.core || 0, knock: g.knock || 1, gun: u.gun, crate: g.crate || 0, burn: g.burn || 0, ...cable(g, far) });
      }
      say(w, 'shot', { gun: big ? 'rocket' : u.gun, unit: u.id, x: at[0], y: at[1] - ground(w, at[0], at[2]), z: at[2] }); return;
    }
    else for (let n = 0; n < (g.pellets || 1); n++) {
      const on = a - Math.atan2(side, 9);                      // the gun is off to one side: turn it in a touch, so the shot crosses the line of sight at fighting distance
      const e = g.pellets ? on + (n / (g.pellets - 1) - .5) * 2 * g.spread + (rnd(w) - .5) * .06 : on, s = Math.sin(e), c = Math.cos(e);   // a fan for the shotgun
  w.shots.push({ id: id(w), team: u.team, by: u.id, any: false,   // shots pass through friends
       x, y, z, vx: s * g.speed, vy: -(y - 1) / .9, vz: c * g.speed, dmg: g.dmg, blast: g.blast || 0, core: g.core || 0, knock: g.knock || 1, gun: u.gun, crate: g.crate || 0, burn: g.burn || 0, ...cable(g, u.reach > .5 ? Math.max(.8, u.reach - K.muzzle[2]) : 99) });
    }
    say(w, 'shot', { gun: big ? 'rocket' : u.gun, unit: u.id, x, y, z });
  }
  // A gun can only lock on to what it could actually hit: no tall rock in the way, nor a low wall unless someone is up in the air. Grenades go over.
  const clearShot = (w, a, b, G) => (G && G.lob) || !blocked(w, a, b, (a.y || 0) < .5 && (b.y || 0) < .5 && person(a) && !(KINDS[b.kind]?.ride));
  /* Aim assist. Catches the best target that is near enough AND roughly in front; lets go once it is
     too far, too far to the side, or smashed. It only points the gun: shots still fly straight and can miss. */
  function assist(w, u) {
    const G = GUNS[u.gun]; if (!G) return u.lock = null;
    const look = t => { const dx = t.x - u.x, dz = t.z - u.z, a = Math.atan2(dx, dz) - u.yaw; return { t, d: Math.hypot(dx, dz), off: Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) }; };
    const all = foes(w, u.team, true), list = all.filter(t => clearShot(w, u, t, G)), kept = all.find(t => t.id === u.lock); if (kept && list.includes(kept)) u.lockSeen = w.t;
    const held = kept && w.t - (u.lockSeen ?? -9) < .2 ? kept : null;     // a corner clipping the line for an instant doesn't break it; a rock in the way does
    if (held) { const k = look(held); if (k.d < G.lock * LET_GO && k.off < HOLD) return held; }
    const k = list.map(look).filter(k => k.d < G.lock && k.off < CATCH).sort((a, b) => a.d + a.off * 6 - b.d - b.off * 6)[0];
    u.lock = k ? k.t.id : null; return k ? k.t : null;
  }
  // A team that has lost its headquarters leaves the field. Their machines stay behind, empty, for whoever gets there first.
  function dismiss(w, team) {
    for (const u of w.units.filter(u => u.team === team && person(u))) {
      if (u.riding) { const v = unit(w, u.riding); if (v) { v.driver = null; v.keep = 0; } u.riding = null; }
      if (u.carry) letGo(w, u, u.x, u.y + 1.9, u.z, 0, 6, 0); if (u.gun && u.ammo > 0 && u.gun !== 'blaster') disarm(w, u, Math.sin(u.yaw), Math.cos(u.yaw));
      w.units.splice(w.units.indexOf(u), 1); say(w, 'leave', { unit: u.id, team, x: u.x, y: u.y, z: u.z }); if (played(w, u)) { u.back = 1e9; w.dead.push(u); }
    }
    w.dead = w.dead.filter(u => u.team !== team || played(w, u)); for (const u of w.dead) if (u.team === team) u.back = 1e9;
    const p = w.pads.find(p => p.team === team); p.plan = null; for (const m of Object.values(w.minds)) if (m.rival === team) m.rivalAt = 0;
  }
  // With three or four teams, headquarters start to crumble after a while: twice as easily after two more minutes, and so on. Nobody hides for ever.
  const overtime = w => w.teams.length > 2 ? 1 + Math.max(0, w.t - HQ.late) / 120 : 1;
  function hurt(w, t, dmg, s = {}) {
    if (t.hp <= 0) return;
    if (t.hq) {
      if (w.over || (s.team === t.team && s.crate !== true)) return; const was = t.hp; t.hp = Math.max(0, t.hp - dmg * overtime(w) * (s.crate === true ? HQ.crate : s.ram ? 1 : HQ.armour(s.gun || ''))); t.hit = w.t; say(w, 'hqhit', { team: t.team, x: t.x, z: t.z, n: was - t.hp, by: s.by });
      for (const q of [.75, .5, .25]) if (was > t.max * q && t.hp <= t.max * q) { say(w, 'hqlow', { team: t.team, left: q, x: t.x, z: t.z }); const by = unit(w, s.by), p = by && !person(by) ? unit(w, by.driver) : by; if (p && !s.k) scoreStreak(w, p); }
      if (s.team && w.minds[t.team]) { w.minds[t.team].grudge = s.team; w.minds[t.team].grudgeAt = w.t; }
      if (t.hp <= 0) {                                         // last headquarters standing wins; a team without one is out
        w.out[t.team] = w.t; const left = w.teams.filter(q => !w.out[q]), last = left.length === 1; say(w, 'hqdown', { team: t.team, x: t.x, z: t.z, last, by: s.team || 0 });
        if (last) { w.over = { team: left[0], t: w.t }; say(w, 'over', { team: left[0] }); } else dismiss(w, t.team);
      } return;
    }
    t.hp -= dmg; t.hit = w.t;
    if (t.hp <= 0) { t.hp = 0; t.back = w.game === 'practice' ? 3 : 5; w.smashed++; if (w.game === 'practice' && s.team) w.score[s.team]++; if (w.smashed === w.goal) { w.won = w.t; say(w, 'won', {}); } say(w, 'smash', { x: t.x, z: t.z, big: t.big }); }
  }
  /* Grenades: lobbed over cover to where you aim. They go off on touching a target or an enemy; otherwise
     they bounce, roll and wait for the fuse. Same explosion as a rocket's. */
  function lob(w, u, a, x, y, z, G) {
    const d = Math.max(BOMB.near, Math.min(BOMB.far, u.reach || BOMB.usual)) - KINDS[u.kind].muzzle[2], T = BOMB.air;
    w.bombs.push({ id: id(w), team: u.team, by: u.id, any: false, gun: u.gun, x, y, z,
      vx: Math.sin(a) * d / T, vy: (BOMB.r - y) / T + GRAVITY * T / 2, vz: Math.cos(a) * d / T, fuse: BOMB.fuse, blast: G.blast, dmg: G.dmg, cluster: G.cluster || 0 });
  }
  function flyBombs(w, dt) {
    for (const g of w.bombs) {
      g.vy -= GRAVITY * (w.moon > w.t ? MOON : 1) * dt; g.x += g.vx * dt; g.y += g.vy * dt; g.z += g.vz * dt;
      const bump = (x, z, R) => {                              // bounce off anything taller than the grenade
        const dx = g.x - x, dz = g.z - z, d = Math.hypot(dx, dz) || .01; if (d >= R + BOMB.r) return;
        const nx = dx / d, nz = dz / d, into = g.vx * nx + g.vz * nz; g.x = x + nx * (R + BOMB.r); g.z = z + nz * (R + BOMB.r);
        if (into < 0) { g.vx -= 1.5 * into * nx; g.vz -= 1.5 * into * nz; }
      };
      for (const k of mapOf(w).rocks) if (g.y < topOf(w, k, g.x, g.z) - .3) bump(k[0], k[1], k[2]);
      for (const b of w.blocks) if (g.y < b.y + .3 && g.y > b.y - .9) bump(b.x, b.z, .62);
      for (const p of w.pads) if (g.y < padTop(p) - .3) bump(p.x, p.z, 1.3);
      for (const u of w.units) if (!u.riding && (u.id !== g.by || g.fuse < BOMB.fuse - .5) && g.y > u.y && g.y < u.y + TALL[u.kind]) bump(u.x, u.z, KINDS[u.kind].r);
      if (confine(w, g)) { g.vx *= -.5; g.vz *= -.5; }
      const floor = standOn(w, g) + BOMB.r;
      if (g.y <= floor && g.vy <= 0) { if (g.vy < -3) say(w, 'tink', { x: g.x, y: g.y, z: g.z }); g.y = floor; g.vy = g.vy < -3 ? -g.vy * .35 : 0; g.vx *= .3; g.vz *= .3; }
      const touch = w.targets.some(t => open(t, g) && g.y < (t.hq ? 4.5 : t.big ? 3 : 2.1) && Math.hypot(t.x - g.x, t.z - g.z) < wide(t))
        || w.units.some(u => u.id !== g.by && canHit(g, u) && g.y > u.y - .1 && g.y < u.y + tall(u) && Math.hypot(u.x - g.x, u.z - g.z) < size(u) + BOMB.r + .1);
      if ((g.fuse -= dt) <= 0 || touch) {
        g.gone = true; boom(w, g);
        for (let n = 0; n < (g.cluster || 0); n++) { const a = n / g.cluster * Math.PI * 2 + rnd(w), v = 4 + rnd(w) * 3; w.bombs.push({ ...g, id: id(w), gone: false, cluster: 0, x: g.x + Math.sin(a) * .4, y: g.y + .4, z: g.z + Math.cos(a) * .4, vx: Math.sin(a) * v, vy: 8 + rnd(w) * 3, vz: Math.cos(a) * v, fuse: .75 + rnd(w) * .35, blast: 2.5, dmg: 4 }); }
      }
    }
    w.bombs = w.bombs.filter(g => !g.gone);
  }
  /* Being shot. The flinch is only an event for the screen to act out: it never touches position, speed, stun or
     controls, so a bullet can't slow anyone down. Explosions add a push of their own, in blast(). */
  const TALL = { guy: 2.2, mate: 2.2, tank: 2.3, jeep: 2.1, magnet: 2.9, mech: 4.6 };
  const canHit = (s, u) => !u.riding && (s.any || u.team !== s.team);
  // Takes health. s says who did it: { by, team, gun }. Friends never hurt friends, except with an explosive crate.
  function wound(w, u, n, s) {
    if (w.over || isDead(w, u) || u.safe > w.t || !w.units.includes(u) || (s.team === u.team && s.crate !== true)) return false;
    u.hp -= n; u.hurtAt = w.t; if (s.team && s.team !== u.team) u.foe = { by: s.by, team: s.team, gun: s.gun, k: s.k, t: w.t };
    if (u.hp > 0) return false; die(w, u, s); return true;
  }
  // A mech is soft from behind: a hit travelling the way it is facing lands on the vents.
  const behind = (u, dir) => u.kind === 'mech' && Math.cos(dir - u.aim) > .45;
  function rear(w, u, dir, n, s) { if (!behind(u, dir) || s.team === u.team) return n; say(w, 'crit', { by: s.by, unit: u.id, x: u.x - Math.sin(u.aim) * 1.3, y: u.y + 3, z: u.z - Math.cos(u.aim) * 1.3 }); return n * REAR; }
  function die(w, u, s) {
    w.units.splice(w.units.indexOf(u), 1);
    if (!person(u)) {                                          // a wreck throws its driver clear, alive
      const d = u.driver !== null && unit(w, u.driver); if (d) { d.riding = null; d.y = u.y + 1; d.vy = 11; d.safe = w.t + .8; d.x = u.x; d.z = u.z; }
      return say(w, 'wreck', { x: u.x, y: u.y + 1, z: u.z, kind: u.kind, team: u.team });
    }
    if (u.carry) letGo(w, u, u.x, u.y + 1.9, u.z, 0, 6, 0);
    if (u.gun && (u.ammo > 0 || u.gun === 'nuke') && u.gun !== 'blaster') disarm(w, u, Math.sin(u.yaw), Math.cos(u.yaw));
    const run = u.streak || 0; u.streak = 0; if (u.big) shrink(w, u); u.held = 0;
    const f = s.team && s.team !== u.team ? s : u.foe && w.t - u.foe.t < 6 ? u.foe : null, by = f && [...w.units, ...w.dead].find(v => v.id === f.by), who = by && !person(by) ? unit(w, by.driver) : by;
    if (f) { w.kills[f.team]++; if (w.game === 'kills') w.score[f.team]++; }
    say(w, 'die', { unit: u.id, name: u.name, team: u.team, killer: who ? who.name : null, killerId: f ? f.by : 0, kteam: f ? f.team : 0, gun: s.k ? s.gun : s.crate === true ? 'crate' : f?.gun, x: u.x, y: u.y, z: u.z });
    if (who && person(who)) { who.kills = (who.kills || 0) + 1; if (!f.k && !s.k) scoreStreak(w, who); if (w.picks && run >= 3 && who.team !== u.team && !w.over) { say(w, 'ended', { by: who.name, unit: who.id, name: u.name, team: who.team, n: run }); w.fx.push({ id: id(w), kind: 'mystery', team: who.team, by: who.id, x: who.x, y: 15, z: who.z, vy: 0, t: 40, age: 0 }); } }      // stopping someone's run is worth a present
    // Friends mode: players and their opposite numbers come back. Otherwise a character is a life: when you lose
    // yours you carry on as one of your crew, and only a team with nobody left is sent someone new.
    const pid = played(w, u), rest = w.units.filter(v => v.team === u.team && person(v)), heir = pid && w.mode !== 'friends' && rest.filter(v => !played(w, v)).sort((a, b) => tier(b) - tier(a) || b.hp - a.hp)[0];
    if (heir) { w.players[pid] = heir.id; heir.ai = false; heir.name = u.name; heir.ready = u.ready; heir.safe = Math.max(heir.safe, w.t + 1); heir.stun = 0; if (heir.riding) { const v = unit(w, heir.riding); if (v) v.wasFire = true; } heir.wasFire = true; say(w, 'swap', { pid, unit: heir.id }); }
    else if (w.mode === 'friends' ? u.base : pid || !rest.length) { u.back = RESPAWN[w.mode]; w.dead.push(u); }
    if (f && w.game === 'kills' && w.score[f.team] >= w.goal && !w.over) { w.over = { team: f.team, t: w.t }; say(w, 'over', { team: f.team }); }
  }
  // Where a newcomer drops in: anywhere along their own side of the bowl, as far from the enemy as possible and out of their sight.
  function landing(w, team) {
    const m = mapOf(w); if (!m.teams) return homes(team, w)[0]; const p = w.pads.find(p => p.team === team), bad = w.units.filter(u => u.team !== team && !u.riding); let best = null, s = -1e9;
    for (let i = -7; i <= 7; i++) for (const R of m.land || [21.8, 18.4]) {
      const a = HOME[team] + i * .19, q = { x: Math.sin(a) * R, z: Math.cos(a) * R, y: 0 }; if (m.rocks.some(([x, z, r]) => Math.hypot(q.x - x, q.z - z) < r + .9) || Math.hypot(q.x - p.x, q.z - p.z) < 2.4 || w.targets.some(t => t.hq && Math.hypot(q.x - t.x, q.z - t.z) < 5)) continue;
      let v = rnd(w) * 2 - Math.hypot(q.x - p.x, q.z - p.z) * .25; const near = Math.min(24, ...bad.map(e => Math.hypot(e.x - q.x, e.z - q.z))); v += near; if (near < 18 && bad.some(e => Math.hypot(e.x - q.x, e.z - q.z) < 18 && !blocked(w, q, e))) v -= 6;
      if (v > s) { s = v; best = q; }
    }
    return best || homes(team, w)[0];
  }
  // They land with a thump that throws enemies back: no damage, just room to breathe.
  function slam(w, u) {
    u.slam = false; say(w, 'slam', { x: u.x, z: u.z, r: SLAM, team: u.team });
    for (const v of w.units) if (v.team !== u.team && !v.riding) { const d = Math.hypot(v.x - u.x, v.z - u.z); if (d > SLAM + KINDS[v.kind].r) continue; const R = Math.hypot(u.x, u.z) || 1, rx = u.x / R, rz = u.z / R, q = Math.max(.3, d); let ax = (v.x - u.x) / q, az = (v.z - u.z) / q; const out = ax * rx + az * rz;
      if (out > 0) { ax -= rx * out; az -= rz * out; const k = Math.hypot(ax, az); if (k < .2) { ax = -rz; az = rx; } else { ax /= k; az /= k; } ax -= rx * .3; az -= rz * .3; }     // rim behind them: send them along it, not into it
      const a = Math.atan2(ax, az), heavy = !person(v); /* away, and always inward: the rim must not pin them here */ v.kx = Math.sin(a) * (heavy ? 8 : 25); v.kz = Math.cos(a) * (heavy ? 8 : 25); if (!heavy) v.vy = 6; }
  }
  function comeBack(w, dt) {                                   // back in with a basic blaster, dropping from above, safe for a moment
    for (const u of [...w.dead]) if (!w.over && (u.back -= dt) <= 0) {
      w.dead.splice(w.dead.indexOf(u), 1); w.units.push(u); const h = landing(w, u.team);
      Object.assign(u, { x: h.x, z: h.z, y: 9, vy: 0, slam: true, born: w.t, kx: 0, kz: 0, hp: u.max, safe: w.t + SAFE, gun: 'blaster', ammo: GUNS.blaster.start, stun: 0, slaps: 0, cool: 0, lock: null, foe: null, riding: null, carry: null, load: null, job: null, yaw: facing(u.team), aim: facing(u.team) });
      say(w, 'back', { unit: u.id, x: u.x, z: u.z });
    }
  }
  function struck(w, s, u, dir, blast) { say(w, 'ouch', { unit: u.id, dir, blast, dmg: s.dmg, x: s.x, y: Math.min(u.y + tall(u), Math.max(u.y + .6, s.y)), z: s.z }); }
  // Thrown by an explosion: away and up, harder the closer it is. No stun, so you can steer all the way.
  function blast(w, s, u) {
    const K = KINDS[u.kind], dx = u.x - s.x, dz = u.z - s.z, flat = Math.hypot(dx, dz), d = Math.hypot(Math.max(0, flat - K.r), Math.max(0, u.y - s.y)), reach = s.blast + .8;
    if (d >= reach) return false;
    const dir = flat > .15 ? Math.atan2(dx, dz) : Math.atan2(s.vx, s.vz), k = 1 - d / reach, ring = s.core && d >= s.core ? 1.9 : 1, push = (3 + 16 * k) * (K.ride ? .2 : 1) * (s.knock || 1) * ring;
    u.kx = (u.kx || 0) + Math.sin(dir) * push; u.kz = (u.kz || 0) + Math.cos(dir) * push;
    const m = Math.hypot(u.kx, u.kz); if (m > 22) { u.kx *= 22 / m; u.kz *= 22 / m; }
    if (!K.ride) u.vy = Math.min(13, Math.max(0, u.vy) + (2.5 + 6 * k) * (s.knock || 1) * (ring > 1 ? 1.5 : 1));
    if (s.core && d >= s.core) { say(w, 'swept', { unit: u.id, dir }); return false; }       // in the explosion but clear of its heart: thrown, not hurt
    if (u.carry === 'boom') { damage(w, 'boom', u.load ||= {}, 9, u.x, u.y + 2.4, u.z, s); }
    struck(w, s, u, dir, true); if (wound(w, u, rear(w, u, dir, s.dmg * (.45 + .55 * (s.core ? 1 - d / s.core : k)), s), s)) s.killed = true; return true;
  }
  // Tells the shooter they connected. One per bullet or explosion, however many it caught.
  const mark = (w, s, down) => say(w, 'mark', { by: s.by, down });
  function boom(w, s) {
    const caught = w.targets.filter(t => open(t, s) && Math.hypot(t.x - s.x, t.z - s.z) < (s.core || s.blast) + (t.hq ? t.r : .6));
    say(w, 'boom', { x: s.x, y: s.y, z: s.z, r: s.blast, big: s.gun === 'nuke', red: s.crate === true });
    for (const t of caught) hurt(w, t, s.dmg, s);
    let any = caught.length > 0;
    for (const u of [...w.units]) if ((canHit(s, u) || (u.id === s.by && !u.riding)) && blast(w, s, u) && u.id !== s.by) any = true;   // your own blast throws you but does not hurt
    if (any) mark(w, s, s.killed || caught.some(t => t.hp <= 0));
    const near = s.core || s.blast * .75, far = s.blast + 3;           // inside: smashed. Between the two: sent flying.
    for (const b of [...w.blocks]) {
      const dx = b.x - s.x, dz = b.z - s.z, d = Math.hypot(dx, dz) || .1;
      if (d < near && b.type === 'plain') { smashBlock(w, b, true); continue; }
      if (d < near) damage(w, b.type, b, 9, b.x, b.y, b.z, s);  // sets the next one off, three seconds later
      if (d < far) { const k = Math.min(1, 1 - (d - near) / (far - near)); b.vx = dx / d * (3 + 10 * k); b.vz = dz / d * (3 + 10 * k); b.vy = 5 + 7 * k; }
    }
    for (const p of w.pads) if (s.any || p.team !== s.team) for (let i = 7; i >= 0; i--) if (p.cells[i]) {   // stacks get blown off their pad, not destroyed
      const [x, z] = colAt(p, i % 4), dx = x - s.x, dz = z - s.z, d = Math.hypot(dx, dz) || .1; if (d > s.blast) continue;
      const k = 1 - d / s.blast, v = 4 + 6 * k, a = d < .2 ? rnd(w) * 6.28 : Math.atan2(dx, dz) + (rnd(w) - .5) * .5, b = knockOff(w, p, i, Math.sin(a) * v, 6 + 5 * k, Math.cos(a) * v);
      if (b.type === 'boom') damage(w, 'boom', b, 9, b.x, b.y, b.z, s);
    }
  }
  const size = u => u.big ? BIG.r : KINDS[u.kind].r, tall = u => u.big ? BIG.tall : TALL[u.kind];
  function pushOut(o, r, x, z, R) {
    const dx = o.x - x, dz = o.z - z, d = Math.hypot(dx, dz) || .01, over = r + R - d;
    if (over > 0) { o.x += dx / d * over; o.z += dz / d * over; } return over > 0;
  }
  function walk(w, u, mx, mz, dt) {
    if (u.ai || (!person(u) && u.driver !== null && unit(w, u.driver)?.ai)) {     // the crew change direction like people do, over a few steps rather than in one frame
      const k = w.t - (u.stepAt ?? -9) < .12 ? Math.min(1, dt * 9) : 1; u.gx = (u.gx || 0) + (mx - (u.gx || 0)) * k; u.gz = (u.gz || 0) + (mz - (u.gz || 0)) * k; u.stepAt = w.t; if (Math.hypot(mx, mz) > .05) { mx = u.gx; mz = u.gz; }
    }
    const K = KINDS[u.kind], m = Math.hypot(mx, mz), slow = w.skill < 3 && (u.ai || (!person(u) && u.driver !== null)) ? easy(w, u.team) : null, pace = (u.ai ? Math.min(K.speed, KINDS.mate.speed) : K.speed) * (slow ? slow.pace : 1);     // a person at the controls is a touch quicker; the AI never is, whichever team it plays for
    if (m > .12 || (m > .05 && !u.ai)) {
      const k = Math.min(1, m) / m * pace * Math.min(u.carry === 'gold' ? GOLD.slow : u.carry ? .8 : 1, u.gun && u.ammo > 0 && GUNS[u.gun].heavy || 1) * dt;
      u.x += mx * k; u.z += mz * k; u.walked += m > 1 ? pace * dt : m * pace * dt;
      let d = Math.atan2(mx, mz) - u.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      u.yaw += d * Math.min(1, dt * (K.ride ? 5 : 14));
    }
  }
  /* ---- team brains ----
     Two layers. think() is a commander: twice a second it sizes up both teams, picks what the pad should make and
     what the team should be doing. brain() is one character: it does its job, and fights, hides, jumps, steals,
     drives and dodges as it sees fit. Neither can see anything a player couldn't. */
  const TIER = { hook: 1.2, flame: 2, sniper: 2, blaster: 1, rocket: 2, minigun: 2, shotgun: 2, grenade: 2, nuke: 4 };
  const tier = u => !u.gun ? 0 : (u.ammo <= 0 ? .3 : 1) * (u.gun.endsWith('_x') ? 3 : TIER[u.gun] || 2);
  const padOf = (w, team) => w.pads.find(p => p.team === team), crewPad = padOf;
  const crewOf = (w, pid) => { const u = me(w, pid); return u ? crowd(w, u.team).filter(v => v !== u) : []; };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const nearest = (list, u, max = 1e9) => { let best = null; for (const o of list) { const d = dist(o, u); if (d < max) { max = d; best = o; } } return best; };
  function order(w, pid, what) {
    const u = me(w, pid), pad = padOf(w, u.team); if (!inDeck(pad).some(l => l.id === what)) return;
    if (!crewOf(w, pid).length) return say(w, 'nope', { nocrew: true });
    if (pad.plan?.ordered && pad.plan.id === what) { pad.plan = null; return say(w, 'cancel', {}); }
    pad.plan = { id: what, ordered: true, by: pid, hot: !!byId(what).needs, at: w.t, why: 'your order' }; pad.touch = -99; say(w, 'order', { id: what });
  }
  const machines = (w, team) => w.units.filter(u => u.team === team && !person(u) && u.kind !== 'magnet'), trucks = (w, team) => w.units.filter(u => u.team === team && u.kind === 'magnet');      // a magnet truck is a tool: it neither wins fights nor counts as a machine to be answered
  function strength(w, team) {
    let n = 0; for (const u of w.units) if (u.team === team) n += person(u) ? (.5 + tier(u) * .55) * (.4 + .6 * u.hp / u.max) : (u.kind === 'mech' ? 8 : KINDS[u.kind].worth || 5) * (.3 + .7 * u.hp / u.max);
    return n;
  }
  const spare = b => b.y < 1.2 && b.fuse === undefined && b.type !== 'gold';

  function think(w, team) {
    const m = w.minds[team], pad = padOf(w, team), other = rival(w, team), theirs = other === team ? NOBODY : padOf(w, other), nearTheirs = (b, q) => w.pads.some(p => p.team !== team && !w.out[p.team] && dist(b, p) <= q); const E = easy(w, team); m.next = w.t + (E ? E.think : .5); if (E && m.eased !== w.skill) { m.raw ??= m.trick; m.trick = m.raw * E.trick; m.eased = w.skill; } else if (!E && m.eased) { m.trick = m.raw; m.eased = 0; }
    if (w.over) { pad.plan = null; m.stance = 'over'; return; }
    const all = crowd(w, team), up = all.filter(u => !isDead(w, u)), crew = up.filter(u => u.ai && !u.riding), enemies = foes(w, team).filter(e => e.team);
    const armed = all.reduce((n, u) => n + (isDead(w, u) ? .35 : Math.min(2, tier(u)) / 2), 0) / Math.max(1, all.length);      // 0 bare hands, 1 everyone well armed
    const danger = enemies.filter(e => dist(e, pad) < 9).length, down = other === team ? 0 : crowd(w, other).filter(u => isDead(w, u)).length, lead = edge(w, team) * (w.game === 'gold' ? 1.25 : 1);
    const ownHeavy = machines(w, team).length, foeHeavy = Math.max(0, ...others(w, team).map(t => machines(w, t).length)), foeStack = count(theirs), plain = w.blocks.filter(b => spare(b) && b.type === 'plain' && !nearTheirs(b, 6)).length, hotNear = w.blocks.some(b => spare(b) && b.type === 'boom' && !nearTheirs(b, 5));
    const mine = strength(w, team), his = other === team ? 0 : strength(w, other), n = count(pad), nuker = up.find(u => u.gun === 'nuke' && u.ammo > 0);
    Object.assign(m, { armed, danger, mine, his, sabAt: m.sabAt ?? 14 + rnd(w) * 10 });

    if (!crew.length) { if (!pad.plan?.ordered) pad.plan = null; m.stance = 'skirmish'; m.why = ''; return; }     // nobody here to command
    const theirSize = crowd(w, other).length;
    if (m.hole && (w.t - m.hole > 45 || mine > his * .7)) m.hole = 0;
    // is the current plan still a good idea?
    let plan = pad.plan;
    if (plan && !plan.ordered) {
      const l = byId(plan.id), who = plan.for && up.find(u => u.id === plan.for);
      const stale = w.t - plan.at > 40, pointless = l.make === 'weapon' && (!who || tier(who) >= (plan.hot || l.needs ? 3 : 2)), wiped = l.n >= 6 && armed < .3 && n < l.n - 2, cannot = l.needs && !hotNear && !isHot(pad) && !up.some(u => u.carry === 'boom');
      if (stale || pointless || wiped || cannot || (n && !possible(pad, l) && w.t - pad.touch < 14)) plan = pad.plan = null;
    }
    const busy = w.t - pad.touch < 7 && n > 0;                  // the player is building here: hands off, just help
    if (!plan && !busy) {
      let best = null; const weak = [...crew].sort((a, b) => tier(a) - tier(b))[0], have = up.map(u => (u.gun || '').replace('_x', '')), own = inDeck(pad), fits = own.filter(l => possible(pad, l));
      const pileUp = enemies.some(e => enemies.filter(f => dist(e, f) < GUNS.nuke.core).length >= 2);
      for (const l of fits.length ? fits : own) {
        const cost = Math.max(0, l.n - n), stock = plain + n; let s = -99, why = '', hot = false;
        if (l.id === 'nuke') { if (hotNear || isHot(pad)) { s = 3 + m.trick * 2.7 + (foeHeavy ? 3.5 : 0) + (pileUp ? 1.6 : 0) + (lead < 0 ? 1.6 : 0) + (foeStack >= 4 ? 2 : 0) - cost * .5 - (armed < .4 ? 5 : 0) - (E ? 5 * (1 - E.hot) : 0); why = foeHeavy ? 'to crack their machine' : foeStack >= 4 ? 'to wreck their build' : 'to flatten them'; } }
        else if (l.make === 'weapon') {
          if (!weak) continue; const t = tier(weak);
          s = (t < .5 ? 8.6 : t < 1.5 ? 4.6 : t < 2.5 ? .6 : -3) - cost * .6 - (l.id === 'blaster' ? 2.2 : 0);
          if (foeHeavy && (l.id === 'rocket' || l.id === 'grenade')) s += 2.4;
          if (danger && l.id === 'shotgun') s += 1.6;
          if (foeStack >= 4 && (l.id === 'rocket' || l.id === 'grenade')) s += 1.3;
          if (w.game === 'hq' && (l.id === 'rocket' || l.id === 'grenade')) s += 1.5;            // only these dent a headquarters
          if (l.id === 'flame') s += (danger ? 1.5 : 0) - (foeHeavy ? 1 : 0); if (l.id === 'sniper') s += danger ? -1.2 : .3;
          if (l.id === 'hook') s += (foeStack >= 3 ? 1.2 : -2) + m.trick * 1.4 + (w.game === 'gold' ? .8 : 0) - (have.includes('hook') ? 3 : 0);
          if (have.includes(l.id)) s -= 1.1;                   // a mixed squad is a better squad
          why = t < .5 ? `${weak.name} is unarmed` : foeHeavy ? 'to fight their machine' : `${weak.name} needs a better gun`;
        } else if (l.id === 'mate') { if (all.length < 4 || (all.length < MAX_CREW && all.length <= theirSize)) { s = 3.6 + [0, 5.2, 3.2, 1.4, 0, 0][all.length] + Math.max(-1, theirSize - all.length) * .9 - cost * .4 - danger * 1.2 - (armed < .4 ? (all.length === 1 ? 1.8 : 3.4) : 0) - m.greed * .8; why = all.length === 1 ? `${up[0] && !up[0].ai ? 'you need' : 'one is not'} ${up[0] && !up[0].ai ? 'backup' : 'enough'}` : theirSize > all.length ? 'we are outnumbered' : 'to outnumber them'; } }
        else if (l.id === 'magnet') {                          // hands for the building crew and trouble for theirs. Never instead of being armed
          if (!trucks(w, team).length) { const far = w.blocks.filter(b => spare(b) && dist(b, pad) > 9).length; s = 3.8 + m.trick * 1.8 + (foeStack >= 3 ? 1.5 : 0) + (far >= 6 ? 1.3 : 0) + (all.length >= 3 ? 1.4 : all.length === 2 ? 0 : -6) - danger * 2.4 - cost * .3 + (stock >= l.n ? .6 : -2.5) - (armed >= .5 ? 0 : 5); why = foeStack >= 3 ? 'to pull their stack apart' : 'to haul crates home'; }
        }
        else {                                                 // a tank or a mech: only when the team can afford the time
          const mech = l.id === 'mech', ready = armed >= .6, open = down >= 2;
          if (ownHeavy < 1 && (!mech || hotNear || isHot(pad))) { s = (mech ? 6.4 + m.greed * 3 : l.id === 'jeep' ? 5.6 + m.nerve : 6.6 + m.greed) + down * 1.2 - danger * 2.4 - cost * .3 + (stock >= l.n ? .6 : -2.5) - (ready || (open && armed > .4) ? 0 : 6) - (all.length < 2 ? 4 : all.length < 3 ? 1.2 : 0) + (foeHeavy ? .8 : 0) + (lead < -2 ? .8 : 0) + (n >= 4 ? 1.5 : 0) + (w.game === 'hq' ? 1.2 : 0); why = open ? 'they are down, now is the time' : foeHeavy ? 'to match theirs' : lead < -2 ? 'to turn this around' : 'the team is armed, time for the big push'; }
        }
        if (s > -50 && hotNear && !l.needs && cost > 0 && !danger && rnd(w) < (.25 + m.trick * .45) * (E ? E.hot : 1)) { hot = true; s += .5; }
        s += rnd(w) * 1.3; if (!best || s > best.s) best = { s, id: l.id, hot: hot || !!l.needs || isHot(pad), why, for: l.make === 'weapon' ? weak && weak.id : null };
      }
      if (best && best.s > 0) plan = pad.plan = { id: best.id, hot: best.hot, why: best.why, for: best.for, ordered: false, at: w.t };
    }
    if (enemies.length === 0 && down >= 1 && w.game !== 'hq') m.regroup = w.t + RESPAWN[w.mode] + 6;          // they are all out: use the breather, don't camp their pad
    // what is everybody doing?
    const heavy = plan && byId(plan.id).n >= 6, driven = machines(w, team).some(v => v.driver !== null);
    m.stance = danger ? 'defend' : m.regroup > w.t ? 'regroup' : driven || nuker || down >= 2 || mine > his * 1.55 ? 'push' : foeStack >= 4 && armed > .45 ? 'raid' : heavy ? 'build' : 'skirmish';
    m.why = plan ? plan.why : '';
    const sorted = [...crew].sort((a, b) => { const k = u => dist(u, { x: 0, z: 0 }) - (u.role === 'build' ? 9 : 0) - (u.carry ? 9 : 0); return Math.round(tier(a) - tier(b)) || k(a) - k(b); });   // whoever is on the job stays on it
    const want = !plan ? 0 : plan.ordered ? Math.max(1, crew.length - (danger ? 1 : 0)) : heavy ? Math.max(1, crew.length - (danger || enemies.some(e => dist(e, pad) < 14) ? 1 : 0)) : m.stance === 'push' ? 1 : 2;
    sorted.forEach((u, i) => { u.role = busy && i === 0 ? 'help' : plan && (i < want || tier(u) < .5) ? 'build' : m.stance === 'defend' || (heavy && !driven) ? 'guard' : 'fight'; });
    if (w.game === 'hq') {                                     // break theirs, keep ours
      const home = hqOf(w, team), goal = hqOf(w, other), at = enemies.filter(e => dist(e, home) < 12), fit = crew.filter(u => !u.carry && tier(u) >= 1), burning = w.t - (home.hit ?? -99) < 5, unwatched = !enemies.some(e => dist(e, goal) < 13);
      const race = goal.hp < home.hp * .6 || goal.hp < goal.max * .2, strong = mine > his * 1.05 || driven || nuker || down >= 1;
      if (at.length || burning) { const k = race && !at.some(e => !person(e)) ? 1 : Math.max(1, at.length + 1); [...fit].sort((a, b) => dist(a, home) - dist(b, home)).slice(0, k).forEach(u => { u.role = 'home'; }); m.stance = 'defend'; }
      const off = fit.filter(u => u.role !== 'home');
      if (strong || race) { const keep = heavy && !driven && !race && down === 0 ? 1 : 0; off.sort((a, b) => tier(b) - tier(a)).slice(0, Math.max(1, off.length - keep)).forEach(u => { if (tier(u) >= 1.5 || race || down) u.role = 'siege'; }); if (off.some(u => u.role === 'siege') && m.stance !== 'defend') m.stance = 'siege'; }
      else if (unwatched && m.nerve > .3 && off.length > 1) { const u = off.filter(u => tier(u) >= 2).sort((a, b) => dist(a, goal) - dist(b, goal))[0]; if (u) { u.role = 'siege'; if (m.stance !== 'defend') m.stance = 'sneak'; } }
      for (const v of machines(w, team)) if (v.driver !== null) { const u = unit(w, v.driver); if (u && u.ai) u.role = at.some(e => !person(e)) && dist(v, home) < 16 ? 'home' : 'siege'; }
      if (!(m.hole && w.t - m.hole > 22) && mine < his * .5 && all.length < 3 && !at.length && !race) { m.stance = 'rebuild'; m.hole ||= w.t; for (const u of crew) if (u.role !== 'build') u.role = pad.plan ? 'build' : 'guard'; }
    }
    if (w.game === 'gold') {                                   // the golden crate comes first: somebody runs, somebody covers, somebody goes thieving
      const g = goldNow(w), rack = rackOf(w, team), rich = others(w, team).filter(t => w.score[t] > 0 && (w.lock?.[t] || 0) < w.t + 3).sort((a, b) => w.score[b] * 3 - dist(rackOf(w, b), pad) / 8 - w.score[a] * 3 + dist(rackOf(w, a), pad) / 8)[0], loot = rackOf(w, m.loot = rich || other), on = crew.filter(u => !u.carry || u.carry === 'gold'), foot = [...on].sort((a, b) => dist(a, g || rack) - dist(b, g || rack)), human = up.some(u => !u.ai);
      const raider = enemies.find(e => person(e) && dist(e, rack) < 7);
      // alone with a pea-shooter against a pack? Arm up and find some friends first, unless they are about to win.
      const hopeless = !(m.hole && w.t - m.hole > 22) && mine < his * .55 && w.score[other] < w.goal - 1 && all.length < 3;
      if (hopeless && g && (g.loose ? enemies.some(e => dist(e, g) < 11) : g.team !== team)) { m.stance = 'rebuild'; m.hole ||= w.t; for (const u of crew) if (u.role !== 'build') u.role = pad.plan ? 'build' : 'guard'; }
      else if (g && g.loose) { const run = foot.find(u => u.role === 'gold') || foot[0]; if (run && !(human && up.some(u => !u.ai && dist(u, g) < dist(run, g) - 3))) run.role = 'gold'; const cover = foot.find(u => u !== run && tier(u) >= 1); if (cover && crew.length > 2) cover.role = 'escort'; m.stance = 'race'; }
      else if (g && g.team === team) { foot.filter(u => u !== g.by && tier(u) >= 1).slice(0, 2).forEach(u => { u.role = 'escort'; }); m.stance = 'escort'; }
      else if (g) { foot.filter(u => tier(u) >= 1 || dist(u, g) < 10).slice(0, 3).forEach(u => { u.role = 'hunt'; }); m.stance = 'hunt'; }
      else if (hopeless) { m.stance = 'rebuild'; m.hole ||= w.t; for (const u of crew) if (u.role !== 'build') u.role = pad.plan ? 'build' : 'guard'; }
      else if (rich && (crew.length > 1 || (lead <= -4 && armed > .8)) && !danger && (lead < 0 || mine > his * 1.2 || down || m.trick > .45 || w.score[rich] >= w.goal - 2) && (m.nerve > .25 || lead < 0 || m.trick > .6)) { const t = foot.filter(u => tier(u) >= 1).sort((a, b) => dist(a, loot) - dist(b, loot))[0]; if (t) { t.role = 'thief'; m.stance = 'steal'; } }
      // everybody is looking at the golden crate: a good moment for one of us to be at somebody's rack
      if (g && rich && g.team !== team && crew.length > 2 && !hopeless && m.trick > .3 && !danger) { const t = foot.filter(u => !['gold', 'guard'].includes(u.role) && tier(u) >= 1 && !u.carry).sort((a, b) => dist(a, loot) - dist(b, loot))[0]; if (t && dist(t, loot) < 26) t.role = 'thief'; }
      if (raider && !(g && g.team === team)) { const q = foot.filter(u => u.role !== 'gold').sort((a, b) => dist(a, rack) - dist(b, rack))[0]; if (q) q.role = 'guard'; m.stance = 'defend'; }
    }
    for (const v of trucks(w, team)) { const u = v.driver !== null && unit(w, v.driver); if (u && u.ai) u.role = 'haul'; }
    if (!plan?.ordered || crew.length > 1) mischief(w, team, m, up, crew, plan);
  }

  /* Sabotage. One troublemaker at a time, for a few seconds, then the team leaves it alone for a while: harassment,
     never a substitute for building. A stack is worth a visit when it is tall, nearly finished or has a red crate in
     it, close by, and badly guarded. The crates are not carried home: they are thrown away on the spot. */
  const SAB = { most: 3, rest: [18, 13], time: 11, alone: 13 };
  function mischief(w, team, m, up, crew, plan) {
    let j = m.sab; const u0 = j && crew.find(u => u.id === j.id), p0 = j && padOf(w, j.team);
    if (j && (!u0 || w.t > j.until || j.took >= SAB.most || (!count(p0) && !u0.carry) || w.out[j.team] || u0.hp < u0.max * .35 || u0.carry === 'gold')) { m.sab = j = null; m.sabAt = w.t + SAB.rest[0] + rnd(w) * SAB.rest[1] * (1.4 - m.trick); }
    if (!j) {
      if (w.t < (m.sabAt ??= 14 + rnd(w) * 10) || m.stance === 'rebuild' || m.stance === 'regroup' || (m.stance === 'defend' && m.danger)) return;
      const builders = crew.filter(u => u.role === 'build').length;
      const free = crew.filter(u => !u.carry && u.hp > u.max * .55 && !['gold', 'thief', 'escort', 'home', 'hunt'].includes(u.role) && (u.role !== 'build' || builders > 1 || (up.length === 1 && !count(padOf(w, team)))));
      let best = null, top = 0;
      for (const t of others(w, team)) {
        const p = padOf(w, t), n = count(p); if (n < 2) continue; const l = p.plan && byId(p.plan.id), left = l ? l.n - n : 3;
        const guards = w.units.filter(e => e.team === t && dist(e, p) < 8 && (!person(e) || e.gun)).reduce((k, e) => k + (person(e) ? 1 : 3), 0);
        for (const u of free) { const d = dist(u, p); if (up.length < 2 && d > SAB.alone) continue; const v = n * .8 + (left <= 2 ? 2.5 : 0) + (isHot(p) ? 2 : 0) + m.trick * 2 - guards * 1.7 - d / 7 + (t === m.rival ? .8 : 0); if (v > top) { top = v; best = { id: u.id, team: t, until: w.t + SAB.time + d / 6, took: 0 }; } }
      }
      if (!best) { m.sabAt = w.t + 1.5; return; } j = m.sab = best;
    }
    const u = crew.find(u => u.id === j.id); if (u) u.role = 'sabotage';
  }
  // A running jump and a throw: further, and over whoever is in the way. True once it has left the hands.
  function hurl(w, u, dir) {
    if (!u.leap || w.t - u.leap > 1) { u.leap = w.t; u.jumpAt = w.t; }
    if (u.y > .8 || w.t - u.leap > .45) { u.leap = 0; u.yaw = dir; toss(w, u, dir); return true; } return false;
  }
  function meddle(w, u, foe, d, m, dt, shootNow) {
    const j = m.sab, p = j && padOf(w, j.team); if (!p) return false; const q = dist(u, p);
    if (u.carry === 'gold') return false;
    if (u.carry) {
      if (q > 9 && !u.leap) return false;                      // it was one of ours all along: carry on as normal
      if (u.carry === 'boom') {                                // a red one: light it, leave it with them, run
        const a = Math.atan2(p.x - u.x, p.z - u.z); damage(w, 'boom', u.load ||= {}, 9, u.x, u.y + 2.4, u.z, { by: u.id, team: u.team });
        letGo(w, u, u.x + Math.sin(a) * .8, u.y + 1.6, u.z + Math.cos(a) * .8, Math.sin(a) * 2, 2, Math.cos(a) * 2); j.took = SAB.most; return true;
      }
      const mine = padOf(w, u.team), a = Math.atan2(u.x - p.x, u.z - p.z), h = Math.atan2(mine.x - u.x, mine.z - u.z), turn = Math.atan2(Math.sin(h - a), Math.cos(h - a));
      if (hurl(w, u, a + Math.max(-1.1, Math.min(1.1, turn)) + (rnd(w) - .5) * .5)) { j.took++; u.stay = null; u.pullAt = w.t + .35; }     // away from their pad, and towards ours if it's roughly that way
      return true;
    }
    if (foe && d < 3.4 && u.gun && u.ammo > 0 && q > 4) return false;                                                   // somebody in the way: deal with them first
    if (!goTo(w, u, p.x, p.z, 3.1, dt)) { shootNow(); return true; }
    if (w.t < (u.pullAt || 0)) { shootNow(); return true; }
    const i = cellFor(p, u, true); if (i < 0) return false;
    if (!j.told) { j.told = true; say(w, 'raid', { team: p.team, from: u.team, by: u.name, unit: u.id, x: p.x, z: p.z }); }
    lift(w, u, p, i); u.leap = 0; say(w, 'take', { x: u.x, z: u.z }); return true;
  }

  // Is there a tall rock on the line between two points? Low walls count only for someone who isn't jumping.
  function blocked(w, a, b, low) {
    const dx = b.x - a.x, dz = b.z - a.z, L = dx * dx + dz * dz || 1;
    return mapOf(w).rocks.some(([x, z, R, h]) => { if (h < 1.3 && !low) return false; const t = ((x - a.x) * dx + (z - a.z) * dz) / L; return t > .03 && t < .97 && Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < R * .95; });
  }
  /* Finding a way round. A coarse grid over the map, worked out once per size of body; low walls cost a little for
     anyone who can hop them and are solid for a tank. Returns the furthest point on the route that can be walked to directly. */
  const GRID = 1.1, navs = {};
  function navOf(w, u) {
    const kind = u.big ? 'mech' : KINDS[u.kind] ? u.kind : 'mate', K = KINDS[kind], key = w.map + (w.game === 'hq' ? 'h' : '') + (kind === 'guy' || kind === 'mate' ? 'p' : kind); if (navs[key]) return navs[key];
    const m = mapOf(w), n = Math.ceil(m.size / GRID), side = 2 * n + 1, cost = new Float32Array(side * side);
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
      const x = (i - n) * GRID, z = (j - n) * GRID; let c = m.square || Math.hypot(x, z) < m.size - K.r * .6 ? 1 : 0;
      for (const [a, b, R, h] of m.rocks) { const e = Math.hypot(x - a, z - b) - R - K.r * .92; if (e < .12) { if (h < 1.3 && !K.wheels) c = c && Math.max(c, 2.2); else c = 0; } else if (e < .7 && c) c += .5; }
      for (const p of m.pads) if (c && Math.hypot(x - p.x, z - p.z) < 1.7 + K.r) c += 5;
      if (!m.ring) for (const t of w.targets) if (t.hq) { const e = Math.hypot(x - t.x, z - t.z) - t.r - K.r; if (e < .2) c = 0; }
      cost[j * side + i] = c;
    }
    return navs[key] = { n, side, cost };
  }
  const walkable = (g, ax, az, bx, bz) => { const L = Math.hypot(bx - ax, bz - az), k = Math.ceil(L / .5); for (let i = 1; i <= k; i++) { const c = g.cost[(Math.round((az + (bz - az) * i / k) / GRID) + g.n) * g.side + Math.round((ax + (bx - ax) * i / k) / GRID) + g.n]; if (!c || c > 3) return false; } return true; };
  function route(w, u, x, z) {
    const g = navOf(w, u), { n, side, cost } = g, cell = (x, z) => { const q = v => Math.max(0, Math.min(side - 1, Math.round(v / GRID) + n)); let i = q(x), j = q(z); if (cost[j * side + i]) return j * side + i; let best = -1, d = 1e9; for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) { const I = i + a, J = j + b; if (I < 0 || J < 0 || I >= side || J >= side || !cost[J * side + I]) continue; const e = Math.hypot((I - n) * GRID - x, (J - n) * GRID - z); if (e < d) { d = e; best = J * side + I; } } return best; };
    const from = cell(u.x, u.z), to = cell(x, z); if (from < 0 || to < 0 || from === to) return null; let end = to, closest = 1e9;
    const best = new Float32Array(side * side).fill(1e9), prev = new Int32Array(side * side).fill(-1), open = [[0, from]], tx = to % side, ty = to / side | 0; best[from] = 0;
    for (let guard = 0; open.length && guard < 4000; guard++) {
      let m = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[m][0]) m = i; const [, c] = open[m]; open[m] = open[open.length - 1]; open.pop(); if (c === to) { end = to; break; }
      const ci = c % side, cj = c / side | 0, left = Math.hypot(ci - tx, cj - ty); if (left < closest) { closest = left; end = c; }   // can't fit all the way? get as near as possible
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { if (!a && !b) continue; const I = ci + a, J = cj + b; if (I < 0 || J < 0 || I >= side || J >= side) continue; const q = J * side + I; if (!cost[q] || (a && b && (!cost[cj * side + I] || !cost[J * side + ci]))) continue; const v = best[c] + cost[q] * (a && b ? 1.414 : 1); if (v < best[q] - 1e-4) { best[q] = v; prev[q] = c; open.push([v + Math.hypot(I - tx, J - ty), q]); } }
    }
    if (end === from) return null; const path = []; for (let c = end; c !== from && c >= 0; c = prev[c]) path.push({ x: (c % side - n) * GRID, z: ((c / side | 0) - n) * GRID });
    return path.reverse();
  }
  // Where to head right now to end up at (x, z).
  function heading(w, u, x, z) {
    const g = navOf(w, u); if (walkable(g, u.x, u.z, x, z)) { u.path = null; return { x, z }; }
    if (!u.path || w.t > u.pathAt || Math.hypot(u.goal.x - x, u.goal.z - z) > 2) { u.path = route(w, u, x, z); u.pathAt = w.t + .6 + rnd(w) * .3; u.goal = { x, z }; }
    if (!u.path || !u.path.length) return { x, z };
    while (u.path.length > 1 && (Math.hypot(u.path[0].x - u.x, u.path[0].z - u.z) < .8 || walkable(g, u.x, u.z, u.path[1].x, u.path[1].z))) u.path.shift();
    return u.path[0];
  }
  // Can't see someone? Don't chase them round a rock: pick a spot they can be shot from, near and easy to reach, and commit to it for a moment.
  function vantage(w, b, foe, far, G) {
    if (b.spot && w.t < b.spot.until && b.spot.foe === foe.id && Math.hypot(b.spot.x - b.x, b.spot.z - b.z) > .8) return b.spot;
    const g = navOf(w, b); let best = null, s = 1e9;
    for (const R of [far, far * .65]) for (let i = 0; i < 14; i++) {
      const a = i / 14 * 6.283, p = { x: foe.x + Math.sin(a) * R, z: foe.z + Math.cos(a) * R, y: 0, kind: b.kind }; if (Math.hypot(p.x, p.z) > mapOf(w).size - 1 || !clearShot(w, p, foe, G) || !walkable(g, p.x, p.z, p.x + .1, p.z)) continue;
      const q = Math.hypot(p.x - b.x, p.z - b.z) + (walkable(g, b.x, b.z, p.x, p.z) ? 0 : 5) + ((p.x - b.x) * (b.mvx || 0) + (p.z - b.z) * (b.mvz || 0) < 0 ? 3 : 0); if (q < s) { s = q; best = p; }
    }
    return b.spot = best ? { ...best, foe: foe.id, until: w.t + 1.8 } : { x: foe.x, z: foe.z, foe: foe.id, until: w.t + .8 };
  }
  // Nothing urgent to do? Keep moving: wander between good spots in an area instead of standing about.
  function patrol(w, u, cx, cz, R, dt) {
    if (!u.beat || w.t > u.beat.until || Math.hypot(u.beat.x - u.x, u.beat.z - u.z) < 1.2 || Math.hypot(u.beat.x - cx, u.beat.z - cz) > R + 1) {
      const g = navOf(w, u); for (let i = 0; i < 12; i++) { const a = rnd(w) * 6.283, d = R * (.35 + .65 * rnd(w)), x = cx + Math.sin(a) * d, z = cz + Math.cos(a) * d; u.beat = { x, z, until: w.t + 4 }; if (Math.hypot(x, z) < mapOf(w).size - 1.5 && Math.hypot(x - u.x, z - u.z) > 3 && walkable(g, x, z, x + .1, z)) break; }
    }
    goTo(w, u, u.beat.x, u.beat.z, .8, dt);
  }
  // Walk towards a point: slides round tall rocks, pads and machines, and hops over low walls. True once within "stop".
  function goTo(w, u, gx, gz, stop, dt) {
    if (w.ring && spinning(w)) { const r = Math.hypot(gx, gz), R = mapOf(w).ring; if (r > R) { const me_ = Math.hypot(u.x, u.z) || 1; if (me_ > R - 3) { if (me_ > R - 1.2) walk(w, u, -u.x / me_, -u.z / me_, dt); return false; } gx = u.x / me_ * (R - 2.5); gz = u.z / me_ * (R - 2.5); } }      // what they want is going round and round: wait at the edge until it stops
    if (Math.hypot(gx - u.x, gz - u.z) <= stop) { u.path = null; return true; }
    const via = mapOf(w).teams ? heading(w, u, gx, gz) : { x: gx, z: gz }, x = via.x, z = via.z;
    const dx = x - u.x, dz = z - u.z, d = Math.hypot(dx, dz) || .01;
    let ux = dx / d, uz = dz / d; const K = KINDS[u.kind], near = K.r + .75, legs = !K.wheels;
    if (w.t > (u.checkAt || 0)) {                              // wedged? squeeze past for a moment
      if (u.checkAt && w.t - u.checkAt < .1 && Math.hypot(u.x - u.wasX, u.z - u.wasZ) < 1.2) { u.squeeze = w.t + 1.2; u.side = -u.side; if (legs) u.jumpAt = w.t; }
      u.checkAt = w.t + 1; u.wasX = u.x; u.wasZ = u.z;
    }
    const squeeze = u.squeeze > w.t, walls = [...mapOf(w).rocks, ...w.targets.filter(t => t.hq).map(t => [t.x, t.z, t.r, 9]), ...(squeeze ? [] : [...w.pads.map(p => [p.x, p.z, 1.9, 9]), ...w.units.filter(v => v !== u && !person(v)).map(v => [v.x, v.z, KINDS[v.kind].r, 9])])];
    let close = null, gap = 1e9;
    for (const k of walls) { const [a, b, R] = k, e = Math.hypot(a - u.x, b - u.z); if (Math.hypot(a - x, b - z) < R || e - R > gap || e > R + near + .3 || e > d + R || (a - u.x) * ux + (b - u.z) * uz <= 0) continue; close = k; gap = e - R; }
    if (close) {
      const [a, b, R, h] = close, ex = a - u.x, ez = b - u.z, e = Math.hypot(ex, ez) || .01;
      if (h < 1.3 && legs) { if (u.y < .1 && !u.vy) u.jumpAt = w.t; }                 // low wall: over the top
      else if (Math.abs(ux * ez - uz * ex) < R + K.r + .15) {
        const c = -ez * ux + ex * uz, k = Math.abs(c) < .25 * e ? u.side : c >= 0 ? 1 : -1, out = Math.max(0, R + K.r + .3 - e);
        ux = -ez / e * k - ex / e * out; uz = ex / e * k - ez / e * out; const q = Math.hypot(ux, uz); ux /= q; uz /= q;
      }
    }
    const k = Math.min(1, Math.hypot(gx - u.x, gz - u.z) / 1.2); walk(w, u, ux * k, uz * k, dt); return false;
  }
  // The safe side of the nearest tall rock, seen from whoever is shooting.
  function cover(w, u, foe) {
    let best = null, s = 1e9;
    for (const [x, z, R, h] of mapOf(w).rocks) { if (h < 1.6) continue; const a = Math.atan2(x - foe.x, z - foe.z), p = { x: x + Math.sin(a) * (R + .9), z: z + Math.cos(a) * (R + .9) }, q = dist(p, u) - Math.min(8, dist(p, foe)) * .5; if (q < s) { s = q; best = p; } }
    return best;
  }
  // Point and shoot like a person: a beat to react, a little lead, a hand that isn't quite steady, bursts instead of a hose.
  function fireAt(w, b, u, foe, dt) {
    const G = GUNS[b.gun], E = easy(w, u.team); if (!G || b.ammo <= 0 || (w.ring && spinning(w) && onRing(w, foe))) return;
    if (u.eye !== foe.id) { u.eye = foe.id; u.eyeAt = w.t + .22 + rnd(w) * .25 + (E ? E.react : 0); }
    if (w.t > (u.wobbleAt || 0)) { u.wobbleAt = w.t + .3; u.wobble = (rnd(w) + rnd(w) - 1) * (.13 + Math.min(.1, Math.hypot(foe.mvx || 0, foe.mvz || 0) * .012)) * (E ? E.shake : 1); }
    const d = dist(b, foe), T = (G.lob ? BOMB.air : d / G.speed) * .7, x = foe.x + (foe.mvx || 0) * T - b.x, z = foe.z + (foe.mvz || 0) * T - b.z, a = Math.atan2(x, z) + (u.wobble || 0);
    b.looking = a; b.reach = Math.hypot(x, z) + (G.hook && !G.tow ? 2.5 : 0); const off = Math.abs(Math.atan2(Math.sin(a - b.aim), Math.cos(a - b.aim)));
    if (w.t < u.eyeAt || d > G.range * .95 || (G.blast > 2 && d < 3.2) || (b.gun === 'nuke' && d < 7)) return;
    if (!clearShot(w, b, foe, G)) { b.looking = null; u.eyeAt = Math.max(u.eyeAt, w.t + .12); return; }   // lost sight of them: look where you're going
    if (G.every < .3 && Math.sin(w.t * 2.6 + b.id * 1.7) < -.45) return;
    if (off > .3) return;                                     // still swinging round to them
    shoot(w, b, Math.sin(a), Math.cos(a));
  }

  /* Medipacks. Being hurt is only the start of the question. Who can see me, who is aiming at me, would I win this
     fight, can anyone cover the box, does a friend need it more? Out of that comes one of four choices, looked at again
     a couple of times a second:
       go     nobody can stop me: walk over and take it
       fight  under fire but winning, or cornered: deal with them first, drifting towards the box while shooting
       dash   under fire, losing, but the box is a step or two away and not past them: weave and jump for it
       cover  under fire and losing: break their line of sight, and look again from there */
  const harm = (b, G) => G ? G.dmg * Math.min(8, (G.pellets || 1)) / Math.max(.09, G.every) * (G.every < .3 ? .32 : .4) : 0;
  const armedFoe = e => (person(e) ? e.gun && !e.carry : e.driver !== null) && e.ammo > 0;
  function weigh(w, u, list, was) {
    const lost = 1 - u.hp / u.max; if (lost < .2) return null;                                                          // a scratch: leave it for when it counts
    const guns = list.filter(e => e.hp > 0 && armedFoe(e)), covers = (e, p) => dist(e, p) < GUNS[e.gun].range && !blocked(w, e, p);
    const busy = u.role === 'siege' || u.role === 'thief' || u.role === 'home' || u.role === 'escort';
    let box = null, best = (busy ? 3 : 6) + lost * (busy ? 12 : 20), open = 0;
    for (const p of w.pickups) {
      if (!p.med) continue; const q = dist(p, u);
      if (w.units.some(v => v !== u && v.team === u.team && person(v) && !v.riding && v.hp / v.max < u.hp / u.max - .15 && dist(v, p) < q + 4)) continue;       // a friend is worse off
      const mid = { x: (p.x + u.x) / 2, z: (p.z + u.z) / 2 }, seen = guns.filter(e => covers(e, p) || covers(e, mid)).length, race = guns.some(e => dist(e, p) < q - 1.5) ? 4 : 0;
      const cost = q + seen * 3 + race; if (cost < best) { best = cost; box = p; open = seen; }
    }
    if (!box) return null;
    const on = guns.filter(e => covers(e, u)), aimed = on.filter(e => Math.abs(Math.atan2(Math.sin(Math.atan2(u.x - e.x, u.z - e.z) - e.aim), Math.cos(Math.atan2(u.x - e.x, u.z - e.z) - e.aim))) < .45);
    const hot = aimed.length > 0 || (on.length > 0 && (w.t - u.hurtAt < 1.6 || was === 'fight')), q = dist(box, u), G = u.ammo > 0 && GUNS[u.gun];
    if (!hot) return open === 0 || (q < 4 && !on.length) ? { do: 'go', box } : lost > (was === 'cover' && guns.some(e => dist(e, u) < 14) ? .35 : .55) ? { do: 'cover', box } : null;   // quiet here but the box is watched: only wait for it if I really need it
    const near = nearest(aimed.length ? aimed : on, u), life = u.hp / (on.reduce((n, e) => n + harm(e, GUNS[e.gun]) * (aimed.includes(e) ? 1 : .35), 0) || .1);
    const kill = G && dist(near, u) < G.range ? near.hp / harm(u, G) * (person(near) ? 1 : 1.3) : 1e9, past = dist(near, box) < dist(near, u) - 1 && dist(near, box) < 4;
    if (kill < life * (lost < .5 ? 1.35 : 1.1)) return { do: 'fight', box, at: near.id };
    if (q / KINDS[u.kind].speed < Math.min(1, life * .55) && !past) return { do: 'dash', box };
    if (G && dist(near, u) < 3.5) return { do: 'fight', box, at: near.id };                                             // too close to turn my back on
    return lost > (was === 'cover' ? .4 : .55) ? { do: 'cover', box, at: near.id } : null;                               // still got plenty in me? carry on fighting as usual
  }
  // Hurt, nobody about and no box in reach: crack a crate open and hope. Even without a medipack there is ammo in it.
  /* Is a gun on the floor worth having? What each one is good for right now, times how much is left in it, against
     what is already in hand. The bigger the gain the further it's worth walking, and nobody strolls over to one in
     front of somebody aiming at them unless they are out of ammo. */
  const worthOf = (w, u, gun, ammo, foe) => {
    if (!gun || !(ammo > 0)) return 0; const b = gun.replace('_x', ''), heavy = foe && !person(foe), close = foe && dist(foe, u) < 6;
    let v = gun.endsWith('_x') ? 3 : TIER[b] || 2; if (b === 'nuke') v = heavy ? 4 : 1.8;
    if (heavy) v += b === 'rocket' || b === 'grenade' ? .8 : b === 'shotgun' || b === 'flame' ? -.3 : 0; else if (foe) v += close ? (b === 'sniper' ? -.7 : b === 'shotgun' || b === 'flame' ? .7 : b === 'rocket' || b === 'grenade' ? -.4 : 0) : b === 'shotgun' || b === 'flame' ? -.3 : b === 'sniper' ? .4 : 0;
    return v * (.35 + .65 * Math.min(1, ammo / GUNS[gun].start));
  };
  function better(w, u, foe, list) {
    if (u.gun && u.ammo > 0 && w.t - (u.swapAt ?? -9) < 6) return null;                                                 // just chose one: give it a go
    const now = worthOf(w, u, u.gun, u.ammo, foe), dry = now === 0, aimedAt = !dry && list.some(e => armedFoe(e) && dist(e, u) < GUNS[e.gun].range && w.t - u.hurtAt < 1.5 && !blocked(w, e, u));
    if (aimedAt) return null;
    let best = null, top = 0;
    for (const p of w.pickups) {
      if (!swappable(w, u, p)) continue; const d = dist(p, u), gain = worthOf(w, u, p.gun, leftIn(p), foe) - now; if (d > 13 || (!dry && gain < .7)) continue;
      if (!dry && list.some(e => person(e) && dist(e, p) < d - 2)) continue;                                             // they'd get there first
      const s = gain * 5 - d; if (s > (dry ? -13 : 0) && (!best || s > top)) { best = p; top = s; }
    }
    return best;
  }
  function forage(w, u, list, dt, shootNow) {
    const f = u.dig; if (f && (w.t > f.until || u.hp > u.max * .8 || !w.blocks.some(b => b.id === f.id && spare(b)))) { u.dig = null; u.digAt = w.t + (w.t > f.until ? 6 : 1); }
    const quiet = w.t - u.hurtAt > .8 && !list.some(e => armedFoe(e) && dist(e, u) < 15 && !blocked(w, e, u));
    if (!quiet || u.role === 'siege' || u.role === 'thief' || u.role === 'escort' || u.role === 'hunt') { u.dig = null; return false; }
    if (!u.dig) {
      if (w.t < (u.digAt || 0) || u.hp > u.max * .65 || w.pickups.some(p => p.med && dist(p, u) < 16)) return false;
      const spares = w.blocks.filter(b => b.type === 'plain' && spare(b)); if (spares.length < 5) return false;        // not the last few: those are for building
      const b = nearest(spares.filter(b => !w.units.some(q => q !== u && q.team === u.team && q.job === b.id)), u, 9); if (!b) { u.digAt = w.t + 1; return false; }
      u.dig = { id: b.id, until: w.t + 6 };
    }
    const b = w.blocks.find(b => b.id === u.dig.id); if (goTo(w, u, b.x, b.z, 1.5, dt)) { u.yaw = Math.atan2(b.x - u.x, b.z - u.z); melee(w, u, u.yaw); } shootNow(); return true;
  }
  function medic(w, u, foe, list, dt, shootNow) {
    let c = u.med;
    if (c && !w.pickups.includes(c.box) && !w.pickups.some(p => p.id === c.box.id)) c = u.med = null;
    if (w.t > (u.medAt || 0) || (c && c.do === 'go' && w.t - u.hurtAt < .1)) {
      u.medAt = w.t + .35 + rnd(w) * .2; const n = weigh(w, u, list, c && c.do);
      if (!n || !c || n.do !== c.do) { if (!(c && w.t - c.t < .7 && c.do !== 'go')) c = u.med = n && { ...n, t: w.t }; } else { c.box = n.box; c.at = n.at; }
      if (c && c.do === 'cover' && w.t - c.t > 3.5) { c = u.med = null; u.medAt = w.t + 4; }                              // waited long enough: get on with the game
    }
    if (!c) return forage(w, u, list, dt, shootNow);
    const box = c.box, near = list.find(e => e.id === c.at) || foe, G = u.gun && u.ammo > 0 && GUNS[u.gun];
    if (c.do === 'go') { goTo(w, u, box.x, box.z, .4, dt); shootNow(); return true; }
    if (c.do === 'dash') {
      const q = dist(box, u) || .01, k = Math.sin(w.t * 9 + u.id) * (q > 2 ? .55 : 0), x = (box.x - u.x) / q, z = (box.z - u.z) / q;
      if (blocked(w, u, box, true)) goTo(w, u, box.x, box.z, .4, dt); else walk(w, u, x - z * k, z + x * k, dt);
      if (u.y < .1 && q > 2.5 && rnd(w) < 2 * dt) u.jumpAt = w.t; shootNow(); return true;
    }
    if (!near) return false;
    if (c.do === 'cover') {
      const p = cover(w, u, near); if (!p) return false;
      if (!goTo(w, u, p.x, p.z, .5, dt) && w.t - u.hurtAt < 1 && u.y < .1 && rnd(w) < 1.2 * dt) u.jumpAt = w.t;
      shootNow(); return true;
    }
    if (!G || !clearShot(w, u, near, G)) return false;                                                                  // fight, but no shot from here: the usual moves find one
    const q = dist(near, u) || .01, x = (near.x - u.x) / q, z = (near.z - u.z) / q, want = G.pellets && !G.blast ? 3.8 : Math.min(8, G.range * .62);
    if (w.t > (u.turnAt || 0)) { u.turnAt = w.t + .7 + rnd(w) * .9; const l = (box.x - u.x) * z - (box.z - u.z) * x; u.side = rnd(w) < .75 ? (l > 0 ? 1 : -1) : -u.side; }     // sidestep, mostly the way the box is
    const f = q > want + 1.2 ? .8 : q < want - 1.2 ? -.8 : 0; walk(w, u, z * u.side * .8 + x * f, -x * u.side * .8 + z * f, dt);
    fireAt(w, u, u, near, dt); return true;
  }

  const goalNear = (w, e) => e.hp < e.max * .15;                 // one last push: ignore everything else
  const turnTo = (from, to, most) => { const d = Math.atan2(Math.sin(to - from), Math.cos(to - from)); return from + Math.max(-most, Math.min(most, d)); };
  /* How good the computer's teams are. w.skill 3, or nothing, is the brain at full strength. Below that the same brain has human
     limits: slower feet, slower eyes, a shakier hand, a pause to think with every crate, fewer dirty tricks. Health and
     damage never change, and a team with a player on it always has its crew at full strength. */
  const EASE = { 1: { pace: .74, react: .6, shake: 2.6, fire: 1.7, hit: 2, turn: .55, pause: 1.1, hop: .15, trick: .15, dodge: .8, think: 1.3, hot: .25 }, 2: { pace: .87, react: .28, shake: 1.7, fire: 1.3, hit: 1.4, turn: .75, pause: .5, hop: .5, trick: .5, dodge: 1.3, think: .8, hot: .6 } };
  const easy = (w, team) => w.skill && EASE[w.skill] && !Object.keys(w.players).some(p => me(w, p)?.team === team) ? EASE[w.skill] : null;
  function brain(w, u, dt) {
    const E = easy(w, u.team), v0 = E && (u.riding ? unit(w, u.riding) || u : u), c0 = E && v0.cool, h0 = E && u.hitCool, had = E && u.carry;
    if (E && w.t < (u.ponder || 0) && w.t - u.hurtAt > 1 && !w.over) return;
    brain1(w, u, dt, E); if (!E) return;
    if (v0.cool > c0 && v0.cool >= .3) v0.cool *= E.fire; if (u.hitCool > h0) u.hitCool *= E.hit; if (u.carry !== had && u.carry !== 'gold') u.ponder = w.t + E.pause * (.6 + rnd(w) * .8);
  }
  function brain1(w, u, dt, E) {
    const b0 = u.riding ? unit(w, u.riding) || u : u, was = b0.aim; b0.looking = b0.sight = null; think1(w, u, dt);
    const b = u.riding ? unit(w, u.riding) || u : u; if (b !== b0 || isDead(w, b)) return;
    if (b.looking !== null) { b.eyes = b.looking; b.eyesAt = w.t; }                              // looking at somebody
    const goal = b.looking !== null ? b.looking : w.t - (b.eyesAt ?? -9) < .45 && !b.carry ? b.eyes : b.yaw;   // lost them for a blink? keep facing there before turning away
    b.aim = turnTo(was, goal, (person(b) ? 11 : 5) * (E ? E.turn : 1) * dt);
  }
  /* Driving the magnet truck. It has two jobs: pull their stack apart, and fetch crates from the middle to our own pad.
     Whichever is worth more right now. It is no weapon, so nobody goes looking for a fight in it: it shoves people off
     only when it is badly hurt or they are on top of it. With a gun in hand there is always something better: get out and use that. */
  function errand(w, v, team, m) {
    const home = padOf(w, team), G = GUNS[v.gun] || GUNS.magnetgun, R = G.hook, stock = w.blocks.filter(b => spare(b) && dist(b, home) < 7).length; let best = null;
    for (const p of w.pads) { const n = count(p); if (p.team === team || w.out[p.team] || n < 2) continue; const l = p.plan && byId(p.plan.id), guards = w.units.filter(e => e.team === p.team && dist(e, p) < 8 && armedFoe(e)).length, s = n * 1.6 + (l && l.n - n <= 2 ? 3.5 : 0) + (isHot(p) ? 2 : 0) + m.trick * 2 - guards * 1.1 - dist(p, v) / 6; if (!best || s > best.s) best = { what: 'wreck', x: p.x, z: p.z, team: p.team, s }; }
    if (stock < 8) { const c = bunch(w, R, b => dist(b, home) > 7 && !w.pads.some(p => p.team !== team && !w.out[p.team] && dist(b, p) < 3.5), c => -dist(c, v) / 8 - dist(c, home) / 14); if (c && c.n >= (stock < 3 ? 1 : 2)) { const s = c.s + (stock < 3 ? 3.5 : stock < 6 ? 1.5 : -1); if (!best || s > best.s) best = { what: 'haul', x: c.x, z: c.z, s }; } }
    return best;
  }
  // Where to stand to bring a bunch home in one pull: by our pad if the cable is long enough, or as near to it as it allows.
  function berth(w, v, home, job, range) {
    const g = navOf(w, v), a0 = Math.atan2(job.x - home.x, job.z - home.z); let best = null;
    for (const r of [4, 5.5, 8, 11]) for (const k of [0, .5, -.5, 1, -1, 1.5, -1.5]) { const p = { x: home.x + Math.sin(a0 + k) * r, z: home.z + Math.cos(a0 + k) * r }, d = dist(p, job); if (d > range || d < 5 || blocked(w, p, job, true) || !walkable(g, p.x, p.z, p.x + .1, p.z)) continue; const s = r * 1.6 + dist(p, v) * .5 + (walkable(g, v.x, v.z, p.x, p.z) ? 0 : 3); if (!best || s < best.s) best = { ...p, s }; }
    return best;
  }
  // Worth climbing into the truck? Only with work for it, nobody at the door, and somebody left on foot (or no crates at home to build with).
  function haulable(w, u, v, m, team, rivalNear) {
    if (v.ammo <= 0 || m.danger || ['gold', 'thief', 'escort', 'hunt', 'home', 'siege', 'sabotage'].includes(u.role)) return false; if (trucks(w, team).some(q => q !== v && q.driver !== null)) return false;
    const home = padOf(w, team), onFoot = w.units.some(q => q !== u && q.team === team && person(q) && !q.riding); if (!onFoot && w.blocks.filter(b => spare(b) && dist(b, home) < 9).length >= 4) return false; return !!errand(w, v, team, m);
  }
  function hopOut(w, u, v, keep) { const o = out(u.team); v.driver = null; v.keep = w.t + keep; v.task = null; u.riding = null; u.y = v.y; u.vy = 6; u.x = v.x + (v.x > 0 ? -2.4 : 2.4); u.z = v.z + o.z; u.role = 'fight'; u.stay = null; }
  function truck(w, u, v, list, foe, m, dt) {
    const team = u.team, home = padOf(w, team), G = GUNS[v.gun], armed = u.gun && u.ammo > 0, d = foe ? dist(foe, v) : 99, people = list.filter(person), close = nearest(people, v, 6), onFoot = w.units.some(q => q !== u && q.team === team && person(q) && !q.riding);
    const aim = (p, far) => { const a = Math.atan2(p.x - v.x, p.z - v.z), off = Math.abs(Math.atan2(Math.sin(a - v.aim), Math.cos(a - v.aim))); v.looking = a; if (off > .1 || v.cool > 0) return false; v.reach = far; shoot(w, v, Math.sin(a), Math.cos(a)); return true; };
    // things that need a gun, not a magnet
    const mineHq = w.game === 'hq' && hqOf(w, team), goal = w.game === 'hq' && hqOf(w, rival(w, team)), last = goal && goal.team !== team && goal.hp > 0 && goal.hp < goal.max * .15, raided = mineHq && people.some(e => dist(e, mineHq) < 12) && dist(v, mineHq) < 15;
    if (last) { if (armed) { if (dist(goal, v) < 11) return hopOut(w, u, v, 12); goTo(w, v, goal.x, goal.z, 9, dt); return; } if (v.ammo > 0) { if (dist(goal, v) > G.range * .7) goTo(w, v, goal.x, goal.z, G.range * .6, dt); else aim(goal, dist(goal, v)); return; } }
    if (armed && ((m.danger && dist(v, home) < 14) || raided)) return hopOut(w, u, v, 9);
    if (w.game === 'gold') { const g = goldNow(w); if (g && g.loose && dist(g, v) < 6 && !people.some(e => dist(e, g) < 5)) { hopOut(w, u, v, 8); u.role = 'gold'; return; } }
    // cornered
    const hurting = w.t - v.hurtAt < 2.5, bad = v.hp < v.max * .4 && hurting && d < 10, swarmed = close && dist(close, v) < 3.6;
    if (bad || swarmed) {
      if (bad && armed && v.hp < v.max * .28) return hopOut(w, u, v, 6);
      const e = close || foe; if (v.ammo > 0 && e) aim(e, Math.max(3, dist(e, v))); if (e) { const q = dist(e, v) || 1; walk(w, v, (v.x - e.x) / q, (v.z - e.z) / q, dt); } return;
    }
    if (v.ammo <= 0) { const b = nearest(w.pickups.filter(p => p.ammo), v, 14) || nearest(w.blocks.filter(spare), v); if (b && goTo(w, v, b.x, b.z, KINDS[v.kind].r + .6, dt)) melee(w, v, Math.atan2(b.x - v.x, b.z - v.z)); return; }
    // nobody left on foot to build with what was fetched? then that's the next job
    if (!onFoot && dist(v, home) < 9 && w.blocks.filter(b => spare(b) && dist(b, home) < 9).length >= 4 && count(home) < FULL) return hopOut(w, u, v, 16);
    let t = v.task; if (!t || w.t > t.until || v.shots !== t.n) { t = errand(w, v, team, m); if (t) { t.until = w.t + 5; t.n = v.shots; if (t.what === 'haul') t.spot = berth(w, v, home, t, G.range * .97 + 1); } v.task = t; }
    if (!t) { u.rut = null; const o = out(team); goTo(w, v, o.x * 11 + (o.z ? 4 : 0), o.z * 11 + (o.x ? 4 : 0), 1.5, dt); return; }      // nothing to pull: wait between the middle and home
    const q = dist(t, v);
    if (t.what === 'haul') {
      const p = t.spot; if (p ? dist(p, v) > 1.3 : q > G.range * .8) { if (p) goTo(w, v, p.x, p.z, 1.2, dt); else goTo(w, v, t.x, t.z, G.range * .7, dt); return; }
      aim(t, q); return;
    }
    const e = { x: t.x, z: t.z, id: 'pad' + t.team, y: 0, kind: 'mate' };
    if (q > G.range * .85 || blocked(w, v, e, true)) { const p = q < 20 ? vantage(w, v, e, G.range * .7, G) : e; goTo(w, v, p.x, p.z, p === e ? G.range * .7 : .7, dt); return; }
    if (aim(t, q)) say(w, 'raid', { team: t.team, from: team, by: u.name, unit: u.id, x: t.x, z: t.z });
  }
  function think1(w, u, dt) {
    if ((w.fx.length || u.big || u.held || u.ready?.length) && chaosMind(w, u, dt)) return;
    if (w.ring && !w.over && !(u.stun > 0)) { const b = body2(w, u), r = Math.hypot(b.x, b.z), E = easy(w, u.team); if (spinning(w)) { u.rut = u.stay = null; }
      if (r > mapOf(w).ring - .6 && (spinning(w) || w.ring.at - w.t < (E ? .2 : 1.3) + (u.id % 4) * .2)) { walk(w, b, -b.x / r, -b.z / r, dt); if (person(b) && spinning(w) && b.y < .1 && u.id % 2) u.jumpAt = w.t; return; } }      // off the ring before it goes
    if (w.over) { if (w.over.team === u.team && u.y < .1 && rnd(w) < .05) u.jumpAt = w.t; return; }
    if (u.stun > 0) { u.job = null; return; }
    const team = u.team, m = w.minds[team], list = foes(w, team), T = tier(u);
    if (!m) { const t = nearest(list, u); if (t && u.gun) { goTo(w, u, t.x, t.z, 6, dt); fireAt(w, u, u, t, dt); } return; }    // practice yard: just shoot things
    const pad = padOf(w, team), other = rival(w, team), theirs = other === team ? NOBODY : padOf(w, other), o = out(team);
    if (!u.stay || Math.hypot(u.x - u.stay.x, u.z - u.stay.z) > 1 || u.shots !== u.stay.n || u.hide > w.t) u.stay = { x: u.x, z: u.z, n: u.shots, t: w.t };
    if (!u.riding && !u.carry && w.t - u.stay.t > 2) { if (w.t - u.stay.t > 4) u.stay = null; u.skip = u.job || u.skip; u.job = null; u.spot = null; u.squeeze = w.t + .3; return patrol(w, u, o.x * 7, o.z * 7, 9, dt); }   // stood still too long, whatever the reason: shake it off
    // who matters most: close ones, weak ones, ones with their hands full, above all with a red crate
    const rating = e => dist(e, u) - (e.carry === 'gold' ? 16 : e.carry === 'boom' ? 7 : e.carry ? 3 : 0) - (e.hp < 7 ? 3 : 0) - (e.id === u.eye ? 1.5 : 0) + (blocked(w, u.riding ? unit(w, u.riding) || u : u, e) ? 11 : 0);
    let foe = null, worst = 1e9; const calm = m.regroup > w.t; for (const e of list) { const dd = dist(e, u); if (dd > 8 && ((calm && dist(e, theirs) < 14) || (e.born && w.t - e.born < 9)) && e.carry !== 'gold') continue; const s = rating(e); if (s < worst) { worst = s; foe = e; } }
    // Commit: once they have picked somebody they stay on them for a moment, unless that one is gone, out of sight for a while, or somebody far more important turns up.
    { const held = u.mark && list.find(e => e.id === u.mark); if (held && foe && held !== foe) { const seen = !blocked(w, u.riding ? unit(w, u.riding) || u : u, held); if (seen) u.seenAt = w.t; const urgent = foe.carry === 'gold' || dist(foe, u) < 3.2 && dist(held, u) > 6; if (!urgent && dist(held, u) < 20 && (w.t - (u.markAt || 0) < 1.4 && w.t - (u.seenAt || 0) < .7 || seen && rating(held) < worst + 3)) foe = held; } }
    if ((foe ? foe.id : null) !== (u.mark ?? null)) { u.mark = foe ? foe.id : null; u.markAt = u.seenAt = w.t; }
    const d = foe ? dist(foe, u) : 99;

    // in a machine: drive at them, but keep the gun's distance
    if (u.riding) {
      const v = unit(w, u.riding); if (!v) { u.riding = null; return; } if (v.stun > 0) return;
      if (!u.rut || Math.hypot(v.x - u.rut.x, v.z - u.rut.z) > 1.5 || v.shots !== u.rut.n) u.rut = { x: v.x, z: v.z, n: v.shots, t: w.t };
      else if (w.t - u.rut.t > 5) { u.rut = null; v.driver = null; v.keep = w.t + 9; u.riding = null; u.y = v.y; u.vy = 7; u.x = v.x + (v.x > 0 ? -2.4 : 2.4) + o.x * 1.5; u.z = v.z + o.z * 1.5; return; }     // wedged and useless: climb out and get on with it
      if (v.kind === 'magnet') return truck(w, u, v, list, foe, m, dt);
      if (u.role === 'gold' || u.role === 'thief') { const g = goldNow(w), q = u.role === 'gold' ? g && g.loose : rackOf(w, other); if (q) { if (goTo(w, v, q.x, q.z, 4, dt) && !(list.some(e => person(e) && dist(e, v) < 7) && w.t - (v.hopAt ||= w.t) < 4)) { v.hopAt = 0; v.driver = null; v.keep = w.t + 6; u.riding = null; u.x = v.x + (q.x - v.x) * .6; u.z = v.z + (q.z - v.z) * .6; u.y = v.y; } else if (foe) fireAt(w, v, u, foe, dt); return; } }   // hop out for the gold
      if (!foe && (calm || !list.length)) { if (goTo(w, v, o.z ? u.side * 3 : o.x * 5, o.z ? o.z * 5 : u.side * 3, 2, dt)) u.rut = null; return; }                 // fall back to the middle and wait
      if (w.game === 'hq' && u.role !== 'home') { const e = hqOf(w, other), far = dist(e, v), arm = GUNS[v.gun]; if (!foe || dist(foe, v) > 8 || far < arm.range * .8 && dist(foe, v) > 5) { if (v.ammo > 0) { if (far > arm.range * .72 || !clearShot(w, v, e, arm)) { const p = far < 15 ? vantage(w, v, e, arm.range * .62, arm) : e; goTo(w, v, p.x, p.z, p === e ? arm.range * .6 : .6, dt); } fireAt(w, v, u, e, dt); return; } } }
      const t = foe || theirs, q = dist(t, v), want = v.kind === 'mech' ? 6 : 7.5;
      if (v.ammo <= 0) { const b = nearest(w.pickups.filter(p => p.ammo), v, 12) || nearest(w.blocks.filter(spare), v); if (b && goTo(w, v, b.x, b.z, KINDS[v.kind].r + .6, dt)) melee(w, v, Math.atan2(b.x - v.x, b.z - v.z)); }
      else if (foe && !clearShot(w, v, foe, GUNS[v.gun]) && q < 16) { const p = vantage(w, v, foe, want, GUNS[v.gun]); goTo(w, v, p.x, p.z, .6, dt); }
      else if (q > want) goTo(w, v, t.x, t.z, want - 1, dt); else if (q < 3.5) walk(w, v, (v.x - t.x) / q, (v.z - t.z) / q, dt);
      else { if (w.t > (u.turnAt || 0)) { u.turnAt = w.t + 1.2 + rnd(w) * 1.5; u.side = -u.side; } walk(w, v, (t.z - v.z) / q * u.side * .6, -(t.x - v.x) / q * u.side * .6, dt); }
      if (foe) { fireAt(w, v, u, foe, dt); if (q < KINDS[v.kind].r + 1.6) melee(w, v, Math.atan2(foe.x - v.x, foe.z - v.z)); }
      return;
    }
    const armedNow = u.gun && u.ammo > 0, shootNow = () => { if (foe && armedNow && !u.carry && d < GUNS[u.gun].range) fireAt(w, u, u, foe, dt); };

    // get away from anything about to go off
    if (!u.carry) { const c = nearest([...ticking(w).filter(c => c.b.fuse < (easy(w, team)?.dodge ?? 1.9)), ...w.bombs.filter(b => b.team !== team && b.y < 1.5)], u, 5); if (c && dist(c, u) > .05) { const q = dist(c, u); walk(w, u, (u.x - c.x) / q, (u.z - c.z) / q, dt); if (rnd(w) < .06) u.jumpAt = w.t; shootNow(); return; } }

    if (u.carry === 'gold') {                                  // home, by the quickest way; under pressure, throw it: into the rack, or to a friend
      const q = rackOf(w, team), h = dist(u, q);
      if (foe && d < 4 && h > 4.5 && h < GOLD.throws + 1.6 && !blocked(w, u, q)) return toss(w, u, Math.atan2(q.x - u.x, q.z - u.z));
      if (foe && d < 2.6 && h > 11 && rnd(w) < .08) { const f = w.units.filter(v => v !== u && v.team === team && person(v) && !v.riding && !v.carry && dist(v, u) > 4 && dist(v, u) < GOLD.throws + 2 && dist(v, q) < h - 2 && !blocked(w, u, v))[0]; if (f) return toss(w, u, Math.atan2(f.x - u.x, f.z - u.z)); }
      // faster still: a running jump, throw it ahead and chase it. Not if somebody would be standing there to say thank you.
      if (u.leap || (h > GOLD.throws + 3 && w.t > (u.relayAt || 0) && (d < 11 || m.trick > .5))) {
        const a = Math.atan2(q.x - u.x, q.z - u.z), at = { x: u.x + Math.sin(a) * (GOLD.throws + 1), z: u.z + Math.cos(a) * (GOLD.throws + 1) }, open = !blocked(w, u, at) && !w.units.some(e => e.team !== team && dist(e, at) < dist(u, at) - 2.5);
        if (u.leap || open) { if (hurl(w, u, a)) { u.relayAt = w.t + 1.5; u.role = 'gold'; } else walk(w, u, Math.sin(a), Math.cos(a), dt); return; } u.relayAt = w.t + .6;
      }
      goTo(w, u, q.x, q.z, .5, dt); if (d < 9 && u.y < .1 && rnd(w) < 1.2 * dt) u.jumpAt = w.t; return;
    }
    if (u.role === 'sabotage' && meddle(w, u, foe, d, m, dt, shootNow)) return;
    const plan = pad.plan, l = plan && byId(plan.id), job = plan && guide(pad, l);
    if (u.carry) {
      const lit = u.load && u.load.fuse !== undefined, home = dist(u, pad), finishes = l && l.n - count(pad) <= 1;
      if (lit && (u.load.fuse < .8 || !finishes || home > u.load.fuse * 5)) { const t = nearest([...list, ...(count(theirs) ? [theirs] : [])], u, 15); return toss(w, u, t ? Math.atan2(t.x - u.x, t.z - u.z) : Math.atan2(u.x - pad.x, u.z - pad.z)); }   // ticking: a present for them
      if (u.carry === 'boom' && !lit && plan && !plan.hot && home > 6 && foe && d < 9 && m.trick > .5 && u.load) { damage(w, 'boom', u.load, 9, u.x, u.y + 2.4, u.z, { by: u.id, team }); return; }   // no use for it? light it and throw it
      if (foe && T >= 1 && d < 5 && home > 9 && u.carry === 'plain' && rnd(w) < .04) { letGo(w, u, u.x, u.y + 1.7, u.z, 0, 3, 0); return; }   // drop it and fight
      const at = Math.atan2(u.x - pad.x, u.z - pad.z);
      if (goTo(w, u, pad.x, pad.z, 3, dt)) {
        const saving = plan && plan.hot && !isHot(pad) && u.carry !== 'boom' && l.n - count(pad) < 2;                          // keep the last place for the red one
        if (job && job.next >= 0 && !saving && w.t - pad.touch > 2) put(w, u, pad, job.next);
        else { letGo(w, u, pad.x + Math.sin(at) * 3.4, 1.6, pad.z + Math.cos(at) * 3.4, 0, 0, 0); u.skip = w.blocks[w.blocks.length - 1].id; }
      }
      return;
    }
    // a slap: at close quarters, on anyone with their hands full, or with nothing better to hit them with
    if (foe && foe.kind === 'mech' && d < 3.4 && (!armedNow || foe.slaps)) { u.yaw = Math.atan2(foe.x - u.x, foe.z - u.z); melee(w, u, u.yaw); if (d > 2.6) goTo(w, u, foe.x, foe.z, 2.4, dt); return; }
    if (foe && person(foe) && d < 2.5 && Math.abs(foe.y - u.y) < 1.4 && (foe.carry || !armedNow || foe.slaps || u.cool > .3 || GUNS[u.gun].blast)) { u.yaw = Math.atan2(foe.x - u.x, foe.z - u.z); melee(w, u, u.yaw); if (d > 1.5) goTo(w, u, foe.x, foe.z, 1.3, dt); return; }

    // hurt, and a medipack about? read the situation before doing anything about it
    if (u.role !== 'gold' && medic(w, u, foe, list, dt, shootNow)) return;
    // hurt: break off, get behind something, let it heal
    if (u.hp < 7 && w.t - u.hurtAt < 3) u.hide = w.t + 3.5;
    if (u.hide > w.t && u.role !== 'gold' && u.hp < 12 && foe && d < 16) { const p = cover(w, u, foe); if (p) { goTo(w, u, p.x, p.z, .5, dt); shootNow(); return; } }

    if (u.role === 'gold') { const g = goldNow(w); if (g && g.loose) { if (goTo(w, u, g.x, g.z, 1.6, dt) && g.loose.y < 1.6) { hold(w, u, g.loose); say(w, 'grab', { x: u.x, z: u.z }); } shootNow(); return; } }
    if (u.role === 'thief' && (T >= 1 || !u.gun)) { const q = rackOf(w, m.loot || other); if (w.score[q.team] > 0) { if (goTo(w, u, q.x, q.z, 1.8, dt)) steal(w, u, q.team); shootNow(); return; } }
    // things worth picking up
    const mineNow = w.pickups.find(p => p.owner === u.id && !p.dropped), loot = better(w, u, foe, list), box = u.gun && GUNS[u.gun].block > 0 && u.ammo < GUNS[u.gun].start * .4 && nearest(w.pickups.filter(p => p.ammo), u, 11);
    // an empty machine: ours, or theirs if we can beat them to it. One of ours that a friend is keeping is left alone, unless an enemy is about to help himself
    const v = nearest(w.units.filter(v => {
      if (person(v) || v.driver !== null) return false;
      const q = dist(v, u), rival = Math.min(99, ...list.filter(e => person(e) && !e.carry).map(e => dist(e, v))), mineToo = !v.claim || v.claim === u.id || !w.units.some(k => k.id === v.claim && k.team === team && !k.riding);
      if (!mineToo) return false;
      if (v.kind === 'magnet' && !haulable(w, u, v, m, team, rival)) return false;
      return v.team === team ? !(v.keep > w.t) || rival < 9 : q < 17 && q < rival + 1 && v.hp > v.max * .2 && !(u.hp < u.max * .35 && q > 6);
    }), u, 30);
    if (v && u.gun !== 'nuke') { v.claim = u.id; if (goTo(w, u, v.x, v.z, KINDS[v.kind].r + 1.2, dt)) { board(w, u, v); say(w, 'enter', { x: u.x, z: u.z }); } shootNow(); return; }
    const prize = mineNow || loot || box; if (prize) { if (goTo(w, u, prize.x, prize.z, prize === loot ? 1 : .4, dt) && prize === loot && w.pickups.includes(loot) && swappable(w, u, loot)) arm(w, u, loot); shootNow(); return; }

    // on the building crew
    const finisher = job && job.next < 0 && job.wrong < 0 && !w.units.some(q => q !== u && q.team === team && q.ai && !q.riding && !q.carry && dist(q, pad) < dist(u, pad));   // the stack is ready: whoever is nearest goes and builds it
    if ((u.role === 'build' && plan) || u.role === 'help' || finisher) {
      const helping = u.role === 'help' || !job;
      if (!helping && job.wrong >= 0 && w.t - pad.touch > 7) { if (goTo(w, u, pad.x, pad.z, 3.2, dt)) { lift(w, u, pad, job.wrong); say(w, 'take', { x: u.x, z: u.z }); } shootNow(); return; }
      if (!helping && job.next < 0) { if (goTo(w, u, pad.x, pad.z, 3.2, dt)) { const to = plan.ordered ? null : plan.for && w.units.some(q => q.id === plan.for) ? plan.for : u.id; if (plan.ordered) u.ai = false; build(w, u, plan.id, to); if (plan.ordered) { u.ai = true; const p = w.pickups[w.pickups.length - 1]; if (p && p.age === 0 && !p.dropped) p.owner = w.players[plan.by] || null; } } shootNow(); return; }
      const carrying = w.units.filter(q => q !== u && q.team === team && q.carry).length, room = helping ? 1 : l.n - count(pad) - carrying;
      const wantHot = !helping && plan.hot && !isHot(pad) && !w.units.some(q => q !== u && q.team === team && q.carry === 'boom');
      if (room > 0 || wantHot) {
        let b = w.blocks.find(b => b.id === u.job && spare(b));
        if (!b) {
          const taken = w.units.filter(q => q !== u && q.team === team && q.ai).map(q => q.job), red = wantHot && w.blocks.some(b => b.type === 'boom' && spare(b));
          b = nearest(w.blocks.filter(b => spare(b) && (b.type === 'boom') === red && b.id !== u.skip && !taken.includes(b.id) && !w.pads.some(p => p.team !== team && !w.out[p.team] && dist(b, p) <= 4) && !(m.stance === 'rebuild' && (b.x * o.x + b.z * o.z < -3 || list.some(e => dist(e, b) < 10))) && (!helping || dist(b, pad) > 5)), { x: u.x + (pad.x - u.x) * .25, z: u.z + (pad.z - u.z) * .25 });
          if (!b && m.stance === 'rebuild') { patrol(w, u, pad.x - o.x * 3, pad.z - o.z * 3, 6, dt); shootNow(); return; }      // nothing safe to fetch yet: stay close to home
          if (!b && !red && count(theirs) && m.trick > .35 && dist(u, theirs) < 14) { if (goTo(w, u, theirs.x, theirs.z, 3, dt)) { const i = cellFor(theirs, u, true); if (i >= 0) lift(w, u, theirs, i); } shootNow(); return; }   // none left? help yourself to theirs
          u.job = b ? b.id : null; u.best = 1e9; u.stuck = 0;
        }
        if (b) {
          if (goTo(w, u, b.x, b.z, 1.6, dt)) { hold(w, u, b); u.job = null; say(w, 'grab', { x: u.x, z: u.z }); }
          else { const q = dist(b, u); if (q < u.best - .1) { u.best = q; u.stuck = 0; } else if ((u.stuck += dt) > 2.5) { u.skip = b.id; u.job = null; } shootNow(); }
          return;
        }
      }
    }
    u.job = null;
    // out of ammo and nothing on the ground: crack a crate open
    if (u.gun && u.ammo <= 0 && u.gun !== 'nuke') { const b = nearest(w.blocks.filter(b => spare(b) && b.type === 'plain'), u); if (b) { if (goTo(w, u, b.x, b.z, 1.5, dt)) { u.yaw = Math.atan2(b.x - u.x, b.z - u.z); melee(w, u, u.yaw); } return; } }

    // at their headquarters: find a clear line and pour it on, but deal with anyone who gets close
    if (u.role === 'siege' && armedNow) {
      const e = hqOf(w, other), arm = GUNS[u.gun], far = dist(e, u), reach = arm.pellets && !arm.blast ? 5 : Math.min(9.5, arm.range * .72) + (u.gun === 'nuke' ? 4 : 0);
      if (e && (!foe || d > 10 || (goalNear(w, e) && d > 4.5))) {
        if (far > reach + 1 || !clearShot(w, u, e, arm)) { const p = far < 15 ? vantage(w, u, e, reach, arm) : e; goTo(w, u, p.x, p.z, p === e ? 12 : .6, dt); if (foe && d < arm.range * .8) shootNow(); }
        else { if (w.t > (u.turnAt || 0)) { u.turnAt = w.t + 1 + rnd(w) * 1.4; u.side = -u.side; } walk(w, u, (e.z - u.z) / far * u.side * .7, -(e.x - u.x) / far * u.side * .7, dt); fireAt(w, u, u, e, dt); }
        return;
      }
    }
    if (u.role === 'home' && (!foe || dist(foe, hqOf(w, team)) > 15)) { const q = hqOf(w, team); patrol(w, u, q.x * .82, q.z * .82, 5, dt); shootNow(); return; }
    // round the golden crate
    if (u.role === 'escort' || u.role === 'hunt') { const g = goldNow(w); if (g && (u.role === 'escort' ? dist(u, g) > (foe && d < 8 ? 9 : 4.5) : !foe || foe.id !== g.by?.id)) { goTo(w, u, g.x, g.z, 3, dt); shootNow(); return; } }
    // fight
    const G = GUNS[u.gun], want = !armedNow ? 1.4 : u.gun === 'nuke' ? 12 : G.lob ? 8 : G.pellets && !G.blast ? 3.8 : Math.min(8.5, G.range * .62), nerve = m.stance === 'push' ? 0 : 1;
    if (m.stance === 'raid' && !calm && armedNow && count(theirs) && (!foe || d > 6)) {                    // shoot their half-built whatever to pieces
      if (goTo(w, u, theirs.x, theirs.z, Math.min(9, want + 1), dt) || dist(u, theirs) < G.range * .8) fireAt(w, u, u, { id: -1, x: theirs.x, z: theirs.z }, dt);
      return;
    }
    if (u.role === 'guard' && (!foe || dist(foe, pad) > 13)) { patrol(w, u, pad.x - o.x * 7, pad.z - o.z * 7, 7.5, dt); shootNow(); return; }
    if (!foe) { patrol(w, u, o.x * 4, o.z * 4, 6.5, dt); return; }
    if (w.t > (u.turnAt || 0)) { u.turnAt = w.t + .7 + rnd(w) * 1.3; u.side = rnd(w) < .5 ? 1 : -1; }
    const see = clearShot(w, u, foe, G), hold0 = (nerve || m.stance === 'rebuild') && T < 2 && u.role !== 'guard' && d > want && (o.z ? Math.abs(foe.z - pad.z) : Math.abs(foe.x - pad.x)) > 24;   // weakly armed and they are far: don't run at their base
    if (hold0) { const p = cover(w, { x: o.x * 8, z: o.z * 8 }, foe); if (p) goTo(w, u, p.x, p.z, .8, dt); }
    else if (foe.kind === 'mech' && see && d < want + 5 && !behind(foe, Math.atan2(foe.x - u.x, foe.z - u.z))) goTo(w, u, foe.x - Math.sin(foe.aim) * Math.max(4, want * .8), foe.z - Math.cos(foe.aim) * Math.max(4, want * .8), .6, dt);   // round the back, where it's soft
    else if (!see && armedNow && d < 16) { const p = vantage(w, u, foe, want, G); goTo(w, u, p.x, p.z, .5, dt); }
    else if (d > want + 1 || !see) goTo(w, u, foe.x, foe.z, see ? want * .8 : 1.2, dt);
    else { const ux = (foe.x - u.x) / d, uz = (foe.z - u.z) / d, back = d < want - 2 ? -.8 : .1; walk(w, u, uz * u.side + ux * back, -ux * u.side + uz * back, dt); }
    if (d < 11 && u.y < .1 && rnd(w) < (.35 + m.nerve * .5) * dt * (easy(w, team)?.hop ?? 1)) u.jumpAt = w.t;               // hop to spoil their aim
    if (see) u.looking = Math.atan2(foe.x - u.x, foe.z - u.z); shootNow();
  }

  // What a thumb on Fire means in the magnet truck: whatever is worth pulling in front of it. A stack of theirs first, then the thickest bunch of crates.
  function towAt(w, v) {
    const G = GUNS[v.gun], ahead = (x, z) => { const d = Math.hypot(x - v.x, z - v.z), a = Math.atan2(x - v.x, z - v.z) - v.yaw; return d > 3.4 && d < G.range + 1 && Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < .75 && !blocked(w, v, { x, z }, true) ? d : 0; };
    const p = w.pads.filter(p => p.team !== v.team && count(p) && ahead(p.x, p.z)).sort((a, b) => dist(a, v) - dist(b, v))[0]; if (p) return { x: p.x, z: p.z };
    const c = bunch(w, G.hook, b => ahead(b.x, b.z)); return c && { x: c.x, z: c.z };
  }
  // The thickest bunch of loose crates that a magnet this size could take in one go.
  function bunch(w, R, ok, score = () => 0) {
    let best = null; const list = w.blocks.filter(b => spare(b) && !b.held && !b.off && ok(b));
    for (const c of list) { const near = w.blocks.filter(b => b.y < 2 && Math.hypot(b.x - c.x, b.z - c.z) < R); if (near.some(b => b.fuse !== undefined)) continue; const n = near.filter(b => list.includes(b)).length, s = n + score(c); if (!best || s > best.s) best = { x: c.x, z: c.z, n, s }; }
    return best;
  }
  function step(w, inputs, dt) {
    w.t += dt; w.events = [];
    for (const pid in w.players) {
      const u = me(w, pid), i = inputs[pid]; if (!i || !u) continue;
      if (i.order) order(w, pid, i.order);
      u.ai = !!i.auto || !!w.over; if (isDead(w, u) || u.ai) continue;   // auto: let the crew brain play this one
      u.pt = !i.assist && (i.ax || i.az) ? [u.x + i.ax, u.z + i.az] : null;
      if (i.streak) { const b = body(w, pid), d = Math.hypot(i.ax, i.az), k = Math.min(1, 18 / (d || 1)); callIn(w, u, d > .5 && !i.assist ? { x: b.x + i.ax * k, z: b.z + i.az * k } : { x: b.x + Math.sin(b.aim) * 8, z: b.z + Math.cos(b.aim) * 8 }); }
      if (u.held || (u.riding && unit(w, u.riding)?.held)) continue;
      if (i.use && !u.big) use(w, u);
      if (i.build) build(w, u);
      const b = body(w, pid);
      if (b.stun > 0) continue;                                // slapped: no control until the slide settles
      walk(w, b, i.mx, i.mz, dt);
      const tow = i.assist && GUNS[b.gun]?.tow && b.ammo > 0 ? towAt(w, b) : null, lk = tow ? (b.lock = null, tow) : i.assist ? assist(w, b) : (b.lock = null);
      b.sight = i.look || null; if (i.look) b.lock = null;
      if (i.assist) b.aim = turnTo(b.aim, lk ? Math.atan2(lk.x - b.x, lk.z - b.z) : b.yaw, 18 * dt); else if (i.ax || i.az) b.aim = Math.atan2(i.ax, i.az); else b.aim = b.yaw;
      b.reach = lk ? Math.hypot(lk.x - b.x, lk.z - b.z) : Math.hypot(i.ax, i.az);   // only a lobbed weapon cares how far
      if (i.jump && !KINDS[b.kind].wheels) b.jumpAt = w.t;
      const pull = i.fire && !b.wasFire; b.wasFire = i.fire;   // a fresh press: throws what you carry
      if (b.carry && pull) toss(w, b, b.aim);
      else if (i.hit || (i.fire && (!b.gun || b.big) && !b.carry)) melee(w, b, i.assist ? b.yaw : b.aim);   // no weapon yet? fire throws a punch
      else if (i.fire && b.gun && !b.carry) shoot(w, b, Math.sin(b.aim), Math.cos(b.aim));
    }
    if (mapOf(w).teams) for (const t of w.teams) if (!w.out[t] && w.t >= w.minds[t].next) think(w, t);
    comeBack(w, dt); if (w.ring) turnRing(w, dt);
    for (const u of [...w.units]) {
      if (!w.units.includes(u)) continue;
      u.cool = Math.max(0, u.cool - dt); u.hitCool = Math.max(0, u.hitCool - dt); u.stun = Math.max(0, u.stun - dt);
      if (dt > 0) { u.mvx = (u.x - (u.lx ?? u.x)) / dt; u.mvz = (u.z - (u.lz ?? u.z)) / dt; u.lx = u.x; u.lz = u.z; }
      if (person(u) && w.t - u.hurtAt > 6) u.hp = Math.min(u.max, u.hp + 2.5 * dt);
      if (u.ai && person(u)) brain(w, u, dt);
      if (!w.units.includes(u)) continue;
      if (u.riding) continue;
      if (u.held) continue;                                    // up in a beam: the ship decides where you are
      const r = size(u);
      if (u.kx || u.kz) { u.x += u.kx * dt; u.z += u.kz * dt; const k = Math.max(0, 1 - MELEE.grip * (floaty(w, u) ? .3 : 1) * dt); u.kx *= k; u.kz *= k; if (Math.hypot(u.kx, u.kz) < .4) u.kx = u.kz = 0; }
      for (const k of mapOf(w).rocks) if (u.y < topOf(w, k, u.x, u.z) - .3) pushOut(u, r, k[0], k[1], k[2]);
      if (w.ring) drag(w, u, dt, KINDS[u.kind].ride ? .8 : 1);
      const slim = u.squeeze > w.t;
      if (!slim) for (const p of w.pads) if (u.y < padTop(p) - .3) pushOut(u, r, p.x, p.z, 1.45);
      for (const v of w.units) if (!slim && !(v.squeeze > w.t) && v !== u && !v.riding && !v.held && Math.abs(v.y - u.y) < 1.5 && r <= size(v)) pushOut(u, r, v.x, v.z, size(v));
      for (const t of w.targets) if (t.hp > 0 && u.y < (t.hq ? 9 : 2) && pushOut(u, r, t.x, t.z, t.hq ? t.r : t.big ? 1 : .6) && KINDS[u.kind].ride && u.driver !== null && !(t.hq && spinning(w))) hurt(w, t, (t.hq ? 6 : 30) * dt, { by: u.id, team: u.team, ram: true });
      for (const b of w.blocks) if (b.y < 1.2 && u.y < b.y + .3 && Math.hypot(b.x - u.x, b.z - u.z) < r + .6) pushOut(b, .6, u.x, u.z, r);
      confine(w, u); fall(w, u, dt);
    }
    for (const u of w.units) if (u.riding) { const v = unit(w, u.riding); u.x = v.x; u.z = v.z; u.y = v.y; }

    for (const b of w.blocks) {
      if (b.held) continue;
      b.vy -= 26 * (w.moon > w.t ? MOON : 1) * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (b.y < .6) { if (b.vy < -7) say(w, 'thud', { x: b.x, z: b.z }); b.y = .6; b.vy = b.vy < -4 ? -b.vy * .3 : 0; const gold = b.type === 'gold', f = Math.max(0, 1 - (gold ? 11 : 7) * dt), roll = gold ? 5 : 11; b.vx *= f; b.vz *= f;
        if (mapOf(w).teams) { b.vx -= (ground(w, b.x + .3, b.z) - ground(w, b.x - .3, b.z)) / .6 * roll * dt; b.vz -= (ground(w, b.x, b.z + .3) - ground(w, b.x, b.z - .3)) / .6 * roll * dt; } }   // rolls down into the bowl
      for (const k of mapOf(w).rocks) if (b.y - .6 < topOf(w, k, b.x, b.z) - .15) pushOut(b, .6, k[0], k[1], k[2]);   // thrown high enough, it sails over
      for (const t of w.targets) if (t.hq && t.hp > 0) pushOut(b, .6, t.x, t.z, t.r);
      if (b.off > 0) b.off -= dt; else if (b.y < 1.5) for (const p of w.pads) pushOut(b, .6, p.x, p.z, PAD_R - .3);
      for (const c of w.blocks) if (c.id < b.id && Math.abs(c.y - b.y) < 1.1) pushOut(b, .6, c.x, c.z, .62);
      confine(w, b);
    }
    tick(w, dt); goldRules(w, dt);
    for (const u of w.units) if (u.spent && u.cool <= 0) { u.spent = false; if (!u.ammo) u.gun = null; }
    if ((w.hotIn -= dt) <= 0) { w.hotIn = HOT.every; if (w.blocks.filter(b => b.type === 'boom').length < HOT.most) rain(w, w.t < 1 ? .6 : 16, 'boom'); }
    w.drop -= dt;
    if (w.drop <= 0) { const d = mapOf(w).drop; w.drop = d.every; if (w.blocks.length < d.most + (d.r < 9 && Math.max(...w.teams.map(t => need(w, t))) >= 2 ? 5 : 0)) rain(w, 16); }

    for (const p of w.pickups) {
      p.age += dt; if (p.age < .55) continue;
      if (p.med) {                                             // waits for someone who is hurt; full health walks straight past
        const u = w.units.find(u => person(u) && !u.riding && u.hp < u.max - .01 && u.y < 1.5 && Math.hypot(u.x - p.x, u.z - p.z) < 1.4);
        if (u) { const n = Math.min(u.max * MEDS.heal, u.max - u.hp); u.hp += n; p.gone = true; say(w, 'heal', { unit: u.id, n: Math.round(n / u.max * 100), x: u.x, y: u.y, z: u.z }); }
        continue;
      }
      if (p.ammo) {                                            // stays on the ground until someone who needs it walks by
        const u = w.units.find(u => u.gun && GUNS[u.gun].block > 0 && !u.riding && (KINDS[u.kind].ride ? u.driver !== null : true) && u.ammo < (u.ai ? GUNS[u.gun].start * .6 : GUNS[u.gun].max) && u.y < 1.5 && Math.hypot(u.x - p.x, u.z - p.z) < KINDS[u.kind].r + .9);
        if (u) { const n = Math.min(GUNS[u.gun].block, GUNS[u.gun].max - u.ammo); u.ammo += n; p.gone = true; say(w, 'ammo', { unit: u.id, n, x: u.x, z: u.z }); }
        continue;
      }
      if (p.dropped) {
        const u = w.units.find(u => !KINDS[u.kind].ride && canTake(u, p) && !u.riding && u.stun <= 0 && u.y < 1.5 && Math.hypot(u.x - p.x, u.z - p.z) < 1.4);
        if (u && u.gun === p.gun) {                            // same weapon: take its ammo, and it's gone from the floor
          const n = Math.min(p.ammoLeft, GUNS[u.gun].max - u.ammo); u.ammo += n; p.gone = true; say(w, 'ammo', { unit: u.id, n, x: u.x, z: u.z });
        } else if (u) {
          u.gun = p.gun; u.ammo = p.ammoLeft; u.lock = null; u.cool = 0; p.gone = true; say(w, 'pickup', { gun: p.gun, x: u.x, z: u.z });
        }
        continue;
      }
      if (p.age > 9) { p.dropped = true; p.ammoLeft = GUNS[p.gun].start; continue; }   // never collected: first come, first served
      const u = w.units.find(u => person(u) && !u.big && (p.owner ? u.id === p.owner : played(w, u) && u.team === p.team) && !u.riding && Math.hypot(u.x - p.x, u.z - p.z) < 1.5 && (u.ai || p.by === u.id || !u.gun || u.ammo <= 0 || u.gun === p.gun));      // a player with a loaded gun is only handed what they built themselves
      if (u && !u.ai && u.gun && u.ammo > 0 && u.gun !== p.gun) w.pickups.push({ id: id(w), gun: u.gun, ammoLeft: u.ammo, dropped: true, owner: null, x: p.x, z: p.z, x0: u.x, z0: u.z, age: 0 });     // and their old one stays beside it
      if (u && !u.ai && u.gun && u.gun !== p.gun && u.ammo > 0) say(w, 'pickup', { unit: u.id, was: u.gun, gun: p.gun, x: u.x, z: u.z });
      if (u) { u.ammo = Math.min(GUNS[p.gun].max, (u.gun === p.gun ? u.ammo : 0) + GUNS[p.gun].start); u.gun = p.gun; u.lock = null; u.cool = 0; p.gone = true; say(w, 'pickup', { gun: p.gun, x: u.x, z: u.z }); }
    }
    w.pickups = w.pickups.filter(p => !p.gone);

    for (const u of [...w.units]) if (u.burn > w.t) { if (!person(u)) { u.burn = 0; continue; } wound(w, u, 1.7 * dt, u.burnBy); }       // still alight

    for (const t of w.targets) {
      if (t.slide) t.x = t.x0 + Math.sin(w.t * .7 + t.id) * t.slide;
      if (!t.hq && t.hp <= 0 && (t.back -= dt) <= 0) t.hp = t.max;
    }
    for (const s of w.shots) {
      s.x += s.vx * dt; s.z += s.vz * dt; s.life -= dt; if (s.free) { s.h += s.vh * dt; s.y = s.h - ground(w, s.x, s.z); } else s.y = Math.max(.7, s.y + s.vy * dt);        // free: a straight line through the air. Otherwise it skims the ground, which is what the view from above needs
      const earth = s.free && s.y <= .04; if (earth) s.y = .1;
      const t = w.targets.find(t => open(t, s) && (!s.free || s.y < tallAs(t)) && Math.hypot(t.x - s.x, t.z - s.z) < wide(t));
      const rock = earth || mapOf(w).rocks.some(k => Math.hypot(k[0] - s.x, k[1] - s.z) < k[2] && s.y < topOf(w, k, s.x, s.z)) || (mapOf(w).teams && Math.hypot(s.x, s.z) > mapOf(w).size + 1 && (!s.free || s.y < 1.5));
      const v = !t && w.units.find(u => u.id !== s.by && canHit(s, u) && s.y > u.y - .1 && s.y < u.y + tall(u) && Math.hypot(u.x - s.x, u.z - s.z) < size(u) + .25);
      const crate = !t && !v && !s.tow && w.blocks.find(b => Math.abs(b.y - s.y) < .75 && Math.hypot(b.x - s.x, b.z - s.z) < .78);
      let cell = -1, pad = null;
      if (!t && !v && !crate) for (const p of w.pads) if (s.any || p.team !== s.team) { const i = p.cells.findIndex((c, i) => { if (!c) return false; const [x, z] = colAt(p, i % 4); return Math.abs((i > 3 ? 2 : .8) - s.y) < .66 && Math.hypot(x - s.x, z - s.z) < .74; }); if (i >= 0) { cell = i; pad = p; } }
      if (t || v || crate || pad || rock || s.life <= 0) {
        s.gone = true;
        if (s.hook) yank(w, s, v, crate, pad, cell);
        if (s.burn && v && person(v) && v.safe <= w.t) { v.burn = w.t + s.burn; v.burnBy = { by: s.by, team: s.team, gun: s.gun }; }
        if (s.blast) boom(w, s); else { if (t) hurt(w, t, s.dmg, s); let down = !!t && t.hp <= 0; if (v) { struck(w, s, v, Math.atan2(s.vx, s.vz), false); down = wound(w, v, rear(w, v, Math.atan2(s.vx, s.vz), s.dmg, s), s); } if (t || v) mark(w, s, down);
          if (v && v.carry === 'boom') damage(w, 'boom', v.load ||= {}, s.crate, v.x, v.y + 2.4, v.z, s);   // shooting the carrier hurts what they carry
          if (crate) { crate.vx += s.vx * s.crate * .06; crate.vz += s.vz * s.crate * .06; if (damage(w, crate.type, crate, s.crate, crate.x, crate.y, crate.z, s)) smashBlock(w, crate, false); else say(w, 'chip', { unit: crate.id, x: s.x, y: s.y, z: s.z }); }
          if (pad) { const f = pad.info[cell] ||= {}; say(w, 'chip', { x: s.x, y: s.y, z: s.z }); if (damage(w, pad.cells[cell], f, s.crate, s.x, s.y, s.z, s)) knockOff(w, pad, cell, s.vx * .3, 6, s.vz * .3); }
          if (t || rock) say(w, 'hit', { x: s.x, y: s.y, z: s.z }); }
      }
    }
    w.shots = w.shots.filter(s => !s.gone);
    flyBombs(w, dt);
    if (w.fx.length || w.units.some(u => u.big)) chaos(w, dt);
    return w;
  }
  /* ---------- killstreaks ----------
     Two, three and five knock-outs in one life. Banking a golden crate or cracking a quarter off a headquarters counts as one.
     Every one of these can turn on whoever called it, and what they knock out never counts towards the next. */
  const STREAKS = [
    { id: 'mystery', n: 2, name: 'Mystery crate' }, { id: 'banana', n: 2, name: 'Banana crate' }, { id: 'chicken', n: 2, name: 'Angry chicken' },
    { id: 'hand', n: 3, name: 'Giant hand' }, { id: 'rain', n: 3, name: 'Crate rain' }, { id: 'moon', n: 3, name: 'Low gravity' },
    { id: 'giant', n: 5, name: 'Giant mode' }, { id: 'tornado', n: 5, name: 'Tornado' }, { id: 'ufo', n: 5, name: 'UFO' }
  ], LEVELS = [2, 3, 5], PICKS = ['mystery', 'hand', 'tornado'], BIG = { r: 1.45, tall: 6.4, hp: 4, for: 15 }, MOON = .26;
  const checkPicks = l => LEVELS.map((n, i) => STREAKS.find(q => q.n === n && Array.isArray(l) && l.includes(q.id))?.id || PICKS[i]), dealPicks = roll => LEVELS.map(n => { const c = STREAKS.filter(q => q.n === n); return c[Math.floor(roll() * c.length)].id; });
  const picksOf = (w, u) => w.picks && (w.picks[played(w, u)] || w.picks['t' + u.team]);
  function scoreStreak(w, u) {
    const mine = picksOf(w, u); if (!mine || w.over) return; u.streak = (u.streak || 0) + 1; const i = LEVELS.indexOf(u.streak);
    if (i >= 0) { u.ready = [...(u.ready || []), mine[i]].slice(-3); u.readyAt = w.t; say(w, 'earned', { unit: u.id, id: mine[i], n: u.streak, name: u.name, team: u.team }); } if (u.streak >= 5) u.streak = 0;
  }
  function callIn(w, u, at) { if (!u.ready?.length || w.over || isDead(w, u)) return false; const what = u.ready[u.ready.length - 1]; if (what === 'giant' && (u.big || u.held)) return false; u.ready = u.ready.slice(0, -1); unleash(w, what, u, at); return true; }       // newest first
  function clear(w, x, z, R) { const p = { x, z }; for (let n = 0; n < 3; n++) { for (const k of mapOf(w).rocks) pushOut(p, R, k[0], k[1], k[2]); for (const q of w.pads) pushOut(p, R, q.x, q.z, 1.9); for (const t of w.targets) if (t.hq) pushOut(p, R, t.x, t.z, t.r); confine(w, p); } return p; }      // the nearest open ground
  function unleash(w, what, u, at) {
    const q = STREAKS.find(q => q.id === what); if (!q) return; const p = { x: at.x, z: at.z }; confine(w, p); const base = { team: u.team, by: u.id, x: p.x, y: 0, z: p.z, age: 0 }, add = o => { const f = { id: id(w), ...base, ...o }; w.fx.push(f); return f; };
    say(w, 'streak', { id: what, name: u.name, unit: u.id, team: u.team, x: p.x, z: p.z });
    if (what === 'mystery') { const c = clear(w, p.x, p.z, .8); add({ kind: 'mystery', x: c.x, z: c.z, y: 15, vy: 0, t: 40 }); }
    if (what === 'banana') for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283 + rnd(w) * .5, v = 3 + rnd(w) * 5; add({ kind: 'peel', y: 4, vx: Math.sin(a) * v, vz: Math.cos(a) * v, vy: 5 + rnd(w) * 3, t: 38 + rnd(w) * 6, turn: a }); const old = w.fx.filter(f => f.kind === 'peel'); if (old.length > 30) old[0].t = 0; }
    if (what === 'chicken') { const c = clear(w, u.x + Math.sin(u.aim) * 1.6, u.z + Math.cos(u.aim) * 1.6, .5); hatch(w, u.team, u.id, c); }
    if (what === 'hand') { const v = body2(w, u), d = Math.hypot(p.x - v.x, p.z - v.z); add({ kind: 'hand', dir: d > .3 ? Math.atan2(p.x - v.x, p.z - v.z) : v.aim, t: 1.3 + .7, r: 6 }); }
    if (what === 'rain') add({ kind: 'rain', t: 5.5, left: 12, next: .9, r: 7 });
    if (what === 'moon') { w.moon = w.t + 12; for (const v of w.units) if (!v.riding && !v.held) v.vy = Math.max(v.vy, person(v) ? 6 : 4); for (const b of w.blocks) if (b.y < 1) b.vy = 4 + rnd(w) * 3; }
    if (what === 'giant') { if (u.riding) { const v = unit(w, u.riding); if (v) v.driver = null; u.riding = null; const c = clear(w, u.x + 2, u.z, BIG.r); u.x = c.x; u.z = c.z; } if (u.carry) letGo(w, u, u.x, u.y + 2, u.z, Math.sin(u.yaw) * 6, 6, Math.cos(u.yaw) * 6); u.kept = { gun: u.gun, ammo: u.ammo }; u.gun = null; u.lock = null; u.big = w.t + BIG.for; u.max *= BIG.hp; u.hp = u.max; u.burn = 0; }
    if (what === 'tornado') { const c = clear(w, p.x, p.z, 1); add({ kind: 'tornado', x: c.x, z: c.z, t: 14, tx: c.x, tz: c.z, next: 0, r: 5.5 }); }
    if (what === 'ufo') add({ kind: 'ufo', x: p.x * .3, z: p.z * .3, y: 10.5, t: 24, trips: 3, state: 'come', tx: p.x, tz: p.z, clock: 0, r: 3.2 });
  }
  const body2 = (w, u) => u.riding ? unit(w, u.riding) || u : u;
  const hatch = (w, team, by, c) => w.fx.push({ id: id(w), kind: 'chicken', team, by, x: c.x, y: .5, z: c.z, vx: 0, vz: 0, vy: 6, yaw: 0, age: 0, t: 20, hp: 8, peck: 0, side: 1, run: 0 });
  function shrink(w, u) { if (!u.big) return; u.big = 0; u.hp = Math.max(1, u.hp / BIG.hp); u.max /= BIG.hp; if (u.kept && !u.gun) Object.assign(u, u.kept); u.kept = null; }
  // What's in the box? Nobody knows, and half of it is good.
  function unwrap(w, f, u) {
    if (f.t <= 0) return; f.t = 0; const k = rnd(w), near = (n, d) => Array.from({ length: n }, (_, i) => { const a = i / n * 6.283 + rnd(w); return clear(w, f.x + Math.sin(a) * d, f.z + Math.cos(a) * d, .6); });
    const what = k < .36 ? 'gun' : k < .52 ? 'health' : k < .62 ? 'ammo' : k < .86 ? 'boom' : 'chicken'; say(w, 'unwrap', { what, x: f.x, z: f.z, name: u?.name || '', team: u?.team || f.team });
    if (what === 'gun') { const g = ['minigun_x', 'shotgun_x', 'rocket_x', 'grenade_x', 'sniper_x', 'flame_x', 'hook_x'][Math.floor(rnd(w) * 7)], c = near(1, 1.2)[0]; w.pickups.push({ id: id(w), gun: g, ammoLeft: GUNS[g].start, dropped: true, owner: null, x: c.x, z: c.z, x0: f.x, z0: f.z, age: 0 }); }
    if (what === 'health') for (const c of near(3, 1.8)) w.pickups.push({ id: id(w), med: true, x: c.x, z: c.z, x0: f.x, z0: f.z, age: 0 });
    if (what === 'ammo') for (const c of near(4, 1.8)) w.pickups.push({ id: id(w), ammo: true, x: c.x, z: c.z, x0: f.x, z0: f.z, age: 0 });
    if (what === 'boom') for (const c of near(2, .7)) { const b = addBlock(w, c.x, c.z, 1, 'boom'); b.vy = 9; b.hp = 0; light(w, b, c.x, 1, c.z, { by: f.by, team: f.team, k: true, gun: 'k_mystery' }); b.fuse = 1.7; }
    if (what === 'chicken') hatch(w, 0, 0, { x: f.x, z: f.z });      // belongs to nobody, hates everybody
  }
  // Thrown by something that doesn't care about sides. n: damage to the other side.
  function fling(w, f, u, kx, kz, vy, stun, n, gun) {
    if (u.safe > w.t || u.held || u.riding) return; const ride = !person(u), big = u.big ? .4 : 1; u.kx = kx * (ride ? .62 : 1) * big; u.kz = kz * (ride ? .62 : 1) * big; u.vy = Math.max(u.vy, vy * (ride ? .6 : 1) * big); if (!u.big) u.stun = Math.max(u.stun, stun * (ride ? .6 : 1)); u.jumpAt = -1;
    if (u.carry) letGo(w, u, u.x, u.y + 2, u.z, kx * .4, 7, kz * .4); say(w, 'tossed', { unit: u.id, x: u.x, y: u.y + 1, z: u.z }); if (n && u.team !== f.team) wound(w, u, n, { by: f.by, team: f.team, gun, k: true });
  }
  function chaos(w, dt) {
    for (const u of w.units) if (u.big && w.t > u.big) { shrink(w, u); say(w, 'shrunk', { unit: u.id, x: u.x, z: u.z }); }
    for (const f of [...w.fx]) {
      f.age += dt; f.t -= dt; const drop = () => { f.vy -= GRAVITY * (w.moon > w.t ? MOON : 1) * dt; f.y += f.vy * dt; if (f.y <= 0) { f.y = 0; f.vy = 0; return true; } return false; };
      if (f.kind === 'mystery') {
        const was = f.vy; if (f.y > 0 && drop()) say(w, 'thud', { x: f.x, z: f.z, v: was }); if (f.y > .3 || f.t <= 0) continue;
        for (const u of w.units) if (!u.riding && u.y < 1) { if (u.ai && person(u) && Math.hypot(u.x - f.x, u.z - f.z) < 1.6) { unwrap(w, f, u); break; } if (!person(u) && Math.hypot(u.x - f.x, u.z - f.z) < size(u) + .7) { unwrap(w, f, unit(w, u.driver)); break; } pushOut(u, size(u), f.x, f.z, .7); }
        const s = f.t > 0 && w.shots.find(s => !s.gone && Math.abs(s.y - .8) < .9 && Math.hypot(s.x - f.x, s.z - f.z) < .9); if (s) { s.gone = !s.blast; unwrap(w, f, unit(w, s.by)); }
      }
      else if (f.kind === 'peel') {
        if (f.y > 0) { f.x += f.vx * dt; f.z += f.vz * dt; drop(); const c = clear(w, f.x, f.z, .4); f.x = c.x; f.z = c.z; continue; }
        const u = w.units.find(u => !u.riding && !u.held && !u.big && u.y < .4 && u.safe <= w.t && !(u.slipAt > w.t) && (f.age > 1.4 || u.id !== f.by) && Math.hypot(u.x - f.x, u.z - f.z) < size(u) + .25); if (!u) continue;
        const v = Math.hypot(u.mvx || 0, u.mvz || 0), a = v > 1 ? Math.atan2(u.mvx, u.mvz) : u.yaw, ride = !person(u); f.t = 0; u.slipAt = w.t + 1.5; u.kx = Math.sin(a) * (ride ? 19 : 24); u.kz = Math.cos(a) * (ride ? 19 : 24); u.stun = ride ? .9 : 1.1; u.jumpAt = -1; if (!ride) u.vy = 4;
        if (u.carry) letGo(w, u, u.x, u.y + 2, u.z, Math.sin(a) * 9, 7, Math.cos(a) * 9); say(w, 'slip', { unit: u.id, x: u.x, z: u.z, team: u.team }); if (u.team !== f.team) u.foe = { by: f.by, team: f.team, gun: 'k_banana', k: true, t: w.t };
      }
      else if (f.kind === 'chicken') {
        drop(); f.x += f.vx * dt; f.z += f.vz * dt; f.vx *= 1 - Math.min(1, 4 * dt); f.vz *= 1 - Math.min(1, 4 * dt); const s = w.shots.find(s => !s.gone && Math.abs(s.y - .6) < .8 && s.team !== f.team && Math.hypot(s.x - f.x, s.z - f.z) < .75); if (s) { s.gone = !s.blast; f.hp -= Math.min(4, s.dmg); f.vx += s.vx * .2; f.vz += s.vz * .2; }
        if (f.hp <= 0 || f.t <= 0) { f.t = 0; say(w, 'poof', { x: f.x, z: f.z }); continue; }
        const prey = w.units.filter(u => !u.held && (person(u) ? !u.riding : u.driver !== null) && u.safe <= w.t), foesNear = prey.filter(u => u.team !== f.team), v = nearest(foesNear.length ? foesNear : prey, f); if (!v || f.y > .6) continue;
        const d = dist(v, f), mad = v.team === f.team; f.turned = mad && f.team ? 1 : 0; f.peck -= dt; if (d > size(v) + .75) { const g = heading(w, f, v.x, v.z), a = Math.atan2(g.x - f.x, g.z - f.z), sp = 8.1 * (f.hp < 4 ? 1.1 : 1); f.x += Math.sin(a) * sp * dt; f.z += Math.cos(a) * sp * dt; f.yaw = turnTo(f.yaw, a, 12 * dt); f.run += sp * dt; }
        else if (f.peck <= 0 && v.y < 1.4) { f.peck = .55; f.vy = 4; f.yaw = Math.atan2(v.x - f.x, v.z - f.z); say(w, 'peck', { unit: v.id, x: f.x, y: .9, z: f.z }); if (person(v) && !v.big) { v.kx += Math.sin(f.yaw) * 5; v.kz += Math.cos(f.yaw) * 5; } wound(w, v, person(v) ? 2 : 1.2, { by: f.by, team: mad ? 0 : f.team, gun: 'k_chicken', k: true, crate: mad }); }
        for (const k of mapOf(w).rocks) pushOut(f, .4, k[0], k[1], k[2]); for (const p of w.pads) pushOut(f, .4, p.x, p.z, 1.45); confine(w, f);
      }
      else if (f.kind === 'hand') {
        if (f.age < 1.3 || f.done) continue; f.done = 1; const sx = Math.sin(f.dir), sz = Math.cos(f.dir); say(w, 'bigslap', { x: f.x, z: f.z, dir: f.dir, r: f.r });
        for (const u of [...w.units]) { const dx = u.x - f.x, dz = u.z - f.z, d = Math.hypot(dx, dz); if (d < f.r + size(u) && u.y < 6) fling(w, f, u, sx * 30 + dx / (d || 1) * 5, sz * 30 + dz / (d || 1) * 5, 14, 1.1, person(u) ? 6 : 9, 'k_hand'); }
        for (const b of w.blocks) if (Math.hypot(b.x - f.x, b.z - f.z) < f.r) { b.vx = sx * (16 + rnd(w) * 8); b.vz = sz * (16 + rnd(w) * 8); b.vy = 10 + rnd(w) * 5; if (b.type === 'gold') { b.vx *= .5; b.vz *= .5; } }
        for (const p of w.pads) if (Math.hypot(p.x - f.x, p.z - f.z) < f.r + 1) for (let i = 7; i >= 0; i--) if (p.cells[i]) knockOff(w, p, i, sx * 14 + rnd(w) * 4, 10 + rnd(w) * 4, sz * 14 + rnd(w) * 4);
        for (const q of w.fx) if (q.kind === 'chicken' && Math.hypot(q.x - f.x, q.z - f.z) < f.r) { q.vx = sx * 26; q.vz = sz * 26; q.vy = 14; }
      }
      else if (f.kind === 'rain') {
        if (f.left > 0 && (f.next -= dt) <= 0) { f.next = .33; f.left--; const a = rnd(w) * 6.283, d = f.r * Math.sqrt(rnd(w)), c = clear(w, f.x + Math.sin(a) * d, f.z + Math.cos(a) * d, .7), b = addBlock(w, c.x, c.z, 17, 'boom'); b.vy = -9; if (rnd(w) < .6) { b.hp = 0; light(w, b, c.x, 17, c.z, { by: f.by, team: f.team, k: true, gun: 'k_rain' }); b.fuse = 1.5 + rnd(w) * .9; } }
      }
      else if (f.kind === 'tornado') {
        if (Math.hypot(f.tx - f.x, f.tz - f.z) < 1 || f.age > f.next) { const u = rnd(w) < .6 && w.units.length ? w.units[Math.floor(rnd(w) * w.units.length)] : null, a = rnd(w) * 6.283, d = rnd(w) * 15; f.next = f.age + 2.4; f.tx = u ? u.x : Math.sin(a) * d; f.tz = u ? u.z : Math.cos(a) * d; }      // drawn to company, but not loyal to anyone
        const a = Math.atan2(f.tx - f.x, f.tz - f.z); f.vx = (f.vx || 0) + (Math.sin(a) * 5.4 - (f.vx || 0)) * Math.min(1, dt * 1.6); f.vz = (f.vz || 0) + (Math.cos(a) * 5.4 - (f.vz || 0)) * Math.min(1, dt * 1.6); f.x += f.vx * dt; f.z += f.vz * dt; confine(w, f); if (f.age < .8) continue;
        const swirl = (o, k) => { const dx = f.x - o.x, dz = f.z - o.z, d = Math.hypot(dx, dz) || .1, q = (1 - d / f.r) * k; return [dx / d * q + dz / d * q * 1.2, dz / d * q - dx / d * q * 1.2, d]; };
        for (const u of [...w.units]) { if (u.riding || u.held || u.safe > w.t || u.tossed > w.t) continue; const [x, z, d] = swirl(u, 60); if (d > f.r) continue; u.kx += x * dt * (person(u) ? 1 : .7); u.kz += z * dt * (person(u) ? 1 : .7); if (d < 1.9 + size(u) * .4) { u.tossed = w.t + 1.6; const q = rnd(w) * 6.283; fling(w, f, u, Math.sin(q) * 23, Math.cos(q) * 23, 16, .9, person(u) ? 3.5 : 6, 'k_tornado'); } }
        for (const b of w.blocks) { const [x, z, d] = swirl(b, 90); if (d > f.r || b.held) continue; b.vx += x * dt; b.vz += z * dt; if (b.y < 1) b.vy = Math.max(b.vy, 3); if (d < 1.7 && !(b.flung > w.t)) { const q = rnd(w) * 6.283, v = b.type === 'gold' ? 7 : 12 + rnd(w) * 6; b.flung = w.t + 1.2; b.vx = Math.sin(q) * v; b.vz = Math.cos(q) * v; b.vy = 13 + rnd(w) * 5; } }
        for (const p of w.pads) if (Math.hypot(p.x - f.x, p.z - f.z) < 4 && w.t > (p.blown || 0)) { p.blown = w.t + .3; const full = p.cells.map((c, i) => c ? i : -1).filter(i => i >= 0); if (full.length) { const q = rnd(w) * 6.283; knockOff(w, p, full[full.length - 1], Math.sin(q) * 11, 14, Math.cos(q) * 11); } }
      }
      else if (f.kind === 'ufo') {
        const aboard = [...w.units.filter(u => u.held === f.id), ...w.blocks.filter(b => b.held === f.id)], go = sp => { const dx = f.tx - f.x, dz = f.tz - f.z, d = Math.hypot(dx, dz), k = Math.min(1, sp * dt / (d || 1)); f.x += dx * k; f.z += dz * k; return d < .3; }; f.clock += dt;
        if (f.state === 'come' && (go(9) || f.clock > 4)) { f.state = 'beam'; f.clock = 0; say(w, 'beam', { x: f.x, z: f.z }); }
        else if (f.state === 'beam') {
          for (const u of w.units) if (!u.held && !u.riding && u.safe <= w.t && u.y < 5 && aboard.length < 9 && Math.hypot(u.x - f.x, u.z - f.z) < f.r) { u.held = f.id; if (u.carry) letGo(w, u, u.x, u.y + 2, u.z, 0, 4, 0); say(w, 'beamed', { unit: u.id, x: u.x, z: u.z }); }
          for (const b of w.blocks) if (!b.held && b.type !== 'gold' && b.y < 4 && aboard.length < 9 && Math.hypot(b.x - f.x, b.z - f.z) < f.r) b.held = f.id;
          if (f.clock > 1.9) { f.clock = 0; f.state = 'carry'; const spot = clear(w, ...(() => { const a = rnd(w) * 6.283, d = 5 + rnd(w) * 14; return [Math.sin(a) * d, Math.cos(a) * d]; })(), 2); f.tx = spot.x; f.tz = spot.z; }
        }
        else if (f.state === 'carry' && (go(12) || f.clock > 3)) {
          for (const o of aboard) { const a = rnd(w) * 6.283, d = rnd(w) * 2.6; o.held = 0; o.x = f.x + Math.sin(a) * d; o.z = f.z + Math.cos(a) * d; o.vy = 0; if (o.kind) { o.kx = o.kz = 0; o.y = Math.max(o.y, 5); o.stun = .5; if (o.team !== f.team) wound(w, o, person(o) ? 3 : 4, { by: f.by, team: f.team, gun: 'k_ufo', k: true }); } else { o.vx = Math.sin(a) * 4; o.vz = Math.cos(a) * 4; } }
          if (aboard.length) say(w, 'dropped', { x: f.x, z: f.z }); f.trips--; f.clock = 0; const list = w.units.filter(u => !u.riding && !u.held), u = list[Math.floor(rnd(w) * list.length)]; f.state = f.trips > 0 && u ? 'come' : 'leave'; if (u) { f.tx = u.x; f.tz = u.z; }
        }
        else if (f.state === 'leave') { f.y += dt * 9; if (f.clock > 2) f.t = 0; }
        for (const o of aboard) if (o.held) { const k = Math.min(1, dt * 3.4); o.x += (f.x - o.x) * k; o.z += (f.z - o.z) * k; o.y += ((o.kind ? 6.8 : 7.2) - o.y) * Math.min(1, dt * 2.4); if (o.kind) { o.stun = .25; o.vy = 0; o.kx = o.kz = 0; o.yaw += dt * 5; o.aim = o.yaw; } else { o.vx = o.vy = o.vz = 0; } }
        if (f.t <= 0) for (const o of aboard) o.held = 0;
      }
    }
    if (w.fx.some(f => f.t <= 0)) w.fx = w.fx.filter(f => f.t > 0);
  }
  /* How the computer handles all this. Returns true when it has decided what this character does right now. */
  function chaosMind(w, u, dt) {
    if (u.held || w.over) return !!u.held; const b = body2(w, u), team = u.team, list = foes(w, team).filter(person);
    if (u.big) { const t = nearest(foes(w, team, true), u); if (t) { if (Math.hypot(t.x - u.x, t.z - u.z) > (t.r || size(t)) + BIG.r + 1.6) goTo(w, u, t.x, t.z, 1, dt); else { u.aim = u.yaw = Math.atan2(t.x - u.x, t.z - u.z); melee(w, u, u.aim); } } return true; }
    const bad = w.fx.find(f => (f.kind === 'tornado' && Math.hypot(f.x - b.x, f.z - b.z) < f.r + 1.5) || (f.kind === 'hand' && !f.done && f.age > .35 && u.id % 3 && Math.hypot(f.x - b.x, f.z - b.z) < f.r + .5) || (f.kind === 'ufo' && f.state === 'beam' && u.id % 2 && Math.hypot(f.x - b.x, f.z - b.z) < f.r + 1) || (f.kind === 'rain' && f.left > 0 && Math.hypot(f.x - b.x, f.z - b.z) < f.r - 1));
    if (bad && !(b.stun > 0)) { const a = Math.atan2(b.x - bad.x, b.z - bad.z) + .35 * (u.side || 1); walk(w, b, Math.sin(a), Math.cos(a), dt); if (!u.riding) return true; }
    const gift = !u.riding && !u.carry && w.fx.find(f => f.kind === 'mystery' && f.y < .5 && Math.hypot(f.x - u.x, f.z - u.z) < 11), close = nearest(list, u, 9); if (gift && !close && !(u.stun > 0)) { goTo(w, u, gift.x, gift.z, 1, dt); return true; }
    const hen = !u.riding && !(u.stun > 0) && !u.carry && w.fx.find(f => f.kind === 'chicken' && (f.team !== team || f.turned) && Math.hypot(f.x - u.x, f.z - u.z) < 2.4); if (hen) { u.aim = u.yaw = Math.atan2(hen.x - u.x, hen.z - u.z); melee(w, u, u.aim); return true; }
    if (!u.ready?.length || w.t - (u.readyAt || 0) < 1.2 || w.t < (u.mull || 0) || u.stun > 0) return false; u.mull = w.t + .4;
    const what = u.ready[u.ready.length - 1], t = nearest(list, b, 21), d = t ? dist(t, b) : 99, crowd2 = p => list.filter(v => dist(v, p) < 6).length - w.units.filter(v => v.team === team && person(v) && dist(v, p) < 6).length * 1.3; let at = null;
    if (what === 'mystery') at = !t || d > 9 ? { x: b.x + Math.sin(b.yaw) * 4, z: b.z + Math.cos(b.yaw) * 4 } : null; else if (what === 'banana') at = t && d > 6 && d < 17 ? { x: b.x + (t.x - b.x) * .75, z: b.z + (t.z - b.z) * .75 } : null; else if (what === 'chicken') at = t || null;
    else if (what === 'hand' || what === 'rain') { const p = padOf(w, rival(w, team)), stack = p && p.team !== team && count(p) >= 4 && dist(p, b) < 18 && dist(p, b) > 8 ? p : null; at = t && d > (what === 'rain' ? 9 : 7) && d < 18 && crowd2(t) > 0 ? t : stack; }
    else if (what === 'moon') at = t && d < 15 ? b : null; else if (what === 'giant') at = !u.riding && t && d < 13 ? b : null; else at = t && d > 9 && d < 18 && crowd2(t) > -1 ? t : null;
    if (!at && w.t - u.readyAt > 25) at = t || { x: 0, z: 0 }; if (at) callIn(w, u, { x: at.x, z: at.z }); return false;
  }
  // For the dev menu only. A real match server would simply not offer this.
  function cheat(w, pid, what, arg, side) {
    const u = me(w, pid), b = body(w, pid); if (!u) return;
    if (what === 'top up') { if (arg.god) { u.hp = u.max; b.hp = b.max; } if (arg.ammo && GUNS[b.gun]) b.ammo = GUNS[b.gun].max; return; }
    // things that belong to the match rather than to you
    if (what === 'ring') { const R = w.ring; if (!R) return; if (arg === 'hold') R.hold = !R.hold; else if (!spinning(w)) { R.hold = false; R.at = w.t + RING.warn; R.told = 0; } return; }
    if (what === 'point') { if (w.game === 'hq') { const f = others(w, side)[0], t = hqOf(w, f); if (t) hurt(w, t, t.max * .25 / HQ.armour('rocket'), { by: u.id, team: side, gun: 'rocket', k: true }); } else if (w.game === 'gold') bank(w, side, null); else if (!w.over && w.game === 'kills') { w.score[side]++; w.kills[side]++; if (w.score[side] >= w.goal) { w.over = { team: side, t: w.t }; say(w, 'over', { team: side }); } } return; }
    if (what === 'win') { if (!w.over) { w.over = { team: side, t: w.t }; say(w, 'over', { team: side }); } return; }
    if (what === 'pad') { const p = padOf(w, side), n = +arg; if (p) { p.cells = Array.from({ length: 8 }, (_, i) => i < n ? 'plain' : null); p.info = Array(8).fill(null); p.touch = w.t; } return; }
    if (isDead(w, u) && what !== 'wipe') return;
    if (what === 'heal') { u.hp = u.max; b.hp = b.max; return; }
    if (what === 'out') { u.safe = 0; if (u.riding) { const v = unit(w, u.riding); if (v) v.driver = null; u.riding = null; } wound(w, u, 9999, { by: 0, team: 0, gun: 'cheat', crate: true }); return; }
    if (what === 'mate') { if (w.units.length < MAX_UNITS && crowd(w, side || u.team).length < MAX_CREW) { const s = side && side !== u.team, v = addUnit(w, 'mate', b.x + Math.sin(b.aim) * (s ? 9 : 2.5), b.z + Math.cos(b.aim) * (s ? 9 : 2.5), side || u.team, s ? null : u.owner); v.safe = w.t + 1; confine(w, v); } return; }
    if (what === 'ammo') { w.pickups.push({ id: id(w), ammo: true, x: u.x + Math.sin(u.yaw) * 2.5, z: u.z + Math.cos(u.yaw) * 2.5, x0: u.x, z0: u.z, age: 0 }); return; }
    if (what === 'crates') { for (let i = 0; i < 6; i++) { const q = i / 6 * 6.283; addBlock(w, b.x + Math.sin(b.aim) * 5 + Math.sin(q) * 1.6, b.z + Math.cos(b.aim) * 5 + Math.cos(q) * 1.6, 5 + i * .6); } return; }
    if (what === 'streak' && side && side !== u.team) { const f = nearest(w.units.filter(v => v.team === side && person(v)), b); if (f && !(f.big && arg === 'giant')) unleash(w, arg, f, { x: b.x, z: b.z }); return; }
    if (what === 'streak') { const p = u.big && arg === 'giant' ? null : { x: b.x + Math.sin(b.aim) * 9, z: b.z + Math.cos(b.aim) * 9 }; if (p) unleash(w, arg, u, p); return; }
    if (what === 'ready') { u.ready = [...(u.ready || []), arg].slice(-3); u.readyAt = w.t; return; }
    if (what === 'gun') { u.gun = arg; u.ammo = GUNS[arg].start; u.spent = false; u.lock = null; }
    if (what === 'machine') { const v = addUnit(w, arg, u.x + 3, u.z, side || u.team, side && side !== u.team ? null : u.owner); v.driver = null; v.keep = w.t + 20; confine(w, v); }
    if (what === 'med') w.pickups.push({ id: id(w), med: true, x: u.x + Math.sin(u.yaw) * 2.5, z: u.z + Math.cos(u.yaw) * 2.5, x0: u.x, z0: u.z, age: 0 });
    if (what === 'gold') addBlock(w, u.x + Math.sin(u.yaw) * 2, u.z + Math.cos(u.yaw) * 2, 5, 'gold');
    if (what === 'crate') addBlock(w, u.x + Math.sin(u.yaw) * 2, u.z + Math.cos(u.yaw) * 2, 5, 'boom');
    if (what === 'wipe') for (const v of w.units.filter(v => v.team !== u.team)) wound(w, v, 999, { by: u.id, team: u.team, gun: 'cheat' });
  }
  return { RING, spinning, ringAngle, ringPace, ringSpot, placeRing, onRing, towAt, bunch, STREAKS, LEVELS, PICKS, checkPicks, dealPicks, callIn, unleash, scoreStreak, size, tall, BIG, cheat, predict, KINDS, unitOf: unit, DECK, CLASSIC, checkDeck, dealDeck, priceOf, inDeck, SIGHT, barrel, scan, TALL, others, out, HOME, sees: (w, a, b) => !blocked(w, a, b), MEDS, HQ, hqOf, GOLD, rackOf, goldNow, BOMB, MELEE, GUNS, CATCH, create, join, step, me, body, useTarget, padNear, crewPad, crewOf, played, need, mapOf, ground, topOf, foes, person, isDead, crowd, byId, recipe, shapeOf, isHot, ticking, HOT, possible, count, colAt, LADDER, KINDS, MAPS, FULL };
})();
if (typeof module !== 'undefined') module.exports = Sim;
