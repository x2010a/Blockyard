/* Drawing, sound and controls. Reads the world from sim.js and never changes it. */
{
const $ = i => document.getElementById(i), TICK = 1 / 60; let ME = 'p1';   // which player this screen belongs to
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const C = { ground: 0xf0946f, edge: 0xc9644c, rock: 0xb9574a, rockTop: 0xf7b08c, teal: 0x10b5a7, tealDark: 0x0a7f78, tealLight: 0x7fe6da,
  blue: 0x2f5cf0, blueDark: 0x1c3aa8, white: 0xffffff, ink: 0x1d2c44, steel: 0x8494ab, face: 0xffd9b8, yellow: 0xffd23f, red: 0xe5344a };

function boot(saved) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true }); }
  catch (e) { $('hint').textContent = window.THREE ? 'This browser has 3D graphics turned off, so the yard can’t be drawn.' : 'The 3D library didn’t load. Check your connection and reload.'; return; }
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputEncoding = THREE.LinearEncoding;

  // The player's own things that outlast a match live in locker.js.
  const mine4 = () => { const d = Locker.state.deck?.filter(i => Locker.has(Locker.state, i)); return d && Sim.checkDeck(d).ok ? d : [...Sim.DECK.start]; };
  let onLocker = () => {}; Locker.open(() => onLocker()); let deck = mine4(), perks = Sim.checkPicks(Locker.state.perks);
  const kept = saved?.world?.v === 16 ? saved.world : null;          // a yard saved by an older version starts fresh
  let mode = kept?.mode || 'solo', game = kept?.game && kept.game !== 'practice' ? kept.game : 'gold', sides = kept?.teams?.length || 2, bots = kept ? kept.bots?.length ?? sides - 1 : 1, skill = 2, map = kept?.map === 'spinner' ? 'spinner' : 'bowl', split = false, my = 1; try { const v = +localStorage.getItem('yard-skill'); if (v >= 1 && v <= 3) skill = v; if (!kept && localStorage.getItem('yard-map') === 'spinner') map = 'spinner'; } catch (e) {}      // my: the team this screen plays for
  const online = () => Net.role === 'host', localWear = () => { const { hat, face, paint, burst } = Locker.state.wear; return { hat, face, paint, burst }; };
  const arm = u => { u.gun = 'blaster'; u.ammo = Sim.GUNS.blaster.start; }, EVERYTHING = Sim.LADDER.map(l => l.id), present = () => Net.people.filter(q => q.here), deckOf = pid => pid === 'p1' ? deck : Net.deckOf(pid) || Sim.DECK.start, perksOf = pid => pid === 'p1' ? perks : Net.perksOf(pid) || Sim.PICKS;
  const rivals = () => online() && split && game !== 'practice', humans = () => rivals() ? Math.max(1, present().length) : 1, botsNow = () => game === 'practice' ? 0 : Math.min(bots, 4 - humans());      // how many teams are people, and how many the computer runs
  // Somebody turning up mid-match in a game of rivals: an empty team first, then one the computer is running, then whichever team has fewest players.
  const seatFor = (g, pid) => { if (!rivals()) return 1; const busy = t => present().filter(q => q.pid !== pid && Sim.me(g, q.pid)?.team === t).length, open = g.teams.filter(t => !g.out[t]); return open.sort((a, b) => busy(a) - busy(b) || (g.bots || []).includes(a) - (g.bots || []).includes(b) || a - b)[0] || 1; };
  const seat = (g, pid, name, team = seatFor(g, pid)) => { if (!g.players[pid]) { const alone = !present().some(q => q.pid !== pid && Sim.me(g, q.pid)?.team === team); Sim.join(g, pid, team); if (g.picks) g.picks[pid] = Sim.checkPicks(perksOf(pid)); if (rivals() && alone) Sim.crewPad(g, team).deck = ['mate', ...deckOf(pid).filter(i => i !== 'mate')]; if (g.game === 'practice') arm(Sim.me(g, pid)); } const u = Sim.me(g, pid); if (u) u.name = name; };
  const fresh = () => {
    const H = humans(), B = botsNow(), decks = { 1: game === 'practice' ? EVERYTHING : deck }; sides = game === 'practice' ? 1 : Math.max(2, H + B);          // with nobody to play against there is still a second base, empty, for whoever joins
    const g = Sim.create(Date.now() % 1e6, game === 'practice' ? 'bowl' : map, online() ? 'friends' : mode, game, sides, decks, Array.from({ length: B }, (_, i) => H + 1 + i), { [ME]: perks }); g.skill = skill;
    if (online()) { present().forEach((q, i) => seat(g, q.pid, q.name, rivals() ? i + 1 : 1)); return g; }
    Sim.join(g, ME, 1); if (mode === 'friends') { Sim.join(g, 'p2', 1); Sim.join(g, 'p3', 1); } if (g.game === 'practice') arm(Sim.me(g, ME)); return g;   // offline, the crew brain plays your friends
  };
  let w = kept || fresh();
  const G = (x, z) => Sim.ground(w, x, z);                       // the rules measure height from the ground; the picture adds the ground back
  let picking = !kept;                                           // choosing a mode before the first match
  window.yard = { get world() { return w; }, get eye() { return cameras.cockpit; }, get cam() { return cam; }, get view() { return view; }, get burns() { return burns.length; } };

  /* ---------- scene ---------- */
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xa9e2e6); scene.fog = new THREE.Fog(0xa9e2e6, 120, 240);
  scene.add(new THREE.HemisphereLight(0xeafcff, 0xe9b7a4, .56));
  const sun = new THREE.DirectionalLight(0xfff2da, .58); sun.castShadow = true; { const q = matchMedia('(pointer:coarse)').matches ? 1024 : 2048; sun.shadow.mapSize.set(q, q); };
  Object.assign(sun.shadow.camera, { left: -29, right: 29, top: 29, bottom: -29, near: 1, far: 100 }); sun.shadow.bias = -.0006; sun.shadow.normalBias = .03;
  scene.add(sun, sun.target);
  const mats = {}, mat = c => mats[c] ||= new THREE.MeshLambertMaterial({ color: c });
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const box = (p, c, sx, sy, sz, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(unitBox, mat(c)); m.scale.set(sx, sy, sz); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; p.add(m); return m; };
  const group = (p, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); p.add(g); return g; };

  // the bowl: one faceted dish, a rim in each team's colour, and the lump of rock it is carved from
  const TEAM = { 1: { main: C.blue, dark: C.blueDark, light: 0x9db4ff }, 2: { main: C.red, dark: 0x9c1a2c, light: 0xffa3ad }, 3: { main: 0x8a3ff0, dark: 0x5a1fb0, light: 0xd2b0ff }, 4: { main: 0x39a82f, dark: 0x1f6b1a, light: 0xb4eaa6 } }, TEAMS = { 1: 'Blue', 2: 'Red', 3: 'Purple', 4: 'Green' };
  let stage = null, stageFor = 0, rackAt = [], padModels = [];
  // everything that stands still. Rebuilt only when the number of teams changes.
  /* The flags behind each base. From the ground they are landmarks: tall, large, and always turned towards you, so you can find your
     way home over the rocks. From above they stay short, or they would stand between you and the game. */
  let flags = [], turntable = null;
  /* The Spinner's outer ring: its own floor, in the colours of whoever's headquarters stands there, with pale bars across it so that you can see it go. */
  const GROUND = { 1: 0x7f9cf0, 2: 0xef8577, 3: 0xbd97ee, 4: 0x93cf83 };
  function ringModel(a, b, y) {
    const g = new THREE.Group(), pos = [], cols = [], c = new THREE.Color(), seg = 72, at = (r, j) => [Math.sin(j / seg * 6.28318) * r, y + .03, Math.cos(j / seg * 6.28318) * r];
    for (let j = 0; j < seg; j++) for (const [p, q, k] of [[a, a + .35, 0], [a + .35, a + 4.6, 1], [a + 4.6, b, 2]]) { const m = (j + .5) / seg * 6.28318, x = Math.sin(m), z = Math.cos(m); let t = 0, d = .707; for (const h of w.teams) { const o = Sim.out(h), v = o.x * x + o.z * z; if (v > d) { d = v; t = h; } } c.set(k ? t ? GROUND[t] : 0xd8c3ab : C.ink); if (k) c.offsetHSL(0, 0, (j % 6 === 0 ? .11 : j % 2 ? -.035 : -.01) + (k - 1.5) * .02); const A = at(p, j), B = at(p, j + 1), D = at(q, j), E = at(q, j + 1); for (const v of [A, D, B, B, D, E]) { pos.push(...v); cols.push(c.r, c.g, c.b); } }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); geo.computeVertexNormals(); const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })); m.receiveShadow = true; g.add(m);
    for (let i = 0; i < 12; i++) { const q = group(g); q.rotation.y = (i + .5) * Math.PI / 6; box(q, C.yellow, 1.1, .14, .34, 0, y + .07, a + .75); } return g;
  }
  let ringWas = '', ringDust = 0;
  function drawRing(dt) {
    const chip = $('ring-now'); if (!w.ring || !turntable) { chip.hidden = true; return; }
    const a = Sim.ringAngle(w), left = w.ring.at - w.t, on = Sim.spinning(w), pace = Math.abs(Sim.ringPace(w)); turntable.rotation.y = a;
    for (const k of rackAt) { const q = Sim.ringSpot(w, k.t); k.g.position.set(q.x, G(q.x, q.z), q.z); k.g.rotation.y = a; }
    const say_ = on ? 'Ring spinning!' : left <= 10 ? `Ring spins in ${Math.ceil(left)}` : ''; chip.hidden = !say_ || picking; if (say_ !== ringWas) { chip.textContent = ringWas = say_; chip.classList.toggle('now', on || left <= 3); if (!on && left <= 3 && left > 0 && !picking) tick_(); }
    if (on && (ringDust += dt * pace * 26) > 1) { ringDust %= 1; const q = Math.random() * 6.28, r = Math.random() < .6 ? Sim.mapOf(w).ring + .2 : Sim.mapOf(w).size; puff(Math.sin(q) * r, .3, Math.cos(q) * r, C.white, 2, 4); }
    if (on && !picking && Math.abs(w.t - rumbleAt) > .28) { rumbleAt = w.t; if (!muted && ac && ac.state === 'running') { hiss(180 + pace * 160, .4, .1 + pace * .07); } }
    const b = Sim.body(w, ME); if (on && b && !watching && !picking && Sim.onRing(w, b) && b.y < .8 && pace > .8) shake(.07);
  }
  let rumbleAt = -9; const tick_ = () => { if (!muted && ac && ac.state === 'running') tone(880, 880, .09, .1, 'square'); };
  function drawFlags(dt) {
    const tallOnes = view === 'cockpit'; for (const f of flags) {
      f.h += ((tallOnes ? 14 : 4.4) - f.h) * Math.min(1, dt * 8); const k = 1 + (f.h - 4.4) / 9.6 * 2.2; f.pole.scale.set(.22 * (1 + (k - 1) * .5), f.h, .22 * (1 + (k - 1) * .5)); f.pole.position.y = f.h / 2; f.cloth.scale.setScalar(k); f.cloth.position.y = f.h - .7 * k;
      f.cloth.rotation.y = tallOnes ? Math.atan2(cam.position.x - f.x, cam.position.z - f.z) + (calm ? 0 : Math.sin(w.t * 1.8 + f.x) * .22) : 0; }
  }
  function buildStage() {
   const stageKey = w.map + w.teams.length; if (stageFor === stageKey) return; stageFor = stageKey; { const q = w.ring ? 36 : 29; Object.assign(sun.shadow.camera, { left: -q, right: q, top: q, bottom: -q }); sun.shadow.camera.updateProjectionMatrix(); } if (stage) scene.remove(stage); stage = group(scene); flags = []; const many = w.teams.length > 2, side = (x, z) => { let t = 0, d = -2; for (const q of w.teams) { const o = Sim.out(q), k = o.x * x + o.z * z; if (k > d) { d = k; t = q; } } return [t, d]; };
  {
    const size = Sim.mapOf(w).size, inner = Sim.mapOf(w).ring, rings = inner ? [0, 2.4, 4.8, 7, 8.2, 9.4, 10.6, 11.8, 13, 14.2, 16, 18.2, inner] : [0, 2.4, 4.8, 7, 8.4, 9.8, 11.2, 12.6, 14, 15.4, 17, 19.4, 22, size + .4], seg = 60, pos = [], cols = [], c = new THREE.Color(), n = (i, j) => { const a = Math.sin(i * 127.1 + j * 311.7) * 43758.5; return a - Math.floor(a); };
    const at = (R, j, h) => { const a = j / seg * Math.PI * 2; return [Math.sin(a) * R, h ?? G(Math.sin(a) * R, Math.cos(a) * R), Math.cos(a) * R]; };
    const tri = (a, b, d, col) => { pos.push(...a, ...b, ...d); for (let k = 0; k < 3; k++) cols.push(col.r, col.g, col.b); };
    const paint = (R, j, k) => { const q = (j + .5) / seg * Math.PI * 2, z = Math.cos(q) * R, [tt, td] = side(Math.sin(q), Math.cos(q)); if (inner) { c.set(R < 6 ? 0xf9bd93 : R > 13.5 && td > .707 ? GROUND[tt] : 0xf0946f); return c.offsetHSL(0, 0, (n(k, j) - .5) * .045); } c.set(many ? (R < 6 ? 0xf9bd93 : R < 16.5 || td < .72 ? 0xf0946f : { 1: 0xd99a9a, 2: 0xe8745c, 3: 0xc792c4, 4: 0xbfb07c }[tt]) : R < 6 ? 0xf9bd93 : R < 16.5 ? 0xf0946f : z > 12 ? 0xd99a9a : z < -12 ? 0xe8745c : 0xef9a74); return c.offsetHSL(0, 0, (n(k, j) - .5) * .045); };
    for (let k = 0; k < rings.length - 1; k++) for (let j = 0; j < seg; j++) { const a = at(rings[k], j), b = at(rings[k], j + 1), d = at(rings[k + 1], j), e = at(rings[k + 1], j + 1), m = (rings[k] + rings[k + 1]) / 2; if (k) tri(a, d, b, paint(m, j, k)); tri(b, d, e, paint(m, j, k + .5)); }
    const top = G(0, size), rim = [[size + .4, top], [size + .5, top + 1.1], [size + 1.9, top + 1.1], [size + 2.1, top - 1.2], [size - 1, top - 6], [size - 9, top - 13]];
    for (let k = 0; k < rim.length - 1; k++) for (let j = 0; j < seg; j++) { const [R, h] = rim[k], [Q, g] = rim[k + 1], a = at(R, j, h), b = at(R, j + 1, h), d = at(Q, j, g), e = at(Q, j + 1, g), q = (j + .5) / seg * Math.PI * 2, [tt, td] = side(Math.sin(q), Math.cos(q)), z = many ? td - .707 : td, col = c.set(inner && k < 3 ? (j % 5 ? 0xe9eef5 : C.steel) : k < 3 ? (many && z < -.05 ? C.steel : Math.abs(z) < (many ? .05 : .12) ? C.white : TEAM[tt].main) : k === 3 ? C.edge : C.rock); if (k === 0 && Math.abs(z) >= (many ? .05 : .12)) col.offsetHSL(0, 0, -.12); tri(a, d, b, col); tri(b, d, e, col); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); geo.computeVertexNormals();
    const dish = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })); dish.receiveShadow = true; stage.add(dish); turntable = inner ? ringModel(inner, size + .4, top) : null; if (turntable) stage.add(turntable);
    for (const [x, z, R, h] of Sim.mapOf(w).rocks) { const g = group(stage, x, G(x, z), z);
      if (h < 1.3) { g.rotation.y = Math.atan2(x, z) * 0; box(g, 0xe9eef5, 1.34, h + .9, 1.2, 0, h / 2 - .55, 0); box(g, 0xb9c6da, 1.36, .16, 1.22, 0, h - .08, 0); }   // low and pale: hop over these
      else { g.rotation.y = x * 1.7 + z; box(g, C.rock, R * 1.6, h + 1.5, R * 1.5, 0, h / 2 - .85, 0); box(g, C.rockTop, R * 1.64, .24, R * 1.54, 0, h - .12, 0); box(g, C.rock, R, h * .6 + 1.5, R, R * .55, h * .3 - .75, R * .45); box(g, C.rockTop, R * 1.03, .2, R * 1.03, R * .55, h * .6, R * .45); } }
    for (const t of w.teams) for (const q of [-1, 1]) { const o = Sim.out(t), rim_ = size - .2, x = o.z ? q * 8 : o.x * rim_, z = o.z ? o.z * rim_ : q * 8, g = group(stage, x, top + .9, z); const pole = box(g, C.ink, .22, 1, .22), cloth = group(g); box(cloth, TEAM[t].main, 1.9, 1.2, .1, .95, 0, 0); box(cloth, C.white, .5, .5, .12, .95, 0, 0); cloth.children.forEach((m, i) => { m.material = new THREE.MeshBasicMaterial({ color: i ? C.white : TEAM[t].main, fog: false }); });      /* no shading: a flag in shadow still has to say whose it is */ flags.push({ x, z, pole, cloth, h: 4.4, q }); }
  }
  // the pad
  for (const p of w.pads) { const g = group(stage, p.x, G(p.x, p.z), p.z); box(g, C.ink, 3.5, .14, 3.5, 0, .07, 0); box(g, TEAM[p.team].main, 3.1, .18, 3.1, 0, .1, 0);
    for (const [x, z] of [[-.62, -.62], [.62, -.62], [-.62, .62], [.62, .62]]) box(g, 0xd5deea, 1.12, .02, 1.12, x, .2, z);
    for (const [x, z] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) box(g, C.yellow, .34, .5, .34, x, .25, z); }

  // the bank: a rack beside each pad with a place for every golden crate still to win
  rackAt = w.teams.map(t => { const q = Sim.rackOf(w, t), g = group(stage, q.x, G(q.x, q.z), q.z); box(g, C.ink, 3.1, .16, 3.1, 0, .08, 0); box(g, 0xffd75a, 2.8, .2, 2.8, 0, .11, 0); box(g, TEAM[t].main, 2.2, .06, 2.2, 0, .22, 0); for (const [x, z] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) { box(g, C.ink, .2, 1.5, .2, x, .75, z); box(g, TEAM[t].main, .34, .22, .34, x, 1.55, z); } return { g, t, held: [] }; });
   padModels = w.pads.map(() => []);
  }
  buildStage();
  for (let i = 0; i < 9; i++) { const g = group(scene, Math.sin(i * 2.4) * 50, -14 - (i % 3) * 4, Math.cos(i * 2.4) * 46 - 8); for (let k = 0; k < 3; k++) { const m = box(g, C.white, 9 - k * 2, 3 - k * .5, 5, k * 4 - 4, k % 2, k); m.castShadow = false; } }
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.55, .55, 26, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd84a, transparent: true, opacity: .32, side: THREE.DoubleSide, depthWrite: false })); beam.visible = false; scene.add(beam);

  /* ---------- models (all face +z) ---------- */
  const TYPES = { plain: [C.teal, C.tealDark, C.tealLight], boom: [C.red, 0x9c1a2c, C.yellow], gold: [0xffc21a, 0xd98a00, 0xfff3b0] };
  function blockModel(type) { const g = new THREE.Group(), [a, b, c] = TYPES[type] || TYPES.plain;
    box(g, a, 1.16, 1.16, 1.16); box(g, c, .74, .06, .74, 0, .59, 0);
    for (const s of [-1, 1]) { box(g, b, .7, .7, .06, 0, 0, s * .57); box(g, b, .06, .7, .7, s * .57, 0, 0); }
    if (type === 'gold') { g.scale.setScalar(1.12); box(g, C.white, 1.2, .16, 1.2, 0, 0, 0); box(g, C.white, .5, .1, .5, 0, .62, 0); const w = new THREE.Group(); w.add(...g.children.splice(0)); w.scale.setScalar(1.12); g.scale.setScalar(1); g.add(w); return g; }
    if (type === 'boom') { box(g, C.yellow, 1.18, .2, 1.18, 0, .06, 0); box(g, C.ink, .3, .18, .3, 0, .68, 0); box(g, C.white, .1, .26, .1, 0, .82, 0); } return g; }
  const base = id => id && id.replace('_x', '');
  const PAINT = { gold: [0xffc928, 0xfff0a0, 0xd9930a], gum: [0xff7fc0, 0xffffff, 0xff4aa0], ice: [0xa9e8ff, 0xffffff, 0x5cb8ea], lava: [0x33191c, 0xff5a1f, 0xffc22e], camo: [0x66753a, 0x9a955a, 0x3c4a2a], hazard: [0xffd23f, 0x1d2c44, 0xffd23f], card: [0xc99a62, 0xe8c898, 0xa47542], rainbow: [0xe5344a, 0xff9a2e, 0xffd23f, 0x37b84a, 0x2f8cf0, 0x8a3ff0] };
  function coat(g, id) { const P = PAINT[id]; if (!P) return g; const seen = []; let n = 0; g.traverse(o => { if (!o.isMesh) return; if (id === 'rainbow') { o.material = mat(P[n++ % 6]); return; } let k = seen.indexOf(o.material); if (k < 0) k = seen.push(o.material) - 1; o.material = mat(P[k % P.length]); }); return g; }
  function gunModel(full, skin) { const id = base(full), g = coat(plainGun(id), skin); if (full !== id) { g.scale.setScalar(1.22); for (const x of [-.3, .3]) box(g, C.red, .12, .2, .5, x, .02, .25); box(g, C.yellow, .16, .16, .16, 0, .3, .1); } return g; }
  function plainGun(id) { const g = new THREE.Group();
    if (id === 'nuke') { box(g, C.ink, .5, .5, 1.5, 0, .1, .1); box(g, C.yellow, .6, .6, .3, 0, .1, .9); box(g, C.red, .44, .44, .4, 0, .1, 1.1); box(g, C.steel, .14, .4, .2, 0, -.3, 0); return g; }
    if (id === 'rocket') { box(g, C.ink, .3, .3, 1.5, 0, 0, .1); box(g, C.red, .38, .38, .3, 0, 0, .8); box(g, C.steel, .12, .3, .16, 0, -.26, 0); }
    else if (id === 'grenade') { box(g, C.steel, .3, .3, .6, 0, 0, -.1); box(g, C.ink, .56, .56, .42, 0, -.04, .3); box(g, C.yellow, .58, .16, .16, 0, -.04, .3); box(g, C.yellow, .16, .58, .16, 0, -.04, .3); box(g, C.ink, .38, .38, .5, 0, .02, .75); box(g, C.teal, .42, .42, .12, 0, .02, 1); }
    else if (id === 'shotgun') { for (const x of [-.11, .11]) box(g, C.steel, .19, .19, 1.15, x, .04, .45); box(g, C.red, .46, .2, .4, 0, -.12, .5); box(g, C.ink, .3, .34, .5, 0, -.06, -.2); }
    else if (id === 'minigun') { box(g, C.steel, .4, .4, .5, 0, 0, -.1); for (const [x, y] of [[-.1, .1], [.1, .1], [-.1, -.1], [.1, -.1]]) box(g, C.ink, .11, .11, .95, x, y, .55); box(g, C.yellow, .34, .34, .1, 0, 0, .8); }
    else if (id === 'hook') { box(g, C.ink, .3, .34, .7, 0, 0, 0); box(g, C.teal, .44, .44, .26, 0, 0, .12); box(g, C.steel, .12, .12, .5, 0, 0, .55); for (const x of [-1, 1]) { box(g, C.steel, .3, .1, .1, x * .14, 0, .82); box(g, C.steel, .1, .1, .3, x * .27, 0, .72); } }
    else if (id === 'flame') { box(g, C.red, .42, .42, .6, 0, -.04, -.2); box(g, C.yellow, .44, .1, .62, 0, 0, -.2); box(g, C.ink, .2, .2, .8, 0, .06, .45); box(g, C.steel, .32, .32, .16, 0, .06, .88); box(g, 0xff8a2a, .14, .14, .12, 0, .06, 1); }
    else if (id === 'sniper') { box(g, C.steel, .13, .13, 1.7, 0, .02, .7); box(g, C.blueDark, .24, .3, .8, 0, -.04, -.05); box(g, C.ink, .16, .16, .46, 0, .24, .08); box(g, C.tealLight, .12, .12, .04, 0, .24, .32); box(g, C.ink, .22, .22, .2, 0, .02, 1.5); }
    else { box(g, C.yellow, .2, .26, .7, 0, 0, .25); box(g, C.ink, .14, .3, .16, 0, -.22, 0); } return g; }
  function medModel() { const g = new THREE.Group(), green = 0x1fb866; box(g, C.white, .95, .62, .72); box(g, 0xd5deea, .97, .12, .74, 0, -.22, 0); box(g, green, .2, .04, .5, 0, .32, 0); box(g, green, .5, .04, .2, 0, .32, 0); for (const z of [-.37, .37]) { box(g, green, .14, .4, .03, 0, .03, z); box(g, green, .4, .14, .03, 0, .03, z); } box(g, C.ink, .4, .08, .1, 0, .4, 0); return g; }
  function ammoModel() { const g = new THREE.Group(); box(g, C.yellow, .8, .5, .55); box(g, C.ink, .82, .12, .57, 0, .05, 0); for (const x of [-.24, 0, .24]) box(g, C.red, .14, .3, .14, x, .36, 0); return g; }
  const ringGeo = new THREE.RingGeometry(.94, 1, 40).rotateX(-Math.PI / 2);
  function bombModel() { const g = new THREE.Group(), ball = group(g); box(ball, C.ink, .42, .42, .42); box(ball, C.yellow, .44, .12, .44); box(ball, C.steel, .16, .16, .16, 0, .28, 0); const lamp = box(ball, C.red, .14, .14, .14, 0, .4, 0);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: C.red, transparent: true, depthWrite: false })); g.add(ring); return { g, ball, lamp, ring }; }
  function crew(u) { const g = new THREE.Group(), m = { g }, mate = u.kind === 'mate', T = TEAM[u.team], suit = mate ? C.white : T.main, hat = mate ? T.main : C.yellow, sleeve = mate ? T.light : T.dark;   // square-headed yard crew in hard hats
    m.legs = [-1, 1].map(s => { const l = group(g, s * .2, .42, 0); box(l, C.ink, .26, .42, .32, 0, -.2, .02); return l; });
    m.top = group(g, 0, .42, 0);
    box(m.top, suit, .8, .5, .5, 0, .25, 0); box(m.top, mate ? T.main : C.yellow, .82, .12, .52, 0, .2, 0);
    m.head = group(m.top, 0, .5, 0); box(m.head, C.face, .92, .62, .78, 0, .32, 0); for (const s of [-1, 1]) box(m.head, C.ink, .12, .2, .04, s * .2, .32, .4);
    m.hat = [box(m.head, hat, 1.02, .26, .9, 0, .72, 0), box(m.head, hat, 1.02, .08, 1.2, 0, .62, .1), box(m.head, C.white, .2, .3, .92, 0, .74, 0)];
    m.arms = [1, -1].map(s => { const a = group(m.top, s * .5, .42, 0); box(a, sleeve, .2, .22, .56, 0, 0, .2); box(a, C.face, .2, .2, .16, 0, 0, .52); return a; });
    m.hand = group(m.top, -.45, .5, .5); m.load = group(m.top, 0, 1.95, 0); return m; }
  // Whatever is on top, the team's colour is always on it: you can tell who to shoot from any distance.
  const HATS = {
    cone: (h, T) => { box(h, T.main, 1.1, .12, 1.1, 0, .7, 0); [.74, .56, .38, .2].forEach((s, i) => box(h, i % 2 ? C.white : T.main, s, .26, s, 0, .88 + i * .26, 0)); },
    party: (h, T) => { [.8, .62, .44, .26].forEach((s, i) => box(h, i % 2 ? C.yellow : T.main, s, .24, s, 0, .76 + i * .24, 0)); box(h, C.white, .26, .26, .26, 0, 1.72, 0); },
    bucket: (h, T) => { box(h, C.steel, 1.04, .6, .96, 0, .88, 0); box(h, T.main, 1.08, .2, 1, 0, .8, 0); box(h, C.ink, .8, .06, .7, 0, 1.19, 0); const a = group(h, 0, .62, .1); box(a, C.white, 1.2, .07, .07, 0, -.72, .42); for (const x of [-.58, .58]) box(a, C.white, .07, .76, .07, x, -.36, .3); },
    chef: (h, T) => { box(h, T.main, 1, .24, .88, 0, .74, 0); box(h, C.white, .86, .5, .76, 0, 1.1, 0); box(h, C.white, 1.16, .34, 1.02, 0, 1.44, 0); box(h, 0xe3e9f1, .5, .16, .5, .1, 1.66, 0); },
    tophat: (h, T) => { box(h, C.ink, 1.36, .1, 1.24, 0, .68, 0); box(h, C.ink, .84, .8, .76, 0, 1.12, 0); box(h, T.main, .88, .24, .8, 0, .86, 0); },
    horns: (h, T) => { box(h, T.main, 1.04, .34, .92, 0, .76, 0); box(h, C.steel, .2, .4, .96, 0, .8, 0); for (const q of [-1, 1]) { box(h, C.white, .36, .22, .22, q * .66, .84, 0); box(h, C.white, .2, .4, .2, q * .8, 1.06, 0); box(h, 0xd9c9a0, .13, .26, .13, q * .78, 1.36, 0); } },
    propeller: (h, T, m) => { box(h, T.main, 1.02, .3, .9, 0, .74, 0); box(h, C.yellow, .52, .32, .92, 0, .75, 0); box(h, T.main, .7, .08, .4, 0, .62, .6); box(h, C.ink, .08, .3, .08, 0, 1, 0); m.spin = group(h, 0, 1.16, 0); box(m.spin, C.red, .74, .05, .18, .38, 0, 0); box(m.spin, C.yellow, .74, .05, .18, -.38, 0, 0); },
    duck: (h, T) => { box(h, T.main, 1.02, .22, .9, 0, .72, 0); box(h, C.yellow, .74, .42, .84, 0, 1.04, -.04); box(h, C.yellow, .24, .2, .22, 0, 1.24, -.5); box(h, C.yellow, .5, .46, .48, 0, 1.44, .2); box(h, 0xff8a2a, .3, .12, .24, 0, 1.38, .52); for (const q of [-1, 1]) box(h, C.ink, .05, .12, .1, q * .26, 1.52, .3); },
    crown: (h, T) => { const g = 0xffc928; box(h, T.main, .86, .34, .74, 0, .84, 0); box(h, g, 1.04, .24, .92, 0, .74, 0); for (const x of [-.44, 0, .44]) for (const z of [-.38, .38]) { box(h, g, .2, .34, .16, x, .98, z); box(h, x ? C.white : C.red, .12, .12, .12, x, 1.2, z); } for (const q of [-1, 1]) box(h, g, .16, .34, .2, q * .44, .98, 0); }
  }, FACES = {
    shades: h => { box(h, C.ink, .98, .07, .84, 0, .4, .02); for (const q of [-1, 1]) { box(h, C.ink, .38, .24, .08, q * .23, .33, .44); box(h, 0x5b7cff, .12, .06, .02, q * .23 - .06, .38, .49); } },
    tache: h => { for (const q of [-1, 1]) { box(h, 0x4a2a1a, .3, .13, .12, q * .15, .15, .43); box(h, 0x4a2a1a, .12, .16, .1, q * .34, .21, .43); } },
    nose: h => { box(h, C.red, .26, .26, .24, 0, .22, .48); },
    visor: h => { box(h, C.steel, 1, .26, .8, 0, .34, .04); box(h, 0xff2f4a, .84, .11, .05, 0, .34, .46); }
  };
  function dress(m, T, wear) { if (HATS[wear.hat]) { for (const o of m.hat) m.head.remove(o); HATS[wear.hat](m.head, T, m); } FACES[wear.face]?.(m.head); return m; }
  function tank(u) { const T = TEAM[u.team]; const g = new THREE.Group(), m = { g };
    for (const s of [-1, 1]) { box(g, C.ink, .6, .8, 2.9, s * 1.05, .4, 0); for (let i = -1; i < 2; i++) box(g, C.steel, .64, .4, .4, s * 1.05, .4, i * .85); }
    box(g, T.main, 1.7, .7, 2.5, 0, .75, 0); box(g, C.white, 1.72, .14, 2.52, 0, .8, 0); m.top = group(g, 0, 1.1, 0);
    box(m.top, T.dark, 1.4, .75, 1.4, 0, .4, -.1); box(m.top, C.yellow, .7, .12, .7, 0, .82, -.2); m.gun = group(m.top, 0, .45, .6); box(m.gun, C.steel, .34, .34, 1.7, 0, 0, .8); box(m.gun, C.ink, .5, .5, .35, 0, 0, 1.6); return m; }
  function jeep(u) { const T = TEAM[u.team], g = new THREE.Group(), m = { g, gunZ: .1, wheels: [] };                  // small, open and quick
    for (const x of [-.85, .85]) for (const z of [-.95, .95]) { const q = group(g, x, .42, z); box(q, C.ink, .4, .84, .84); box(q, C.steel, .42, .34, .34); m.wheels.push(q); }
    box(g, T.main, 1.45, .5, 2.7, 0, .72, 0); box(g, T.main, 1.5, .3, .95, 0, 1.05, .85); box(g, C.white, 1.52, .12, .3, 0, 1.12, 1.2); for (const x of [-.45, .45]) box(g, C.yellow, .26, .2, .08, x, .85, 1.37);
    box(g, C.ink, 1.2, .1, 1, 0, 1, -.35); box(g, T.dark, 1.1, .6, .2, 0, 1.2, -.85); box(g, C.tealLight, 1.3, .45, .07, 0, 1.4, .36); for (const x of [-.65, .65]) box(g, C.ink, .1, 1.05, .1, x, 1.5, -.95); box(g, C.ink, 1.4, .1, .1, 0, 2, -.95);
    m.top = group(g, 0, 1.45, -.1); box(m.top, C.ink, .2, .5, .2, 0, 0, 0); m.gun = group(m.top, 0, .3, .1); box(m.gun, C.steel, .3, .3, .6, 0, 0, 0); for (const x of [-.09, .09]) box(m.gun, C.ink, .12, .12, 1.1, x, 0, .7); return m; }
  function magnet(u) { const T = TEAM[u.team], g = new THREE.Group(), m = { g, gunZ: .2, wheels: [] };                 // a scrapyard truck with a big horseshoe on the front
    for (const x of [-1.05, 1.05]) for (const z of [-1.15, 0, 1.15]) { const q = group(g, x, .45, z); box(q, C.ink, .45, .9, .9); box(q, C.yellow, .47, .34, .34); m.wheels.push(q); }
    box(g, C.ink, 1.7, .3, 3.2, 0, .6, 0); box(g, T.main, 1.9, 1.15, 1, 0, 1.25, -1.05); box(g, C.tealLight, 1.4, .45, .08, 0, 1.45, -.53); box(g, T.dark, 1.94, .2, 1.04, 0, 1.9, -1.05); box(g, C.yellow, 1.6, .3, 1.8, 0, .9, .5);
    m.top = group(g, 0, 1.5, .1); box(m.top, C.steel, .9, .3, .9, 0, -.3, 0); m.gun = group(m.top, 0, .5, .2); box(m.gun, C.yellow, .3, .3, 1.3, 0, 0, .4); box(m.gun, C.red, 1.5, .45, .4, 0, 0, 1.1); for (const x of [-.56, .56]) { box(m.gun, C.red, .4, .45, .6, x, 0, 1.5); box(m.gun, C.white, .42, .47, .3, x, 0, 1.9); } return m; }
  function mech(u) { const T = TEAM[u.team]; const g = new THREE.Group(), m = { g };            // our own walker: a crane-cab on legs, not anyone else's robot
    m.legs = [-1, 1].map(s => { const l = group(g, s * .75, 2, 0); box(l, C.steel, .5, 1.1, .5, 0, -.45, 0); box(l, T.main, .78, .9, .85, 0, -1.2, .05); box(l, C.ink, .95, .4, 1.5, 0, -1.8, .2); return l; });
    box(g, C.ink, 1.7, .5, .9, 0, 2, 0); m.top = group(g, 0, 2.2, 0);
    box(m.top, C.white, 2.1, 1.4, 1.6, 0, .75, 0); box(m.top, T.main, 2.14, .4, 1.64, 0, .3, 0); box(m.top, C.tealLight, 1.3, .6, .1, 0, .95, .82); box(m.top, C.ink, 1.5, .1, .16, 0, .6, .82);
    box(m.top, C.yellow, 1.5, .3, 1.2, 0, 1.6, 0); box(m.top, C.red, .22, .3, .22, 0, 1.9, -.2); box(m.top, C.ink, 1.3, .9, .5, 0, .8, -1); for (const q of [-.32, .32]) { box(m.top, C.yellow, .46, .66, .1, q, .8, -1.27); for (const h of [-.18, 0, .18]) box(m.top, C.ink, .4, .06, .12, q, .8 + h, -1.28); }   // the vents: shoot here
    m.arms = [-1, 1].map(s => { const a = group(m.top, s * 1.45, .75, 0); box(a, T.dark, .85, .8, 1, 0, .25, 0); box(a, C.yellow, .87, .14, 1.02, 0, .6, 0); box(a, C.steel, .5, .5, 1.3, 0, -.15, .7); box(a, C.ink, .62, .62, .35, 0, -.15, 1.35); return a; }); return m; }
  function hqModel(t) { const T = TEAM[t.team], g = new THREE.Group(), m = { g }; m.top = group(g);
    box(m.top, C.ink, 4.9, .5, 4.9, 0, .1, 0); box(m.top, 0xe6ebf3, 4.2, 2.6, 4.2, 0, 1.6, 0); box(m.top, T.main, 4.4, .5, 4.4, 0, 2.9, 0); box(m.top, T.dark, 4.36, .34, 4.36, 0, .6, 0);
    for (const x of [-1.7, 1.7]) for (const z of [-1.7, 1.7]) { box(m.top, T.main, 1.05, 3.9, 1.05, x, 1.95, z); box(m.top, C.white, 1.2, .3, 1.2, x, 3.95, z); }
    for (let k = 0; k < 4; k++) { const f = group(m.top); f.rotation.y = k * Math.PI / 2; box(f, C.ink, .95, 1.5, .12, 0, 1.1, 2.1); box(f, C.yellow, .7, 1.25, .14, 0, 1, 2.12); for (const x of [-.95, .95]) box(f, 0x7fd8ff, .5, .5, .12, x, 1.9, 2.12); }
    box(m.top, 0xe6ebf3, 1.9, 1.7, 1.9, 0, 3.9, 0); box(m.top, T.main, 2.2, .4, 2.2, 0, 4.85, 0); box(m.top, C.ink, .16, 2.4, .16, 0, 6, 0); m.flag = group(m.top, 0, 6.7, 0); box(m.flag, T.main, 1.7, 1, .1, .9, 0, 0); box(m.flag, C.white, .5, .5, .12, .9, 0, 0);
    m.cracks = []; for (let i = 0; i < 14; i++) { const f = group(m.top); f.rotation.y = i * Math.PI / 2; const c = box(f, C.ink, .1, .9, .06, (i * 37 % 26 - 13) / 10, 1 + (i * 53 % 17) / 10, 2.12); c.rotation.z = (i % 5 - 2) * .4; c.visible = false; m.cracks.push(c); }
    return m; }
  function target(big) { const g = new THREE.Group(), s = big ? 1.5 : 1, m = { g }; m.top = group(g); m.top.scale.setScalar(s);
    box(m.top, C.ink, .16, .7, .16, 0, .35, 0); box(m.top, C.ink, .8, .1, .8, 0, .05, 0); box(m.top, big ? C.steel : 0xd9e0ea, 1.05, 1.05, .8, 0, 1.15, 0); box(m.top, C.red, .8, .8, .84, 0, 1.15, 0); box(m.top, C.white, .5, .5, .88, 0, 1.15, 0); box(m.top, C.red, .22, .22, .92, 0, 1.15, 0);
    box(m.top, C.ink, .06, .35, .06, 0, 1.8, 0); box(m.top, C.yellow, .18, .18, .18, 0, 2, 0); return m; }

  /* ---------- keep one model per thing in the world ---------- */
  let dressed = '', dressedId = [];
  const flames = [0xff8a2a, 0xffd23f, 0xff5a1f].map(color => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .85 }));
  // ropes: from the hook back to whoever fired it, and for a moment after it catches
  const ropes = [], tugs = []; let ropeNext = 0; const ropeMat = new THREE.MeshBasicMaterial({ color: C.ink }), ropeEnd = new THREE.Vector3();
  // from the hands of whoever fired; in first person that is our own gun, low on the right
  const grip = (id, x, y, z) => view === 'cockpit' && !eye.chase && (watching ? spied : Sim.body(w, ME).id) === id ? ropeFrom.set(.34 * wider(), -.42 * wider(), -1.3).applyMatrix4(cam.matrixWorld) : ropeFrom.set(x, y, z), ropeFrom = new THREE.Vector3();
  function rope(ax, ay, az, bx, by, bz, fat) { let m = ropes[ropeNext++]; if (!m) { m = new THREE.Mesh(unitBox, ropeMat); scene.add(m); ropes.push(m); } m.visible = true; m.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2); m.lookAt(ropeEnd.set(bx, by, bz)); m.scale.set(fat ? .13 : .07, fat ? .13 : .07, Math.hypot(ax - bx, ay - by, az - bz)); }
  const live = new Map(), tilt = new THREE.Quaternion(), axis = new THREE.Vector3(), hot = new THREE.MeshBasicMaterial({ color: 0xffffff });
  // white flash: borrow every part's paint for a moment, then give it back
  function paint(m, on) { m.g.traverse(o => { if (!o.isMesh) return; if (on && !o.userData.was) { o.userData.was = o.material; o.material = hot; } else if (!on && o.userData.was) { o.material = o.userData.was; o.userData.was = null; } }); }
  function sync(list, make, draw) { for (const o of list) { let m = live.get(o.id); if (m && m.team !== o.team) { scene.remove(m.g); live.delete(o.id); m = null; }      /* changed hands: repaint */ if (!m) { m = make(o); m = m.g ? m : { g: m }; m.age = 0; m.team = o.team; scene.add(m.g); live.set(o.id, m); } m.seen = frameNo; draw(o, m); m.g.position.y += G(m.g.position.x, m.g.position.z); } }
  const ghost = group(scene), ghostFill = new THREE.Mesh(new THREE.BoxGeometry(1.16, 1.16, 1.16), new THREE.MeshBasicMaterial({ color: C.tealLight, transparent: true, opacity: .4, depthWrite: false })), ghostEdge = new THREE.LineSegments(new THREE.EdgesGeometry(ghostFill.geometry), new THREE.LineBasicMaterial({ color: C.white, depthTest: false }));
  ghostEdge.renderOrder = 8; ghost.add(ghostFill, ghostEdge); ghost.visible = false;
  /* ---------- killstreaks: what they look like ---------- */
  const veil = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, side: THREE.DoubleSide }), windy = [0xd9cdbb, 0xc7b8a4, 0xe8dfd0].map(c => new THREE.MeshLambertMaterial({ color: c, transparent: true, opacity: .72, side: THREE.DoubleSide, depthWrite: false }));
  function spotMark(g, r) { const q = group(g), a = new THREE.Mesh(new THREE.CircleGeometry(1, 36).rotateX(-Math.PI / 2), veil(C.ink, .3)), b = new THREE.Mesh(ringGeo, veil(0xe5344a, .95)); b.position.y = .03; q.add(a, b); q.position.y = .35; q.scale.set(r, 1, r); return q; }
  function mysteryModel() { const g = new THREE.Group(), m = { g }, c = group(g, 0, .7, 0); box(c, 0x8a3ff0, 1.3, 1.3, 1.3); for (const x of [-1, 1]) for (const z of [-1, 1]) box(c, 0x5a1fb0, .2, 1.4, .2, x * .6, 0, z * .6); for (let k = 0; k < 4; k++) { const q = group(c); q.rotation.y = k * Math.PI / 2; for (const [x, y, a, b] of [[0, .4, .5, .14], [.2, .25, .14, .34], [.05, .08, .4, .14], [-.07, -.08, .14, .22], [-.07, -.36, .16, .16]]) box(q, C.yellow, a, b, .06, x, y, .66); } m.box = c;
    m.chute = group(g, 0, 3.6, 0); for (let i = 0; i < 4; i++) box(m.chute, i % 2 ? C.white : 0x8a3ff0, .75, .35, 2.4, (i - 1.5) * .75, i % 3 ? .2 : -.12, 0); for (const x of [-1, 1]) for (const z of [-1, 1]) { const s = box(m.chute, C.ink, .04, 2.5, .04, x * .85, -1.2, z * .7); s.rotation.set(z * .22, 0, -x * .3); } return m; }
  function peelModel() { const g = new THREE.Group(); box(g, 0xffd23f, .3, .3, .3, 0, .22, 0); box(g, 0x6b4a1e, .12, .16, .12, 0, .42, 0); for (let i = 0; i < 4; i++) { const q = group(g); q.rotation.y = i * Math.PI / 2 + .4; const a = box(q, 0xffd23f, .26, .1, .62, 0, .16, .36); a.rotation.x = .3; box(q, 0xfff1b8, .2, .03, .5, 0, .23, .36).rotation.x = .3; } g.scale.setScalar(1.35); return { g }; }
  function chickenModel(f) { const g = new THREE.Group(), m = { g }; m.body = group(g, 0, .62, 0); const b = m.body; box(b, C.white, .62, .55, .82); box(b, 0xe6ebf3, .4, .36, .3, 0, .2, -.5).rotation.x = .5; m.wings = [-1, 1].map(s => { const q = group(b, s * .33, .14, 0); box(q, 0xe6ebf3, .1, .34, .5, s * .04, -.12, 0); return q; }); m.head = group(b, 0, .42, .36); box(m.head, C.white, .4, .5, .38); box(m.head, 0xe5344a, .1, .22, .34, 0, .33, 0); box(m.head, 0xff9a1f, .18, .12, .22, 0, 0, .28); box(m.head, 0xe5344a, .1, .16, .08, 0, -.13, .22); for (const s of [-1, 1]) { box(m.head, C.ink, .08, .1, .04, s * .12, .08, .2); const w_ = box(m.head, C.ink, .16, .05, .05, s * .12, .17, .2); w_.rotation.z = s * .5; } if (f?.team) box(b, TEAM[f.team].main, .66, .12, .3, 0, .06, .22);
    m.feet = [-1, 1].map(s => { const q = group(g, s * .16, .38, 0); box(q, 0xff9a1f, .09, .36, .09, 0, -.18, 0); box(q, 0xff9a1f, .2, .06, .28, 0, -.35, .07); return q; }); g.scale.setScalar(1.25); return m; }
  function handModel(team) { const g = new THREE.Group(), skin = C.face; box(g, skin, 3.6, 3.4, 1.1, 0, 0, 0); for (let i = 0; i < 4; i++) box(g, skin, .8, [2.4, 2.9, 2.7, 2][i], .95, -1.38 + i * .92, 1.7 + [1.2, 1.45, 1.35, 1][i], 0); const t = box(g, skin, .95, 2.3, 1, -2.35, .5, 0); t.rotation.z = .7; box(g, C.white, 3.1, .7, 1.4, 0, -1.9, 0); box(g, TEAM[team].main, 2.9, 2.6, 1.3, 0, -3.4, 0); return g; }
  function ufoModel() { const g = new THREE.Group(), m = { g }, disc = m.disc = group(g); const ring = (a, b, h, y, c) => { const q = new THREE.Mesh(new THREE.CylinderGeometry(a, b, h, 14), mat(c)); q.position.y = y; q.castShadow = true; disc.add(q); return q; }; ring(1.9, 3.4, .7, .35, 0xb9c6d6); ring(3.4, 2.2, .6, -.3, 0x7d8ea6); ring(1.3, 1.7, 1.1, 1.1, 0x5fe3c0); ring(.7, 1.3, .4, 1.8, 0x8ff5da); m.lamps = Array.from({ length: 8 }, (_, i) => { const a = i / 8 * 6.283; return box(disc, C.yellow, .4, .3, .4, Math.sin(a) * 3.1, 0, Math.cos(a) * 3.1); });
    m.ray = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 3.2, 10.5, 20, 1, true), veil(0x8dffd8, .32)); m.ray.position.y = -5.4; g.add(m.ray); m.spot = new THREE.Mesh(new THREE.CircleGeometry(3.2, 28).rotateX(-Math.PI / 2), veil(0x8dffd8, .35)); g.add(m.spot); return m; }
  function twisterModel() { const g = new THREE.Group(), m = { g, rings: [] }; for (let i = 0; i < 9; i++) { const q = new THREE.Mesh(new THREE.CylinderGeometry(.75 + i * .42, .5 + i * .38, 1.15, 9, 1, true), windy[i % 3]); q.position.y = .6 + i * 1.02; g.add(q); m.rings.push(q); } m.bits = Array.from({ length: 9 }, (_, i) => box(g, [C.teal, C.red, 0x8a5a2b][i % 3], .4, .4, .4)); m.mark = new THREE.Mesh(ringGeo, veil(C.white, .5)); m.mark.scale.set(5.5, 1, 5.5); m.mark.position.y = .3; g.add(m.mark); return m; }
  const fxModel = f => f.kind === 'mystery' ? mysteryModel() : f.kind === 'peel' ? peelModel() : f.kind === 'chicken' ? chickenModel(f) : f.kind === 'tornado' ? twisterModel() : f.kind === 'ufo' ? ufoModel() : f.kind === 'hand' ? (() => { const g = new THREE.Group(), m = { g }; m.mark = spotMark(g, f.r); m.hand = handModel(f.team || 1); g.add(m.hand); return m; })() : (() => { const g = new THREE.Group(), m = { g }; m.mark = spotMark(g, f.r); m.cloud = group(g, 0, 17, 0); for (let i = 0; i < 9; i++) box(m.cloud, i % 2 ? 0x6b7488 : 0x8a93a6, 3.4, 1.6, 3.4, Math.sin(i * 2.4) * (i % 3) * 2.2, (i % 2) * .7, Math.cos(i * 2.4) * (i % 3) * 2.2); return m; })();
  const DAY = new THREE.Color(0xa9e2e6), NIGHT = new THREE.Color(0x2a2358); let dusk = 0, stars_ = null;
  function drawChaos(dt) {
    dusk += ((w.moon > w.t ? 1 : 0) - dusk) * Math.min(1, dt * 2.5); if (dusk < .004) dusk = 0; scene.background.copy(DAY).lerp(NIGHT, dusk); scene.fog.color.copy(scene.background); sun.intensity = .58 - dusk * .22;
    if (dusk && !stars_) { stars_ = group(scene); for (let i = 0; i < 90; i++) { const a = i * 2.4, h = .08 + (i * 37 % 90) / 100; const q = new THREE.Mesh(unitBox, glow); q.scale.setScalar(.5 + i % 3 * .3); q.position.set(Math.cos(a) * 95, h * 90, Math.sin(a) * 95); stars_.add(q); } } if (stars_) stars_.visible = dusk > .3;
    if (w.moon > w.t && Math.random() < dt * 20) { const a = Math.random() * 6.28, d = Math.random() * 18; puff(Math.sin(a) * d, .3, Math.cos(a) * d, 0xc9b8ff, 1, 3); }
    sync(w.fx || [], fxModel, (f, m) => {
      m.age += dt; m.g.position.set(f.x, f.y || 0, f.z);
      if (f.kind === 'mystery') { m.chute.visible = f.y > .2; m.box.rotation.y = f.y > .2 ? Math.sin(f.age * 3) * .3 : Math.sin(w.t * 1.4) * .15; const q = f.y > .2 ? 0 : Math.max(0, Math.sin(w.t * 5)) * .07; m.box.scale.set(1 + q, 1 - q, 1 + q); if (f.t < 6) m.g.visible = Math.sin(f.t * 14) > -.4; if (Math.random() < dt * 4) puff(f.x, f.y + 1.6, f.z, C.yellow, 1, 2); }
      else if (f.kind === 'peel') { m.g.rotation.y = f.turn + (f.y > 0 ? f.age * 9 : 0); m.g.rotation.x = f.y > 0 ? f.age * 7 : 0; if (f.t < 4) m.g.visible = Math.sin(f.t * 14) > -.4; }
      else if (f.kind === 'chicken') { m.g.rotation.y = f.yaw; const s = Math.sin(f.run * 4); m.feet.forEach((q, i) => { q.rotation.x = s * (i ? .9 : -.9); }); m.body.position.y = .62 + Math.abs(s) * .1; m.head.rotation.x = f.peck > .3 ? 1 : Math.sin(f.run * 8) * .2; m.wings.forEach((q, i) => { q.rotation.z = (i ? 1 : -1) * (.2 + Math.abs(Math.sin(w.t * 22)) * (f.y > .1 || f.turned ? 1.3 : .35)); }); if (Math.random() < dt * 5) puff(f.x, f.y + .8, f.z, C.white, 1, 1.5); }
      else if (f.kind === 'hand') { const sx = Math.sin(f.dir), sz = Math.cos(f.dir), k = (f.age - .8) / .5, d = k < 0 ? -22 : k < 1 ? -22 + 22 * k * k : Math.min(26, (k - 1) * 40), y = k < 1 ? 4.2 + (1 - Math.max(0, k)) * 24 : 4.2 + (k - 1) * 7; m.mark.visible = f.age < 1.35; m.mark.scale.set(f.r, 1, f.r); m.mark.children[1].material.opacity = Math.sin(f.age * 22) > -.2 ? .95 : .35; m.hand.visible = f.age > .8; m.hand.position.set(sx * d, y, sz * d); m.hand.rotation.set(0, f.dir, 0); m.hand.scale.setScalar(1.35); }
      else if (f.kind === 'rain') { m.mark.visible = f.left > 0; m.mark.children[1].material.opacity = Math.sin(f.age * 14) > 0 ? .8 : .35; const q = Math.min(1, f.age * 2, Math.max(.01, f.t)); m.cloud.scale.setScalar(q); m.cloud.position.x = Math.sin(f.age * 2) * .5; }
      else if (f.kind === 'tornado') { const q = Math.min(1, f.age * 1.3, Math.max(.01, f.t)); m.g.scale.set(q, q, q); m.rings.forEach((r, i) => { r.rotation.y -= dt * (13 - i * .8); r.position.x = Math.sin(f.age * 5 - i * .55) * .13 * i; r.position.z = Math.cos(f.age * 4.2 - i * .5) * .13 * i; }); m.bits.forEach((o, i) => { const h = (f.age * .5 + i / 9) % 1, a = -f.age * 7 + i * 2.1; o.position.set(Math.sin(a) * (1.2 + h * 4), h * 9, Math.cos(a) * (1.2 + h * 4)); o.rotation.set(a, a * 1.3, 0); }); if (Math.random() < dt * 34) { const a = Math.random() * 6.28, d = 1 + Math.random() * 3.6; puff(f.x + Math.sin(a) * d, .3, f.z + Math.cos(a) * d, C.rockTop, 1, 5); } const c = Math.hypot(cam.position.x - f.x, cam.position.z - f.z); if (view === 'cockpit' && c < 9) shake(.2); if (!(w.t - windAt < .33 && w.t >= windAt)) { windAt = w.t; chaosSound('wind'); } }
      else if (f.kind === 'ufo') { m.disc.rotation.y += dt * 2.4; m.disc.rotation.z = Math.sin(f.age * 3) * .07; const on = f.state === 'beam' || f.state === 'carry', gy = (f.y || 0); m.ray.visible = m.spot.visible = on; m.ray.material.opacity = .28 + Math.sin(f.age * 18) * .07; m.spot.position.y = -gy + .4; m.lamps.forEach((l, i) => { l.material = Math.floor(f.age * 9 + i) % 2 ? glow : mat(0xe5344a); }); if (!(w.t - windAt < .3 && w.t >= windAt)) { windAt = w.t; chaosSound('hum'); } if (on && Math.random() < dt * 24) { const a = Math.random() * 6.28, d = Math.random() * 3; puff(f.x + Math.sin(a) * d, .4, f.z + Math.cos(a) * d, 0x8dffd8, 1, 4); } }
    });
  }
  let windAt = -9;
  function streakPhoto(id) {
    if (id === 'mystery') { const m = mysteryModel(); m.g.remove(m.chute); return m.g; } if (id === 'banana') return peelModel().g; if (id === 'chicken') return chickenModel().g; if (id === 'hand') return handModel(1); if (id === 'tornado') { const m = twisterModel(); m.g.remove(m.mark); m.bits.forEach((o, i) => { const a = i * 2.1; o.position.set(Math.sin(a) * (1.2 + i * .4), 1 + i, Math.cos(a) * (1.2 + i * .4)); }); return m.g; }
    if (id === 'ufo') { const m = ufoModel(); m.g.remove(m.spot); m.ray.scale.y = .4; m.ray.position.y = -3; m.ray.material.opacity = .6; return m.g; }
    const g = new THREE.Group(); if (id === 'rain') { for (let i = 0; i < 7; i++) box(g, i % 2 ? 0x6b7488 : 0x8a93a6, 2, 1, 1.8, (i - 3) * .7, 3 + (i % 2) * .5, (i % 3 - 1) * .5); for (const [x, y] of [[-1.6, .9], [0, -.4], [1.6, 1]]) { const b = blockModel('boom'), q = b.g || b; q.position.set(x, y, 0); q.rotation.set(.3 + x, x, .3); g.add(q); } return g; }
    if (id === 'giant') { const a = crew({ team: 1, kind: 'guy' }).g, b = crew({ team: 2, kind: 'guy' }).g; a.scale.setScalar(2.4); b.position.set(2.1, 0, 1.4); b.rotation.y = -2.2; g.add(a, b); return g; }
    const a = crew({ team: 1, kind: 'guy' }).g, b = blockModel('plain'), q = b.g || b; a.position.set(0, 1.2, 0); a.rotation.z = .35; q.position.set(1.7, .6, .3); q.rotation.set(.5, .3, .6); const moon = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 9), mat(0xd9d2f5)); moon.scale.set(2.6, .5, 2.6); moon.position.y = -.3; g.add(a, q, moon); return g;
  }
  let frameNo = 0;
  function drawWorld(dt) {
    frameNo++; for (const m of ropes) m.visible = false; ropeNext = 0; for (const t of tugs) if ((t.t -= dt) > 0) { const k = 1 - t.t / .28, a = grip(t.by, t.tx, t.ty, t.tz); rope(a.x, a.y, a.z, t.x + (t.tx - t.x) * k * .7, t.y, t.z + (t.tz - t.z) * k * .7, t.big); } while (tugs.length && tugs[0].t <= 0) tugs.shift();
    const wear = Locker.state.wear, meId = Sim.me(w, ME)?.id, outfits = new Map(Net.role ? Net.people.map(q => [w.players[q.pid], q.pid === ME ? wear : q.wear]) : [[meId, wear]]), look = JSON.stringify([...outfits].map(([i, o]) => [i, o.hat, o.face]));
    if (look !== dressed) { for (const i of [...dressedId, ...outfits.keys()]) { const m = live.get(i); if (m) { scene.remove(m.g); live.delete(i); } } dressed = look; dressedId = [...outfits.keys()]; }     // players wear their own things, whichever character they are right now
    drawChaos(dt); drawRing(dt); sync(w.units, u => { const m = ({ tank, mech, jeep, magnet }[u.kind] || crew)(u); const o = outfits.get(u.id); return o && m.hat ? dress(m, TEAM[u.team], o) : m; }, (u, m) => {
      m.age += dt; m.g.visible = !u.riding && !(u.safe > w.t && Math.sin(w.t * 26) > .3); m.g.position.set(u.x, u.y, u.z); m.g.rotation.y = u.yaw; const air = u.y > .05 && Math.abs(u.vy) > .5; m.punch = Math.max(0, (m.punch || 0) - dt * 4.5); m.top.rotation.set(0, u.aim - u.yaw, 0);
      const pop = Math.min(1, m.age * 4); m.g.scale.setScalar(u.kind === 'guy' ? 1 : pop + Math.sin(pop * Math.PI) * .35);
      const moving = u.walked !== m.walked && !air, big = u.kind === 'mech', ph = u.walked * (big ? 1.5 : 2.6);
      m.swing = (m.swing || 0) + ((moving ? 1 : 0) - (m.swing || 0)) * Math.min(1, dt * 12);
      if (big && moving && Math.floor(ph / Math.PI) !== m.foot) { m.foot = Math.floor(ph / Math.PI); shake(.16); puff(u.x, .2, u.z, C.rockTop, 6, 3); sound('step'); }
      m.walked = u.walked; m.kick = Math.max(0, (m.kick || 0) - dt * 7);
      const jab = Math.sin(m.punch * Math.PI);
      m.legs?.forEach((l, i) => { l.rotation.x = air ? (i ? .7 : -.5) : Math.sin(ph + i * Math.PI) * (big ? .5 : .8) * m.swing; });
      if (!m.legs) m.g.position.addScaledVector(spot.set(Math.sin(u.yaw), 0, Math.cos(u.yaw)), jab * .6);
      if (!Sim.KINDS[u.kind].wheels) m.top.position.y = (big ? 2.2 : .42) + Math.abs(Math.sin(ph)) * (big ? .16 : .1) * m.swing;
      if (m.reel > 0) {                                        // squash on contact, head whips round, body leans back as it slides
        m.reel = Math.max(0, m.reel - dt * 1.5); const q = Math.max(0, m.reel - .75) * 1.6;
        if (!Sim.KINDS[u.kind].ride) { m.g.scale.set(1 + q, 1 - q * .7, 1 + q); m.g.rotation.x = -Math.min(.5, m.reel * .7); m.head.rotation.y = Math.sin(m.reel * 14) * m.reel * 1.3; }
        if (Math.hypot(u.kx, u.kz) > 2) puff(u.x, u.y + .1, u.z, C.rockTop, 1, 2.2);
      } else if (m.head) { m.g.rotation.x = 0; m.head.rotation.y = 0; }
      if (m.ouch > 0) {                                        // shot: upper body snaps away from the hit, legs keep running
        m.ouch = Math.max(0, m.ouch - dt * (m.ouchBig ? 2.6 : 4.5)); const a = m.ouchDir - u.yaw, f = m.ouch * m.ouch, k = f * (m.ouchBig ? 1 : .62) * (Sim.KINDS[u.kind].ride ? .3 : 1);
        m.top.quaternion.premultiply(tilt.setFromAxisAngle(axis.set(Math.cos(a), 0, -Math.sin(a)), k)); m.top.scale.set(1 + f * .14, 1 - f * .12, 1 + f * .14);
        if (m.head) m.head.rotation.x = -f * .5 * Math.cos(a);
        if (m.ouchBig && Math.hypot(u.kx, u.kz) > 3) puff(u.x, u.y + .2, u.z, C.rockTop, 1, 1.6);   // dust trail while thrown
      } else if (m.ouch === 0) { m.ouch = -1; m.top.scale.set(1, 1, 1); if (m.head) m.head.rotation.x = 0; }
      if (big) { m.top.rotation.z += u.stun > 0 ? Math.sin(w.t * 9) * .16 : 0; if (u.stun > 0 && Math.random() < dt * 14) puff(u.x + Math.sin(w.t * 6) * 1.2, u.y + 4.4, u.z + Math.cos(w.t * 6) * 1.2, C.yellow, 1, 1.4); }
      m.grow = (m.grow || 1) + ((u.big ? 3 : 1) - (m.grow || 1)) * Math.min(1, dt * 7); if (m.grow > 1.01) { m.g.scale.multiplyScalar(m.grow); const f = Math.floor(ph * .5 / Math.PI); if (moving && f !== m.foot) { m.foot = f; shake(.2); puff(u.x, .2, u.z, C.rockTop, 8, 4); sound('step'); } }
      if (m.flash > 0 && (m.flash -= dt) <= 0) paint(m, false);
      if (m.gun) m.gun.position.z = (m.gunZ ?? .6) - m.kick * (m.gunZ !== undefined ? .2 : .5); m.wheels?.forEach(q => { q.rotation.x = u.walked * 2.3; });
      if (u.burn > w.t && !u.riding && Math.random() < dt * 40) puff(u.x + (Math.random() - .5) * .7, u.y + .5 + Math.random() * 1.5, u.z + (Math.random() - .5) * .7, Math.random() < .5 ? 0xff8a2a : C.yellow, 1, 2);
      if (big) m.arms.forEach((a, i) => { a.position.z = (u.shots % 2 === i ? -m.kick * .35 : 0) + (u.swings % 2 === i ? jab * 1.3 : 0); });
      if (m.spin) m.spin.rotation.y += dt * (calm ? 0 : 4 + 14 * m.swing);
      if (m.hand) {
        const skin = outfits.has(u.id) ? outfits.get(u.id).paint : u.team === my ? wear.paint : '', held = u.gun && u.gun + '|' + (skin || ''); if (m.held !== held) { m.hand.clear(); if (u.gun) m.hand.add(gunModel(u.gun, skin)); m.held = held; }
        if (m.carry !== u.carry) { m.load.clear(); if (u.carry) m.load.add(blockModel(u.carry)); m.carry = u.carry; }
        m.hand.visible = !u.carry; m.hand.position.z = .5 - m.kick * .2; m.arms.forEach((a, i) => { a.rotation.x = u.carry ? -2.4 : u.stun > 0 ? -1.2 : 0; a.position.z = i ? 0 : jab * .55; a.rotation.y = i ? 0 : jab * .9 - (1 - m.punch) * jab * 2.2; a.scale.set(i ? 1 : 1 + jab * .5, 1, i ? 1 : 1 + jab * .7); }); m.top.rotation.y += Math.sin((1 - m.punch) * Math.PI * 1.5) * jab * .9; m.top.rotation.z = u.stun > 0 ? Math.sin(w.t * 30) * .12 : 0;
      }
    });
    sync(w.blocks, b => blockModel(b.type), (b, m) => { m.g.position.set(b.x, b.y, b.z); m.jolt = Math.max(0, (m.jolt || 0) - dt * 9); m.g.scale.setScalar(1 - m.jolt * .1);
      if (b.y > .7) { const v = Math.min(14, Math.hypot(b.vx, b.vz)); m.g.rotation.y += dt * 2; m.g.rotation.x += dt * v * .9; } else m.g.rotation.x *= Math.max(0, 1 - dt * 16);
      if (b.hp < 2 && !m.cracked) { m.cracked = true; for (const [x, y, z, a] of [[.1, .1, .61, .6], [-.2, -.15, .61, -.7], [.25, -.3, .61, .9]]) for (let k = 0; k < 4; k++) { const q = group(m.g); q.rotation.y = k * Math.PI / 2; box(q, C.white, .09, .62, .03, x, y, z).rotation.z = a; } } });
    sync(w.targets.filter(t => t.hq), hqModel, (t, m) => {
      m.g.position.set(t.x, 0, t.z); m.g.rotation.y = Math.atan2(-t.x, -t.z); m.top.rotation.y = 0; const left = t.hp / t.max, hit = Math.max(0, .14 - (w.t - (t.hit ?? -9))) * 6; m.flag.rotation.y = Math.sin(w.t * 2.2) * .35;
      m.top.position.x = Math.sin(w.t * 70) * hit * .1; m.top.rotation.z = (1 - left) * .05; m.cracks.forEach((c, i) => { c.visible = (1 - left) * 15 > i; }); m.fall = Math.min(1, (m.fall || 0) + (t.hp <= 0 ? dt * 1.1 : 0)); m.top.position.y = -m.fall * 5.6; m.top.rotation.x = m.fall * .16;
      if (left < .7 && Math.random() < dt * (1 - left) * 22) { const a = Math.random() * 6.28; puff(t.x + Math.sin(a) * 1.6, 2.5 + Math.random() * 2, t.z + Math.cos(a) * 1.6, left < .35 && Math.random() < .5 ? 0xff8a2a : 0x57505e, 1, 2.2); }
    });
    sync(w.targets.filter(t => !t.hq), t => target(t.big), (t, m) => { m.g.position.set(t.x, 0, t.z); m.up = (m.up ?? 1) + ((t.hp > 0 ? 1 : 0) - (m.up ?? 1)) * Math.min(1, dt * 14); m.g.scale.set(1, Math.max(.02, m.up), 1);
      const h = Math.max(0, .18 - (w.t - (t.hit ?? -9))) * 3; m.g.rotation.x = Math.sin(w.t * 60) * h * .5; m.top.rotation.y = Math.sin(w.t * .8 + t.id) * .3; });
    sync(w.bombs, () => bombModel(), (b, m) => { m.g.position.set(b.x, b.y, b.z); m.ball.rotation.x += dt * Math.hypot(b.vx, b.vz) * 1.6; m.ball.rotation.y = Math.atan2(b.vx, b.vz);
      const rate = b.fuse < .5 ? 26 : 11, on = Math.sin(b.fuse * rate) > 0; m.lamp.material = on ? hot : mat(C.red); m.ball.scale.setScalar(b.fuse < .5 && on ? 1.25 : 1);
      m.ring.position.y = -b.y + .16; m.ring.scale.setScalar(b.blast); m.ring.material.opacity = b.fuse < .5 && on ? .95 : .5; });
    sync(w.pickups, p => p.med ? medModel() : p.ammo ? ammoModel() : gunModel(p.gun), (p, m) => { const k = Math.min(1, p.age / .5); m.g.scale.setScalar(p.med ? 1.15 : p.ammo ? 1 : 1.5); m.g.position.set(p.x0 + (p.x - p.x0) * k, (p.ammo || p.med ? .6 : 1.1) + Math.sin(k * Math.PI) * (p.ammo || p.med ? 1.3 : 2.4) + Math.sin(w.t * 4) * .12, p.z0 + (p.z - p.z0) * k); m.g.rotation.y += dt * 3; });
    sync(w.shots, s => { const g = new THREE.Group(), n = s.blast; if (s.gun === 'nuke') { box(g, C.ink, .8, .8, 1.5); box(g, C.red, .7, .7, .5, 0, 0, .9); box(g, C.yellow, .86, .86, .24, 0, 0, .3); for (const q of [-1, 1]) { box(g, C.yellow, .1, .5, .5, q * .5, 0, -.7); box(g, C.yellow, .5, .1, .5, 0, q * .5, -.7); } return g; }
      if (s.burn) { const m = new THREE.Mesh(unitBox, flames[Math.floor(Math.random() * 3)]); m.rotation.set(Math.random() * 3, Math.random() * 3, 0); g.add(m); return { g, puffs: m, was: s.life }; }
      if (s.hook) { box(g, C.steel, .16, .16, .5); for (const x of [-1, 1]) { box(g, C.steel, .3, .12, .12, x * .16, 0, .22); box(g, C.steel, .12, .12, .3, x * .32, 0, .08); } if (s.hook > 1) g.scale.setScalar(1.7); return g; }
      const small = n && n < 2, m = new THREE.Mesh(unitBox, small ? hot : n ? mat(C.red) : glow); m.scale.set(n ? small ? .22 : .32 : .16, n ? small ? .22 : .32 : .16, n ? small ? .5 : .8 : .7); g.add(m); return g; }, (s, m) => { m.g.position.set(s.x, s.y, s.z); if (m.puffs) { m.puffs.scale.setScalar(.18 + .75 * (1 - s.life / m.was)); m.g.position.y += .1; } if (s.hook) { const v = live.get(s.by); if (v) grip(s.by, v.g.position.x, v.g.position.y + (Sim.unitOf(w, s.by)?.kind === 'magnet' ? 2 : 1.1), v.g.position.z), rope(ropeFrom.x, ropeFrom.y, ropeFrom.z, s.x, s.y + G(s.x, s.z), s.z, s.hook > 1); } m.g.rotation.order = 'YXZ'; m.g.rotation.y = Math.atan2(s.vx, s.vz); m.g.rotation.x = s.free ? -Math.atan2(s.vh, Math.hypot(s.vx, s.vz)) : 0; if (s.blast && (view !== 'cockpit' || Math.hypot(s.x - cam.position.x, s.z - cam.position.z) > 4)) puff(s.x, s.y, s.z, s.gun === 'nuke' ? C.yellow : C.white, s.gun === 'nuke' ? 3 : 1, .6); });
    for (const [k, m] of live) if (m.seen !== frameNo) { scene.remove(m.g); live.delete(k); }
    w.pads.forEach((p, n) => { const list = padModels[n];
      p.cells.forEach((t, i) => { let m = list[i];
        if (!t) { if (m) { stage.remove(m.g); list[i] = null; } return; }
        if (!m) { m = list[i] = { g: blockModel(t), age: 0 }; stage.add(m.g); } m.age += dt;
        const k = Math.min(1, m.age * 6), q = Math.max(0, 1 - Math.abs(m.age - .22) * 9) * .22, [x, z] = Sim.colAt(p, i % 4);
        m.g.scale.set(1 + q, 1 - q, 1 + q); m.g.position.set(x, G(p.x, p.z) + .8 + (i > 3 ? 1.2 : 0) + (1 - k) * 1.8 - q * .5, z); }); });
    for (const k of rackAt) { k.g.visible = w.game === 'gold'; const n = w.game === 'gold' ? w.score[k.t] : 0; while (k.held.length > n) k.g.remove(k.held.pop().g); while (k.held.length < n) { const i = k.held.length, m = { g: blockModel('gold'), age: 0, i }; k.g.add(m.g); k.held.push(m); }
      for (const m of k.held) { m.age += dt; const q = Math.min(1, m.age * 4), [x, y, z] = [[-.62, 0, -.62], [.62, 0, -.62], [-.62, 0, .62], [.62, 0, .62], [0, 1, 0]][m.i] || [0, 2, 0]; m.g.scale.setScalar(.92); m.g.position.set(x, .8 + y * 1.1 + (1 - q) * 3, z); } }
    const gold = Sim.goldNow(w); beam.visible = !!gold; if (gold) { const y = gold.loose ? gold.loose.y : gold.by.y + 2.4; beam.position.set(gold.x, G(gold.x, gold.z) + y + 13.6, gold.z); beam.material.opacity = .26 + Math.sin(w.t * 5) * .1; beam.rotation.y = w.t; if (Math.random() < dt * 9) puff(gold.x, y + .6, gold.z, 0xffe27a, 1, 1.6); }
    // where the block you hold will land, or which one you would take back
    const u = Sim.me(w, ME), t = watching || Sim.isDead(w, u) ? null : Sim.useTarget(w, u); ghost.visible = !!t && (t.what === 'place' || t.what === 'take') && t.cell >= 0;
    if (ghost.visible) { const [x, z] = Sim.colAt(t.pad, t.cell % 4), on = t.what === 'place'; ghost.position.set(x, G(t.pad.x, t.pad.z) + .82 + (t.cell > 3 ? 1.2 : 0), z); ghost.scale.setScalar(on ? 1.02 + Math.sin(w.t * 7) * .04 : 1.08); ghostFill.visible = on; ghostEdge.material.color.set(on ? C.white : C.yellow); }
  }
  // aim assist on screen: an arc for its reach, a ring under what it has caught
  const flat = (geo, c, o) => { const m = new THREE.Mesh(geo.rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, side: THREE.DoubleSide, depthWrite: false })); m.visible = false; scene.add(m); return m; };
  const reach = flat(new THREE.RingGeometry(.975, 1, 28, 1, Math.PI / 2 - Sim.CATCH, Sim.CATCH * 2), C.white, .75), caught = flat(new THREE.RingGeometry(1.1, 1.4, 4, 1), C.yellow, 1);
  const drop = (() => { const g = []; for (let i = 0; i < 8; i++) g.push(new THREE.RingGeometry(.9, 1, 6, 1, i * Math.PI / 4, Math.PI / 6)); const pos = [], ix = []; for (const q of g) { const o = pos.length / 3; pos.push(...q.attributes.position.array); ix.push(...[...q.index.array].map(v => v + o)); } const G_ = new THREE.BufferGeometry(); G_.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); G_.setIndex(ix); return flat(G_, C.white, .85); })();
  const slash = flat(new THREE.RingGeometry(.35, 1, 20, 1, Math.PI / 2 - 1.1, 2.2), C.white, .6); let slashLife = 0;
  const up = new THREE.Vector3(0, 1, 0), slope = new THREE.Vector3(), lean = new THREE.Quaternion(), turn = new THREE.Quaternion();
  function lay(m, x, z, h, yaw = 0) { slope.set(G(x - .5, z) - G(x + .5, z), 1, G(x, z - .5) - G(x, z + .5)).normalize(); m.position.set(x, G(x, z) + h, z); m.quaternion.copy(lean.setFromUnitVectors(up, slope)).multiply(turn.setFromAxisAngle(up, yaw)); }
  function drawAim(b, dt) {
    slashLife = Math.max(0, slashLife - dt * 6); slash.visible = slashLife > 0; slash.material.opacity = slashLife * .6; slash.position.set(b.x, G(b.x, b.z) + b.y + .5, b.z);
    const gun = Sim.GUNS[b.gun], t = b.lock && Sim.foes(w, b.team, true).find(t => t.id === b.lock), on = isTouch() && view === 'overhead' && gun && !b.carry && !watching && !Sim.isDead(w, b);
    reach.visible = !!on; caught.visible = !!(on && t && t.hp > 0);
    if (on) { lay(reach, b.x, b.z, b.y + .14, b.yaw); reach.scale.setScalar(gun.lock); }
    // where the hook will come down, and how much it takes with it
    const cast = gun?.hook && b.ammo > 0 && !b.carry && !watching && !picking && !w.over && !Sim.isDead(w, Sim.me(w, ME)); drop.visible = false;
    if (cast) {
      let p = null; if (view === 'cockpit') { if (gun.tow) { const P = eye.mark(b); p = [P[0], P[2]]; } } else if (isTouch()) { const q = gun.tow && Sim.towAt(w, b); p = q && [q.x, q.z]; } else if (mouseSeen) { const a = cameras.overhead.aim(b); p = [b.x + a[0], b.z + a[1]]; }
      if (p) { const dx = p[0] - b.x, dz = p[1] - b.z, n = Math.hypot(dx, dz) || 1, far = gun.range + Sim.KINDS[b.kind].muzzle[2], reachable = Math.min(1, far / n); let k = reachable, shut = false; for (let t = 1.6; t < n * k; t += .3) { const x = b.x + dx / n * t, z = b.z + dz / n * t, y = b.y + Math.max(.7, Sim.KINDS[b.kind].muzzle[1] - t * .045); if (Sim.mapOf(w).rocks.some(r => Math.hypot(r[0] - x, r[1] - z) < r[2] && y < Sim.topOf(w, r, x, z))) { k = t / n; shut = true; break; } }      // a rock in the way: that is as far as it gets
        drop.visible = n > 2.2 && !(shut && view === 'cockpit'); lay(drop, b.x + dx * k, b.z + dz * k, .2, w.t); drop.scale.setScalar(shut ? 1 : gun.tow ? gun.hook : gun.hook > 1 ? gun.hook : .9); drop.material.color.set(shut ? 0xe5344a : k < 1 ? 0xffd23f : 0xffffff); drop.material.opacity = b.cool > 0 ? .3 : .85; }
    }
    if (caught.visible) { lay(caught, t.x, t.z, .16, w.t * 2); caught.scale.setScalar(t.hq ? 2.6 : Sim.person(t) ? .9 : 1.7); }
  }
  const shells = [], nums = [], shellRing = new THREE.RingGeometry(.95, 1, 44).rotateX(-Math.PI / 2);
  function drawTicking() {
    const list = Sim.ticking(w);
    while (shells.length < list.length) { const m = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ color: C.white, transparent: true, depthWrite: false })), q = new THREE.Mesh(shellRing, new THREE.MeshBasicMaterial({ color: C.red, transparent: true, depthWrite: false })), el = document.createElement('div'); el.className = 'tick'; scene.add(m, q); $('tags').append(el); shells.push({ m, q }); nums.push(el); }
    shells.forEach(({ m, q }, i) => { const c = list[i], el = nums[i]; m.visible = q.visible = !!c; el.hidden = !c; if (!c) return;
      const f = Math.max(0, c.b.fuse), beat = .5 + .5 * Math.cos((3 - f) * (3 - f) * 6 + (3 - f) * 8);
      const gy = G(c.x, c.z); m.position.set(c.x, gy + c.y, c.z); m.scale.setScalar(1.24 + beat * .22); m.material.opacity = beat * .75; lay(q, c.x, c.z, .2); q.scale.setScalar(Sim.HOT.blast); q.material.opacity = .4 + beat * .5;
      const s = String(Math.ceil(f) || 1); if (el.textContent !== s) el.textContent = s; spot.set(c.x, gy + c.y + 1.1, c.z).project(cam);
      el.style.transform = `translate(${(spot.x + 1) / 2 * innerWidth}px,${(1 - spot.y) / 2 * innerHeight}px) translate(-50%,-100%) scale(${1 + (1 - (f % 1 || 1)) * -.3 + .3})`; });
  }
  const glow = new THREE.MeshBasicMaterial({ color: 0xfff3a8 });

  /* ---------- dust and debris ---------- */
  const N = 420, dust = new THREE.InstancedMesh(unitBox, new THREE.MeshLambertMaterial(), N), bits = Array.from({ length: N }, () => ({ life: 0 })), dummy = new THREE.Object3D(), col = new THREE.Color();
  dust.frustumCulled = false; for (let i = 0; i < N; i++) dust.setColorAt(i, col.set(C.white)); scene.add(dust);
  let nextBit = 0, shakeAmt = 0;
  const shake = a => { if (!calm) shakeAmt = Math.min(.7, Math.max(shakeAmt, a)); };
  function puff(x, y, z, c, n, v) { for (let i = 0; i < n; i++) { const b = bits[nextBit], a = Math.random() * 6.28, s = v * (.4 + Math.random()); Object.assign(b, { x, y, z, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: s * (.5 + Math.random()), life: 1, size: .12 + Math.random() * .22 * Math.min(1.6, v / 4 + .5) }); dust.setColorAt(nextBit, col.set(c)); nextBit = (nextBit + 1) % N; } dust.instanceColor.needsUpdate = true; }
  function drawDust(dt) { bits.forEach((b, i) => { if (b.life > 0) { b.life -= dt * 1.7; b.vy -= 14 * dt; b.x += b.vx * dt; b.y = Math.max(.1, b.y + b.vy * dt); b.z += b.vz * dt; } dummy.position.set(b.x || 0, b.life > 0 ? b.y + G(b.x, b.z) : -50, b.z || 0); dummy.scale.setScalar(b.life > 0 ? b.size * b.life * 1.4 : .0001); dummy.rotation.set(b.life * 5, b.life * 4, 0); dummy.updateMatrix(); dust.setMatrixAt(i, dummy.matrix); }); dust.instanceMatrix.needsUpdate = true; }

  /* ---------- sound ---------- */
  let ac, noise, muted = false; try { muted = localStorage.getItem('yard-mute') === '1'; } catch (e) {}
  const label = () => { $('mute').textContent = muted ? 'Sound off' : 'Sound on'; }; label();
  function wake() { if (!ac) try { ac = new AudioContext(); noise = ac.createBuffer(1, ac.sampleRate * .6, ac.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } catch (e) {} ac?.resume?.().catch(() => {}); }
  function tone(f, to, len, vol, type = 'square', at = 0) { const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(to, t + len); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + len); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + len); }
  function hiss(f, len, vol) { const t = ac.currentTime, s = ac.createBufferSource(), q = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; q.type = 'lowpass'; q.frequency.setValueAtTime(f, t); q.frequency.exponentialRampToValueAtTime(80, t + len); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + len); s.connect(q).connect(g).connect(ac.destination); s.start(t); s.stop(t + len); }
  let palm;
  function slapSound(vol = 1, n = 1) {
    if (muted || !ac || ac.state !== 'running') return;
    const t = ac.currentTime, rate = (.93 + Math.random() * .1) * (1 + (n - 1) * .1), out = ac.createGain(); out.gain.value = vol * .62; out.connect(ac.destination);
    if (!palm) {                                               // a hand on a cheek: near-instant onset, two flams, very fast decay
      const R = ac.sampleRate; palm = ac.createBuffer(1, R * .16, R); const d = palm.getChannelData(0);
      for (let i = 0; i < d.length; i++) { const s = i / R, f = s - .006; d[i] = (Math.random() * 2 - 1) * (Math.exp(-s * 95) + (f > 0 ? .8 * Math.exp(-f * 60) : 0)); }
    }
    const burst = (type, freq, q, g, at = 0) => { const s = ac.createBufferSource(), f = ac.createBiquadFilter(), a = ac.createGain(); s.buffer = palm; s.playbackRate.value = rate; f.type = type; f.frequency.value = freq; f.Q.value = q; a.gain.value = g; s.connect(f).connect(a).connect(out); s.start(t + at); };
    burst('bandpass', 1500, .7, 1.5); burst('highpass', 3200, .5, .55); burst('bandpass', 700, 1.2, 1.1);
    burst('bandpass', 1200, .8, .22, .07); burst('bandpass', 1000, .8, .1, .14);             // slap-back off the rocks
    const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(230 * rate, t); o.frequency.exponentialRampToValueAtTime(70, t + .09); g.gain.setValueAtTime(.55, t); g.gain.exponentialRampToValueAtTime(.0001, t + .12); o.connect(g).connect(out); o.start(t); o.stop(t + .13);
  }
  // hit marker: two tight, dry clicks that sit above every other sound; finishing something adds a bright ping
  let markAt = -1;
  function markSound(down) {
    if (muted || !ac || ac.state !== 'running') return;
    const t = ac.currentTime; if (!down && t - markAt < .055) return; markAt = t;
    const click = (at, f, v) => {
      const s = ac.createBufferSource(), q = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; q.type = 'bandpass'; q.frequency.value = f; q.Q.value = 2.2;
      g.gain.setValueAtTime(v, t + at); g.gain.exponentialRampToValueAtTime(.0001, t + at + .022); s.connect(q).connect(g).connect(ac.destination); s.start(t + at, .01, .03);
      const o = ac.createOscillator(), h = ac.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(f, t + at); o.frequency.exponentialRampToValueAtTime(f * .6, t + at + .02); h.gain.setValueAtTime(v * .3, t + at); h.gain.exponentialRampToValueAtTime(.0001, t + at + .025); o.connect(h).connect(ac.destination); o.start(t + at); o.stop(t + at + .03);
    };
    click(0, 2700, 1.25); click(.034, 3300, 1.15);
    if (down) { click(.075, 4200, 1.1); tone(1980, 1960, .16, .07, 'triangle', .075); }
  }
  function sound(k, n = 1) { if (muted || !ac || ac.state !== 'running') return;
    ({ grab: () => tone(260, 420, .08, .06), take: () => tone(260, 420, .08, .06), drop: () => tone(300, 160, .1, .06), place: () => { tone(220 * 2 ** (n * 2 / 12), 230 * 2 ** (n * 2 / 12), .16, .1, 'triangle'); hiss(500, .1, .25); },
      built: () => [0, 4, 7, 12].forEach((s, i) => tone(262 * 2 ** (s / 12), 264 * 2 ** (s / 12), .2, .07, 'square', i * .07)), disarm: () => { tone(1900, 1500, .3, .06, 'triangle', .05); tone(2500, 2100, .22, .04, 'triangle', .09); tone(600, 180, .3, .07, 'square', .05); }, flame: () => { hiss(700 + Math.random() * 300, .14, .22); }, sniper: () => { hiss(4200, .07, .8); hiss(900, .4, .4); tone(420, 60, .22, .2, 'sawtooth'); }, hook: () => { tone(320, 900, .12, .09, 'triangle'); hiss(2600, .1, .25); }, yank: () => { tone(700, 160, .16, .12, 'triangle'); hiss(1200, .08, .35); }, magnetgun: () => { tone(90, 260, .3, .13, 'sawtooth'); tone(180, 520, .3, .06, 'sine'); }, jeepgun: () => { hiss(2300, .06, .32); tone(300, 110, .07, .09, 'square'); }, shotgun: () => { hiss(1900, .26, .75); hiss(500, .3, .5); tone(150, 45, .16, .22, 'sine'); }, grenade: () => { tone(190, 520, .11, .16, 'sine'); hiss(700, .12, .45); }, lit: () => { hiss(3200, .5, .3); tone(880, 890, .1, .09, 'square'); tone(880, 890, .1, .09, 'square', .14); }, beep: () => { const f = n === 1 ? 1320 : 1040; tone(f, f, .11, .1, 'square'); if (n === 1) tone(f, f, .1, .1, 'square', .2); }, toss: () => tone(240, 560, .16, .08, 'triangle'), nuke: () => { hiss(500, .7, .8); tone(90, 40, .6, .3, 'sine'); tone(1500, 420, 1.5, .06, 'sine', .15); }, hotbuilt: () => [0, 7, 12, 16, 19, 24].forEach((q, i) => tone(330 * 2 ** (q / 12), 334 * 2 ** (q / 12), .22, .06, 'sawtooth', i * .055)), tink: () => { tone(1700, 1300, .05, .05, 'triangle'); hiss(900, .04, .15); }, ouch: () => { const k = .92 + Math.random() * .16; hiss(1100, .07, .4); tone(150, 80, .08, .14, 'sine'); tone((n > 1 ? 430 : 560) * k, (n > 1 ? 190 : 330) * k, n > 1 ? .24 : .12, .07, 'triangle', .02); }, pickup: () => { tone(520, 780, .1, .07); }, enter: () => { tone(90, 220, .4, .1, 'sawtooth'); }, exit: () => tone(220, 90, .25, .08, 'sawtooth'),
      die: () => { tone(420, 90, .32, .1, 'square'); hiss(1600, .25, .4); }, lost: () => [12, 8, 5, 0].forEach((s, i) => tone(220 * 2 ** (s / 12), 218 * 2 ** (s / 12), .34, .09, 'square', i * .17)), hqhit: () => { hiss(420, .1 * n, .3); tone(130, 70, .09 * n, .13, 'sine'); }, alarm: () => [0, 1, 2].forEach(i => { tone(700, 700, .13, .08, 'square', i * .3); tone(520, 520, .13, .08, 'square', i * .3 + .15); }), hijack: () => { tone(180, 70, .16, .1, 'square'); [0, 5, 9, 12].forEach((q, i) => tone(330 * 2 ** (q / 12), 333 * 2 ** (q / 12), .13, .08, 'square', .12 + i * .07)); }, heal: () => [0, 4, 7].forEach((q, i) => tone(660 * 2 ** (q / 12), 664 * 2 ** (q / 12), .18, .07, 'sine', i * .08)), goldDrop: () => { tone(880, 1320, .3, .07, 'triangle'); tone(1320, 1760, .4, .06, 'triangle', .16); }, banked: () => [0, 5, 9, 12, 17].forEach((q, i) => tone(523 * 2 ** (q / 12), 525 * 2 ** (q / 12), .26, .08, 'triangle', i * .07)), theyBank: () => { tone(330, 300, .2, .08); tone(247, 220, .34, .08, 'square', .18); }, stolen: () => { tone(988, 980, .1, .08); tone(740, 730, .1, .08, 'square', .12); tone(988, 980, .1, .08, 'square', .24); }, won: () => [0, 4, 7, 12, 16, 19].forEach((s, i) => tone(330 * 2 ** (s / 12), 332 * 2 ** (s / 12), .3, .08, 'square', i * .1)), order: () => { tone(440, 445, .1, .07); tone(660, 665, .14, .07, 'square', .1); }, cancel: () => tone(440, 300, .14, .06), empty: () => tone(1100, 900, .03, .06), swing: () => hiss(1500, .1, .16), crack: () => { hiss(1800, .1, .4); tone(300, 180, .08, .07); }, thump: () => { hiss(600, .09, .35); tone(180, 90, .08, .08); }, knock: () => { tone(500, 140, .16, .1); hiss(900, .12, .4); }, jump: () => tone(240, 480, .12, .05, 'triangle'), land: () => hiss(300, .07, .18), ammo: () => { tone(620, 930, .08, .06); tone(930, 1240, .09, .06, 'square', .07); }, chip: () => { tone(420 + Math.random() * 120, 200, .05, .07, 'triangle'); hiss(2400, .04, .16); }, break: () => { hiss(2200, .22, .5); tone(600, 1100, .12, .06, 'square', .06); }, nope: () => tone(140, 110, .14, .07), blaster: () => tone(900, 220, .09, .045), minigun: () => hiss(2600, .06, .2), mechgun: () => { tone(420, 110, .08, .05, 'sawtooth'); hiss(1800, .07, .2); }, rocket: () => hiss(1600, .35, .35), cannon: () => { hiss(900, .4, .6); tone(120, 40, .3, .2, 'sine'); },
      boom: () => { hiss(700, .55, .7); tone(90, 30, .4, .25, 'sine'); }, smash: () => { hiss(3000, .18, .35); tone(700, 180, .16, .06); }, step: () => { hiss(260, .16, .5); }, thud: () => hiss(300, .1, .15), hit: () => tone(1300, 700, .03, .03) })[k]?.(); }

  // comic star where the palm lands
  function chaosSound(k) { if (muted || !ac || ac.state !== 'running') return;
    ({ siren: () => [0, 1].forEach(i => { tone(440, 880, .28, .09, 'sawtooth', i * .56); tone(880, 440, .28, .09, 'sawtooth', i * .56 + .28); }), earned: () => [0, 4, 7, 12, 16].forEach((q, i) => tone(392 * 2 ** (q / 12), 394 * 2 ** (q / 12), .16, .09, 'square', i * .06)), slip: () => { tone(300, 1500, .28, .13, 'sine'); tone(1500, 200, .3, .1, 'sine', .28); }, cluck: () => { tone(900, 500, .06, .1, 'square'); tone(1300, 600, .09, .1, 'square', .08); }, squawk: () => { tone(700, 1700, .14, .12, 'sawtooth'); tone(1700, 500, .3, .12, 'sawtooth', .14); },
      wind: () => hiss(900 + Math.random() * 500, .55, .26), hum: () => { tone(160, 230, .3, .05, 'sine'); tone(240, 330, .3, .03, 'triangle'); }, beam: () => { tone(300, 1200, .9, .08, 'sine'); tone(450, 1800, .9, .05, 'triangle'); }, grow: () => tone(90, 480, .7, .16, 'sawtooth'), shrink: () => tone(700, 90, .5, .12, 'sawtooth'), moon: () => [0, 7, 12, 19].forEach((q, i) => tone(330 * 2 ** (q / 12), 335 * 2 ** (q / 12), .7, .06, 'sine', i * .12)), whoosh: () => hiss(2600, .4, .5) })[k]?.(); }
  function chaosHear(e) {
    const own = u => u === Sim.me(w, ME)?.id && !watching, me_ = own(e.unit);
    if (e.type === 'streak') { banner(streakName(e.id) + '!', me_ ? 'Yours' : `Called by ${e.name}`, e.team); say(`${me_ ? 'You' : e.name} called in ${{ mystery: 'a mystery crate', banana: 'bananas', chicken: 'an angry chicken', hand: 'the giant hand', rain: 'crate rain', moon: 'low gravity', giant: 'giant mode', tornado: 'a tornado', ufo: 'a UFO' }[e.id]}`, e.team); chaosSound({ giant: 'grow', moon: 'moon', chicken: 'squawk', banana: 'slip', mystery: 'earned' }[e.id] || 'siren'); if (e.id === 'giant') { const q = Sim.unitOf(w, e.unit); if (q) puff(q.x, 1, q.z, TEAM[e.team].main, 40, 9); shake(.4); } return true; }
    if (e.type === 'earned') { if (me_) { chaosSound('earned'); note = [w.t + 3.5, `${e.n} in a row! ${streakName(e.id)}: ${isTouch() ? 'tap the yellow button' : 'press R'}`]; } return true; }
    if (e.type === 'ended') { say(`${me_ ? 'You' : e.name === 'You' ? 'Your crew' : e.by} ended ${e.name}’s streak of ${e.n}`, e.team); if (me_) note = [w.t + 3, 'You ended their streak! A mystery crate is landing next to you.']; return true; }
    if (e.type === 'unwrap') { puff(e.x, 1, e.z, 0x8a3ff0, 30, 8); puff(e.x, 1, e.z, C.yellow, 26, 9); shake(.15); sound('hijack'); say(`Mystery crate: ${{ gun: 'an advanced weapon', health: 'health for everyone', ammo: 'ammo', boom: 'it’s a trap, run!', chicken: 'a very angry chicken' }[e.what]}`, e.team); return true; }
    if (e.type === 'slip') { chaosSound('slip'); puff(e.x, .4, e.z, C.yellow, 14, 5); if (e.unit === Sim.body(w, ME)?.id && !watching) { shake(.25); note = [w.t + 1.8, 'Banana!']; } return true; }
    if (e.type === 'tossed') { puff(e.x, e.y, e.z, C.white, 10, 6); if (e.unit === Sim.body(w, ME)?.id && !watching) shake(.5); chaosSound('whoosh'); return true; }
    if (e.type === 'peck') { chaosSound('cluck'); puff(e.x, e.y, e.z, C.white, 4, 3); return true; }
    if (e.type === 'poof') { chaosSound('squawk'); puff(e.x, .8, e.z, C.white, 40, 7); puff(e.x, .8, e.z, 0xe5344a, 6, 5); return true; }
    if (e.type === 'bigslap') { slapSound(1.5, 3); hiss_(); for (let i = 0; i < 26; i++) { const a = i / 26 * 6.283; puff(e.x + Math.sin(a) * 4, .4, e.z + Math.cos(a) * 4, i % 2 ? C.rockTop : C.white, 2, 9); } const h = hits[hitNext++ % hits.length]; h.life = 1; h.m.position.set(e.x, G(e.x, e.z) + 2.5, e.z); h.spin = 1; shake(.7); if (!calm) freeze = .09; return true; }
    if (e.type === 'beam') { chaosSound('beam'); return true; }
    if (e.type === 'beamed') { if (e.unit === Sim.body(w, ME)?.id && !watching) note = [w.t + 2.4, 'They’ve got you! Hang on…']; return true; }
    if (e.type === 'dropped') { chaosSound('shrink'); return true; }
    if (e.type === 'shrunk') { chaosSound('shrink'); puff(e.x, 2, e.z, C.white, 30, 6); return true; }
    return false;
  }
  const hiss_ = () => { if (!muted && ac && ac.state === 'running') { hiss(500, .5, .8); tone(110, 35, .4, .25, 'sine'); } };
  const starGeo = (() => { const s = new THREE.Shape(); for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2, q = i % 2 ? .55 : 1.25; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q); } return new THREE.ShapeGeometry(s); })();
  const hits = Array.from({ length: 4 }, () => { const m = new THREE.Mesh(starGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false })); m.visible = false; m.renderOrder = 9; scene.add(m); return { m, life: 0 }; });
  const domes = Array.from({ length: 8 }, () => { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, depthWrite: false })); m.visible = false; scene.add(m); return { m, life: 0, r: 1 }; });
  let thudAt = -99, alarmAt = -99, critAt = -99, supplyAt = -99, raidAt = -99, domeNext = 0, hitNext = 0, freeze = 0, shotCount = 0;
  /* The Big One. All show: flash, slow motion, fireball, mushroom cloud, shockwave, scorch. The rules only know a very large blast. */
  const CLOUD = 120, cloud = new THREE.InstancedMesh(unitBox, new THREE.MeshLambertMaterial({ emissive: 0xff5a1e, emissiveIntensity: .5 }), CLOUD), wave = [0, 1].map(() => { const m = new THREE.Mesh(new THREE.RingGeometry(.86, 1, 56).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xfff4d0, transparent: true, depthWrite: false, side: THREE.DoubleSide })); m.visible = false; scene.add(m); return m; });
  const flashEl = document.createElement('div'); flashEl.id = 'flash'; document.body.append(flashEl);
  cloud.frustumCulled = false; cloud.castShadow = true; cloud.visible = false; for (let i = 0; i < CLOUD; i++) cloud.setColorAt(i, col.set(C.white)); scene.add(cloud);
  const lumps = Array.from({ length: CLOUD }, (_, i) => { const f = i / CLOUD, a = i * 2.39996; return { a, cap: i % 3 > 0, f, r: .35 + .65 * Math.sqrt(((i * 7) % CLOUD) / CLOUD), s: .8 + ((i * 13) % 10) / 11, spin: ((i * 5) % 7) - 3 }; });
  const heat = [[0, 0xffffff], [.1, 0xfff0a0], [.24, 0xffb52e], [.42, 0xf2542d], [.62, 0xa8464a], [1, 0x8d7480]].map(([t, c]) => [t, new THREE.Color(c)]);
  const heatAt = t => { let i = 1; while (i < heat.length - 1 && t > heat[i][0]) i++; const [a, ca] = heat[i - 1], [b, cb] = heat[i]; return col.copy(ca).lerp(cb, Math.max(0, Math.min(1, (t - a) / (b - a)))); };
  /* Burn marks. They stay for the whole match, draped over the slope: dark in the middle, ragged and fading at the edge.
     All of them are one mesh with a fixed number of places, so a hundred cost no more to draw than one. The oldest goes first. */
  const BURNS = 220, SPOKES = 22, RINGS = [.2, .38, .56, .74, 1], PER = SPOKES * RINGS.length + 1, burnPos = new Float32Array(BURNS * PER * 3), burnCol = new Float32Array(BURNS * PER * 4), burnGeo = new THREE.BufferGeometry(), burns = []; let burnNext = 0;
  { const ix = []; for (let b = 0; b < BURNS; b++) for (let k = 0; k < SPOKES; k++) { const o = b * PER, i = o + 1 + k, j = o + 1 + (k + 1) % SPOKES; ix.push(o, i, j); for (let q = 0; q < RINGS.length - 1; q++) { const a = i + q * SPOKES, c = j + q * SPOKES; ix.push(a, a + SPOKES, c, c, a + SPOKES, c + SPOKES); } }
    burnGeo.setAttribute('position', new THREE.BufferAttribute(burnPos, 3)); burnGeo.setAttribute('color', new THREE.BufferAttribute(burnCol, 4)); burnGeo.setIndex(ix);
    const m = new THREE.Mesh(burnGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })); m.frustumCulled = false; m.renderOrder = 1; scene.add(m); }
  function burn(x, z, R, dark = .62) {
    if (Sim.onRing(w, { x, z })) return;                      // scorch marks would stay behind when it turns
    const old = burns.findIndex(b => b && Math.hypot(b.x - x, b.z - z) < R * .35 && b.R > R * .8); if (old >= 0) { if (burns[old].n++ > 1) return; }     // the same spot again and again: don't pile them up
    const n = burnNext++ % BURNS, o = n * PER, edge = Sim.mapOf(w).ring || Sim.mapOf(w).size + .3, turn = Math.random() * 6.28; burns[n] = { x, z, R, n: 0 };
    const put = (i, px, pz, a) => { const q = Math.hypot(px, pz); if (q > edge) { px *= edge / q; pz *= edge / q; } burnPos.set([px, G(px, pz) + .07 + Math.max(0, R - 2.4) * .035 + n * .0002, pz], (o + i) * 3); burnCol.set([.16, .07, .08, a], (o + i) * 4); };
put(0, x, z, dark); for (let k = 0; k < SPOKES; k++) { const a = turn + k / SPOKES * 6.2832, e = (k % 2 ? 1.08 : .8) * (.88 + Math.random() * .24); RINGS.forEach((f, q) => { const c = R * f * (1 + (e - 1) * f); put(1 + q * SPOKES + k, x + Math.sin(a) * c, z + Math.cos(a) * c, dark * [1, .96, .86, .5, 0][q]); }); }
    burnGeo.attributes.position.needsUpdate = burnGeo.attributes.color.needsUpdate = true;
  }
  function sweep() { burns.length = 0; burnNext = 0; burnCol.fill(0); burnGeo.attributes.color.needsUpdate = true; }
  let big = null; const LONG = 2.9;
  function startBig(e) {
    big = { t: 0, x: e.x, z: e.z, r: e.r, ring: 0, g: G(e.x, e.z) }; if (!calm) freeze = .13; shake(.7);
    burn(e.x, e.z, e.r * .68, .72); navigator.vibrate?.([90, 40, 220]);
    puff(e.x, 1, e.z, C.yellow, 70, 20); puff(e.x, 1, e.z, C.ground, 90, 15); puff(e.x, 1, e.z, C.red, 50, 12);
  }
  const slow = () => !calm && big && big.t < .55 ? .22 : 1;    // time crawls while the fireball opens
  function drawBig(dt) {
    if (!big) return; const o = big; o.t += dt; const t = o.t, out = Math.max(0, Math.min(1, (t - 1.35) / 1.5));
    flashEl.style.opacity = t < .07 ? (calm ? .35 : 1) : Math.max(0, (calm ? .35 : 1) * (1 - (t - .07) / .5));
    cloud.visible = t < LONG;
    if (cloud.visible) {
      const open = 1 - (1 - Math.min(1, t / .55)) ** 3, rise = 1 - Math.exp(-t * 1.5), wide = o.r * .5 * open * (1 + t * .1);
      lumps.forEach((l, i) => {
        const a = l.a + t * .25 * l.spin * .3; let R, y, s;
        if (l.cap) { const roll = t * 1.9 + l.f * 6.28; R = wide * l.r * .95 + Math.cos(roll) * .7; y = 1 + rise * 9.5 + Math.sin(roll) * .9 + (1 - l.r) * 2.4 * rise; s = (1 + l.s * 1.25) * open; }
        else { const h = l.f; R = (o.r * .1 + (1 - h) ** 5 * o.r * .55 * open) * l.r; y = .4 + h * rise * 9.5; s = (.7 + l.s * .7) * open; }
        dummy.position.set(o.x + Math.sin(a) * R, o.g + y, o.z + Math.cos(a) * R); dummy.scale.setScalar(Math.max(.001, s * (1 - out))); dummy.rotation.set(a + t * .4 * l.spin * .3, a * 2, t * .3); dummy.updateMatrix(); cloud.setMatrixAt(i, dummy.matrix);
        cloud.setColorAt(i, heatAt(Math.min(1, t / 2.1 + (l.cap ? l.r * .16 : .1) + (l.s - 1.2) * .08)));
      });
      cloud.material.emissiveIntensity = .75 * Math.max(0, 1 - t / 1.1);
      cloud.instanceMatrix.needsUpdate = cloud.instanceColor.needsUpdate = true;
    }
    wave.forEach((m, i) => { const q = (t - .06 - i * .28) / (.75 + i * .25); m.visible = q > 0 && q < 1; if (!m.visible) return; lay(m, o.x, o.z, .5 + i * .5); m.scale.setScalar(o.r * (.25 + 1.75 * (1 - (1 - q) ** 2))); m.material.opacity = (1 - q) * (i ? .55 : .95); });
    if (t < .8 && o.ring < t) { o.ring = t + .035; const R = o.r * (.25 + 1.75 * (1 - (1 - t / .8) ** 2)); for (let k = 0; k < 14; k++) { const a = k / 14 * 6.283 + t * 9, x = o.x + Math.sin(a) * R, z = o.z + Math.cos(a) * R; if (Math.hypot(x, z) < 25) puff(x, .3, z, C.rockTop, 1, 3.5); } }   // dust wall riding the shockwave
    if (t < 1.8) shake(.62 * (1 - t / 1.8));                   // long rumble
    sun.color.set(0xfff2da).lerp(col.set(0xff7a2a), Math.max(0, .85 * (1 - t / 2.4))); sun.intensity = .58 + .5 * Math.max(0, 1 - t / 1.2);
    if (t > 14) big = null;
  }
  /* A red crate: the Big One's little brother. Same fireball, cloud, shockwave and scorch, a third of the size and over
     in a second and a half. No slow motion and no white-out, because several can go off at once: hence a small pool. */
  const PUFFS = 40, reds = Array.from({ length: 5 }, () => {
    const m = new THREE.InstancedMesh(unitBox, new THREE.MeshLambertMaterial({ emissive: 0xff5a1e, emissiveIntensity: .7 }), PUFFS); m.frustumCulled = false; m.castShadow = true; m.visible = false; for (let i = 0; i < PUFFS; i++) m.setColorAt(i, col.set(C.white));
    const ring = new THREE.Mesh(wave[0].geometry, new THREE.MeshBasicMaterial({ color: 0xfff4d0, transparent: true, depthWrite: false, side: THREE.DoubleSide })); ring.visible = false; scene.add(m, ring); return { m, ring, t: 99 };
  }); let redNext = 0;
  function startRed(e) {
    const o = reds[redNext++ % reds.length]; Object.assign(o, { t: 0, x: e.x, z: e.z, r: e.r, g: G(e.x, e.z), y: Math.max(0, e.y - .8), turn: Math.random() * 6.28 }); burn(e.x, e.z, e.r * .66);
    puff(e.x, e.y + .3, e.z, C.yellow, 26, 11); puff(e.x, .5, e.z, C.ground, 24, 8); puff(e.x, e.y + .3, e.z, C.red, 16, 8); shake(.5);
  }
  function drawReds(dt) {
    for (const o of reds) {
      if (o.t > 2) { o.m.visible = o.ring.visible = false; continue; } o.t += dt; const t = o.t, out = Math.max(0, Math.min(1, (t - .75) / .8)); o.m.visible = t < 1.55;
      if (o.m.visible) {
        const open = 1 - (1 - Math.min(1, t / .26)) ** 3, rise = 1 - Math.exp(-t * 2.8), wide = o.r * .56 * open * (1 + t * .15);
        for (let i = 0; i < PUFFS; i++) {
          const l = lumps[i * 3 + (i % 3)], a = l.a + o.turn + t * .2 * l.spin; let R, y, k;
          if (i % 3) { const roll = t * 3 + l.f * 6.28; R = wide * (.25 + l.r * .8) + Math.cos(roll) * .3; y = .8 + rise * 5.1 + Math.sin(roll) * .4 + (1 - l.r) * 1.2 * rise; k = (.62 + l.s * .72) * open; }      // the cap, rolling over itself
          else { const h = i / PUFFS; R = (.3 + (1 - h) ** 4 * o.r * .42 * open) * l.r; y = .3 + h * rise * 5; k = (.5 + l.s * .5) * open; }                             // the stalk
          dummy.position.set(o.x + Math.sin(a) * R, o.g + o.y * (1 - rise * .5) + y, o.z + Math.cos(a) * R); dummy.scale.setScalar(Math.max(.001, k * (1 - out))); dummy.rotation.set(a + t * .5 * l.spin, a * 2, t * .6); dummy.updateMatrix(); o.m.setMatrixAt(i, dummy.matrix);
          o.m.setColorAt(i, heatAt(Math.min(1, t / 1.15 + (i % 3 ? l.r * .15 : .1) + (l.s - 1.2) * .08)));
        }
        o.m.material.emissiveIntensity = .8 * Math.max(0, 1 - t / .6); o.m.instanceMatrix.needsUpdate = o.m.instanceColor.needsUpdate = true;
      }
      const q = t / .42; o.ring.visible = q < 1; if (q < 1) { lay(o.ring, o.x, o.z, .45); o.ring.scale.setScalar(o.r * (.25 + 1.15 * (1 - (1 - q) ** 2))); o.ring.material.opacity = (1 - q) * .9; }
    }
  }
  function redSound() {                                        // crack, thump and a short rumble
    if (muted || !ac || ac.state !== 'running') return; hiss(3400, .09, .55); hiss(620, .75, .85); hiss(180, 1.1, .7); tone(125, 28, .65, .34, 'sine'); tone(62, 24, .9, .2, 'sine', .1);
  }
  function bigSound() {
    if (muted || !ac || ac.state !== 'running') return; const t = ac.currentTime, out = ac.createDynamicsCompressor(); out.threshold.value = -14; out.ratio.value = 8; const master = ac.createGain(); master.gain.value = .78; out.connect(master).connect(ac.destination);
    const roar = (at, from, to, len, vol, type = 'lowpass') => { const n = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); n.buffer = noise; n.loop = true; f.type = type; f.frequency.setValueAtTime(from, t + at); f.frequency.exponentialRampToValueAtTime(to, t + at + len); g.gain.setValueAtTime(.0001, t + at); g.gain.exponentialRampToValueAtTime(vol, t + at + .012); g.gain.exponentialRampToValueAtTime(.006, t + at + len); n.connect(f).connect(g).connect(out); n.start(t + at); n.stop(t + at + len + .05); };
    const sub = (at, from, to, len, vol) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(from, t + at); o.frequency.exponentialRampToValueAtTime(to, t + at + len); g.gain.setValueAtTime(.0001, t + at); g.gain.exponentialRampToValueAtTime(vol, t + at + .015); g.gain.exponentialRampToValueAtTime(.006, t + at + len); o.connect(g).connect(out); o.start(t + at); o.stop(t + at + len + .05); };
    roar(0, 7000, 700, .22, 1.2, 'highpass'); roar(0, 2600, 70, 1.5, 1.6); sub(0, 130, 26, 1.7, 1.3);   // crack, body, chest thump
    roar(.32, 900, 60, 2.8, 1); sub(.36, 70, 22, 2.4, .9); roar(1.1, 420, 70, 2.8, 1);                  // the wave arriving, then the rumble rolling away
  }
  function drawHits(dt) { drawShells(dt); for (const d of domes) { d.life = Math.max(0, d.life - dt * 4.5); d.m.visible = d.life > 0; d.m.scale.setScalar(d.r * (.35 + .65 * (1 - d.life * d.life))); d.m.material.opacity = d.life * .55; }
    for (const h of hits) { h.life = Math.max(0, h.life - dt * 5); h.m.visible = h.life > 0; h.m.quaternion.copy(cam.quaternion); h.m.rotateZ(h.spin || 0); h.m.scale.setScalar(.7 + (1 - h.life) * .9); h.m.material.opacity = Math.min(1, h.life * 2); } }
  const rain = [0xff5aa8, 0xffd23f, 0x37b84a, 0x2f8cf0, 0x8a3ff0, 0xff8a2a], flares = [];
  const BURST = {
    confetti: (x, y, z) => rain.forEach(c => puff(x, y + .6, z, c, 14, 8)),
    popcorn: (x, y, z) => { puff(x, y, z, 0xfff6d8, 60, 10); puff(x, y, z, 0xffd980, 26, 8); [0, .07, .12, .2, .24].forEach(t => tone(900 + Math.random() * 500, 300, .05, .06, 'square', t)); },
    slime: (x, y, z) => { puff(x, y, z, 0x6fe03a, 60, 6); puff(x, y, z, 0x2f9c1e, 30, 7); tone(180, 60, .3, .12, 'sine'); },
    coins: (x, y, z) => { puff(x, y, z, 0xffc928, 70, 9); puff(x, y, z, 0xfff0a0, 24, 11); [0, .08, .16, .24, .32].forEach((t, i) => tone(1320 + i * 180, 1320 + i * 180, .12, .06, 'square', t)); },
    fireworks: (x, y, z) => { for (let i = 0; i < 5; i++) flares.push({ t: .15 + i * .22, x: x + (Math.random() - .5) * 5, y: y + 3 + Math.random() * 2.5, z: z + (Math.random() - .5) * 5, c: rain[(i + Math.floor(Math.random() * 6)) % 6] }); }
  };
  const drawShells = dt => { for (let i = flares.length - 1; i >= 0; i--) { const q = flares[i]; if ((q.t -= dt) > 0) continue; flares.splice(i, 1); puff(q.x, q.y, q.z, q.c, 34, 9); puff(q.x, q.y, q.z, C.white, 14, 6); if (!muted && ac?.state === 'running') { hiss(1200, .25, .4); tone(160, 50, .2, .14, 'sine'); } } };
  const myName = () => Net.role ? Sim.me(w, ME)?.name : null;
  function hear(e0) {
    const n = myName(), e = n && (e0.name === n || e0.killer === n || e0.by === n) ? { ...e0, name: e0.name === n ? 'You' : e0.name, killer: e0.killer === n ? 'You' : e0.killer, by: e0.by === n ? 'You' : e0.by } : e0;
    if (e.type === 'shot') { const m = live.get(e.unit), own = Sim.body(w, ME).id === e.unit; if (own || !(shotCount++ % 3)) sound(base(e.gun)); if (e.gun === 'nuke') shake(.5); if (m) m.kick = 1; const inHand = own && view === 'cockpit' && !eye.chase, soft = /^(flame|hook|magnetgun)/.test(e.gun); if (soft) return; if (base(e.gun) === 'sniper' && own) shake(.22); if (!inHand) puff(e.x, e.y, e.z, C.yellow, 2, 1.6); if (base(e.gun) === 'cannon') shake(.25); if (base(e.gun) === 'shotgun') { if (!inHand) puff(e.x, e.y, e.z, C.yellow, 8, 4); if (own) shake(.22); } return; }
    if (e.type === 'yank') { tugs.push({ t: .28, by: e.by, x: e.x, y: e.y + G(e.x, e.z), z: e.z, tx: e.tx, ty: e.ty + G(e.tx, e.tz), tz: e.tz, big: e.big }); puff(e.x, e.y, e.z, C.tealLight, e.big ? 16 : 7, 5); if (e.big) { const d = domes[domeNext++ % domes.length]; d.life = .6; d.r = 2.4; d.m.position.set(e.x, G(e.x, e.z) + e.y, e.z); } sound('yank'); return; }
    if (e.type === 'swing') { const m = live.get(e.unit); if (m) m.punch = 1; if (Sim.body(w, ME).id !== e.unit) return; slashLife = 1; slash.rotation.y = e.dir; slash.scale.setScalar(e.reach); }
    if (e.type === 'mark') { if (e.by === Sim.body(w, ME).id) markSound(e.down); return; }
    if (e.type === 'die') {
      puff(e.x, e.y + 1.2, e.z, TEAM[e.team].main, 26, 7); puff(e.x, e.y + 1.2, e.z, C.white, 20, 6); puff(e.x, e.y + 1, e.z, C.ink, 10, 4);
      const d = domes[domeNext++ % domes.length]; d.life = .8; d.r = 1.6; d.m.position.set(e.x, G(e.x, e.z) + e.y + 1, e.z); feed(e); sound('die'); if (e.killerId && e.team !== e.kteam) { const pid = Object.keys(w.players).find(p => [Sim.me(w, p)?.id, Sim.body(w, p)?.id].includes(e.killerId)), o = pid === ME ? Locker.state.wear : Net.people.find(q => q.pid === pid)?.wear; if (o?.burst) BURST[o.burst]?.(e.x, e.y + 1.2, e.z); }
      if (!watching && e.unit === Sim.me(w, ME).id) shake(.5); return;
    }
    if (chaosHear(e)) return;
    if (e.type === 'spinsoon') { if (!picking) { banner('Ring spins in 3!', w.game === 'hq' ? 'The headquarters are on the move' : w.game === 'gold' ? 'The racks are on the move' : 'Get off it, or hold on', 0); chaosSound('siren'); } return; }
    if (e.type === 'spin') { if (!picking) { shake(.4); chaosSound('grow'); } return; }
    if (e.type === 'spun') { if (!picking) { shake(.35); sound('land'); chaosSound('whoosh'); if (!watching) note = [w.t + 3, w.game === 'hq' ? 'Everyone’s headquarters has moved. Find yours!' : w.game === 'gold' ? 'The racks have moved. Find yours!' : 'The ring has stopped.']; } return; }
    if (e.type === 'empty' && e.unit !== Sim.body(w, ME).id) return;
    if (e.type === 'swap') { if (e.pid === ME) { shake(.5); note = [w.t + 3, 'Knocked out! You took over one of your crew.']; star = null; } return; }
    if (e.type === 'crit') { puff(e.x, e.y, e.z, C.yellow, 8, 6); puff(e.x, e.y, e.z, C.red, 6, 5); if (e.by === Sim.body(w, ME).id) { markSound(true); if (!(w.t - critAt < 20)) note = [w.t + 2, 'Weak spot! Double damage from behind.']; critAt = w.t; } return; }
    if (e.type === 'slam') { const d = domes[domeNext++ % domes.length]; d.life = .8; d.r = e.r; d.m.position.set(e.x, G(e.x, e.z) + .2, e.z); for (let i = 0; i < 22; i++) { const a = i / 22 * 6.283; puff(e.x + Math.sin(a) * 1.6, .3, e.z + Math.cos(a) * 1.6, i % 2 ? C.rockTop : TEAM[e.team].main, 2, 7); } shake(.28); sound('thud'); sound('step'); return; }
    if (e.type === 'stagger') { puff(e.x, e.y, e.z, C.yellow, 30, 8); puff(e.x, e.y, e.z, C.white, 16, 7); shake(.35); sound('disarm'); return; }
    if (e.type === 'hqhit') { if (e.n > 1.4) { puff(e.x, 2.4, e.z, 0xe6ebf3, Math.min(14, 3 + e.n), 6); } if (!(performance.now() - thudAt < 90)) { thudAt = performance.now(); sound('hqhit', Math.min(3, 1 + e.n / 6)); }
      if (e.team === my && !watching && !(w.t - alarmAt < 14)) { alarmAt = w.t; note = [w.t + 3, 'Your HQ is under attack!']; sound('alarm'); } return; }
    if (e.type === 'hqlow') { say(`${TEAMS[e.team]} HQ is down to ${e.left * 100}%`, w.teams.length > 2 ? e.team : 3 - e.team); shake(.25); return; }
    if (e.type === 'hqdown') { startBig({ x: e.x, z: e.z, r: 9 }); bigSound(); if (e.last || e.team === my) { follow = 'map'; spy = false; } if (!e.last) { say(`${TEAMS[e.team]} is out!${e.by ? ` Knocked out by ${TEAMS[e.by]}` : ''}`, e.team); if (e.team === my && !watching) { benched = true; setWatch(true); } else if (!watching) note = [w.t + 3.5, `${TEAMS[e.team]} is out! ${Sim.others(w, my).length} to go.`]; } return; }
    if (e.type === 'raid') { say(`${e.by} is wrecking ${TEAMS[e.team]}’s stack`, e.from); if (e.team === my && !watching && !(w.t - raidAt < 6)) { raidAt = w.t; note = [w.t + 2.6, `${e.by} is wrecking your stack!`]; sound('stolen'); } return; }
    if (e.type === 'leave') { puff(e.x, e.y + 1.2, e.z, TEAM[e.team].main, 22, 7); puff(e.x, e.y + 1, e.z, C.white, 12, 5); return; }
    if (e.type === 'swept') { const m = live.get(e.unit); if (m) puff(m.g.position.x, m.g.position.y + .6, m.g.position.z, C.rockTop, 10, 5); return; }
    if (e.type === 'hijack') {
      puff(e.x, e.y, e.z, TEAM[e.team].main, 34, 8); puff(e.x, e.y, e.z, C.white, 14, 5); shake(.2); sound('hijack');
      const mine = e.by === Sim.me(w, ME)?.id; if (!watching) note = [w.t + 2.6, mine ? `You stole their ${thing[e.kind]}!` : e.from === my ? `${e.name} stole your ${thing[e.kind]}!` : `${e.name} stole ${TEAMS[e.from]}’s ${thing[e.kind]}!`];
      const el = document.createElement('div'), b = document.createElement('b'); b.textContent = e.name; b.className = 't' + e.team; el.append(b, ` hijacked a ${thing[e.kind]}`); $('feed').prepend(el); while ($('feed').children.length > 4) $('feed').lastChild.remove(); setTimeout(() => el.remove(), 6000); return;
    }
    if (e.type === 'heal') { puff(e.x, e.y + 1, e.z, 0x3fdc86, 18, 4); puff(e.x, e.y + 1.4, e.z, C.white, 8, 3); if (e.unit === Sim.body(w, ME).id) { sound('heal'); if (!watching) note = [w.t + 1.8, `Medipack: +${e.n}% health`]; } return; }
    if (e.type === 'gold') { sound('goldDrop'); say('A golden crate is landing in the middle', 0); return; }
    if (e.type === 'bank') { sound(e.team === my ? 'banked' : 'theyBank'); puff(e.x, 1.6, e.z, 0xffd84a, 44, 9); puff(e.x, 1.6, e.z, TEAM[e.team].main, 24, 7); const d = domes[domeNext++ % domes.length]; d.life = 1; d.r = 3; d.m.position.set(e.x, G(e.x, e.z) + .8, e.z); if (!watching && e.team === my) shake(.3); say(`${e.by || TEAMS[e.team]} banked a golden crate`, e.team); return; }
    if (e.type === 'stolen') { sound('stolen'); puff(e.x, 1.4, e.z, 0xffd84a, 20, 6); say(`${e.by} stole a golden crate from ${TEAMS[e.from]}`, e.team); return; }
    if (e.type === 'nope' && e.locked) { if (e.unit === Sim.me(w, ME).id) note = [w.t + 2, 'Just banked, so it’s locked for a few seconds']; return; }
    if (e.type === 'supply') { if (e.team === my && !watching && !(w.t - supplyAt < 25)) { supplyAt = w.t; note = [w.t + 3.5, 'You’re behind, so crates are landing by your base']; } return; }
    if (e.type === 'over') { sound(e.team === my ? 'won' : 'lost'); return; }
    if (e.type === 'wreck') { burn(e.x, e.z, 2.6, .6); sound('boom'); shake(.45); puff(e.x, e.y, e.z, TEAM[e.team].main, 40, 9); puff(e.x, e.y, e.z, C.yellow, 34, 9); puff(e.x, e.y, e.z, C.steel, 30, 8); const d = domes[domeNext++ % domes.length]; d.life = 1; d.r = 3.4; d.m.position.set(e.x, G(e.x, e.z) + 1, e.z); return; }
    if (e.type === 'ouch') {
      const m = live.get(e.unit), own = Sim.body(w, ME).id === e.unit; if (!m) return;
      if (!(m.ouch > .8)) { m.ouch = 1; m.ouchDir = e.dir; m.ouchBig = e.blast; sound('ouch', e.blast ? 2 : 1); }
      if (!(w.t - m.flashAt < .13)) { paint(m, true); m.flash = .055; m.flashAt = w.t; }   // strobes under a minigun instead of staying white
      puff(e.x, e.y, e.z, C.yellow, e.blast ? 10 : 5, 4); puff(e.x, e.y, e.z, C.white, e.blast ? 8 : 3, 4.5);
      if (own && !watching) { shake(e.blast ? .3 : .16); hurtGlow = Math.min(1, hurtGlow + (e.blast ? .8 : .35)); }
      return;
    }
    if (e.type === 'slap') {
      const mine = Sim.body(w, ME).id, near = e.by === mine || e.unit === mine, m = live.get(e.unit); slapSound(near ? 1 : .35, e.n);
      if (m) { m.reel = 1; m.sliding = .7; }
      if (e.unit === mine && !e.heavy && !watching) { shake(.3); hurtGlow = Math.min(1, hurtGlow + .6); if (e.n < Sim.MELEE.combo && Sim.me(w, ME)?.gun) note = [w.t + 2, `Slapped! ${'★'.repeat(e.n)}${'☆'.repeat(Sim.MELEE.combo - e.n)} The third one knocks your weapon away.`]; }
      puff(e.x, e.y, e.z, C.white, 16, 8); puff(e.x, e.y, e.z, C.yellow, 12, 6);
      const h = hits[hitNext++ % hits.length]; h.life = 1; h.m.position.set(e.x, G(e.x, e.z) + e.y + .3, e.z); h.spin = Math.random() * 3;
      if (near && !e.heavy) { shake(.38 + e.n * .07); if (!calm) freeze = .06 + e.n * .02; navigator.vibrate?.(35); }
      return;
    }
    if (e.type === 'disarm') { puff(e.x, e.y, e.z, C.yellow, 26, 9); if (e.unit === Sim.body(w, ME).id) note = [w.t + 4, 'Three slaps: they knocked your weapon away! It’s on the ground next to you.']; }
    if (e.type === 'pickup' && e.was && e.unit === Sim.me(w, ME)?.id && !watching) note = [w.t + 3, `Swapped for the ${thing[base(e.gun)]}. Your ${thing[base(e.was)]} is on the ground here.`];
    if (e.type === 'lit') { puff(e.x, e.y + .6, e.z, C.red, 14, 5); puff(e.x, e.y + .6, e.z, C.yellow, 10, 4); shake(.12); }
    if (e.type === 'toss') { const m = live.get(e.unit); if (m) m.punch = 1; }
    if (e.type === 'built' && e.hot) { puff(e.x, 1.4, e.z, C.red, 40, 10); puff(e.x, 1.4, e.z, C.yellow, 30, 8); shake(.4); sound('hotbuilt'); }
    if (e.type === 'chip') { puff(e.x, e.y, e.z, C.tealLight, 4, 3.2); const m = live.get(e.unit); if (m) m.jolt = 1; }
    if (e.type === 'crack') slapSound(.4);
    if (e.type === 'thump') slapSound(.55);
    if (e.type === 'boom' && e.big) bigSound(); else if (e.type === 'boom' && e.red) redSound(); else sound(e.type, e.n);
    if (e.type === 'crack' || e.type === 'thump') { puff(e.x, e.y + .4, e.z, C.white, 7, 3.5); shake(.09); }
    if (e.type === 'knock') { puff(e.x, e.y, e.z, C.yellow, 14, 5); shake(.2); }
    if (e.type === 'land') { puff(e.x, e.y + .1, e.z, C.rockTop, e.big ? 16 : 5, e.big ? 5 : 2); if (e.big) shake(.35); }
    if (e.type === 'place') { puff(e.x, .4, e.z, C.white, 10, 4); shake(.08); }
    if (e.type === 'built') { puff(e.x, 1.2, e.z, C.teal, 16 + e.n * 8, 5 + e.n * .5); puff(e.x, 1.2, e.z, C.white, 14, 6); shake(.15 + e.n * .04); }
    if (e.type === 'boom' && e.big) startBig(e); if (e.type === 'boom' && e.red) return startRed(e);
    if (e.type === 'boom' && !e.big) burn(e.x, e.z, e.r * .5, e.r < 2 ? .4 : .5);
    if (e.type === 'boom') { const q = e.r / 3.2, n = Math.min(3, q); puff(e.x, e.y, e.z, C.yellow, 16 * n, 7 * Math.sqrt(q)); puff(e.x, e.y, e.z, C.red, 12 * n, 6 * Math.sqrt(q)); puff(e.x, e.y, e.z, C.white, 12 * n, 5 * Math.sqrt(q)); shake(Math.min(.7, .3 * q)); const d = domes[domeNext++ % domes.length]; d.life = 1; d.r = e.r; d.m.position.set(e.x, G(e.x, e.z) + Math.max(.2, e.y - .4), e.z); }
    if (e.type === 'smash') { puff(e.x, 1.2, e.z, C.red, e.big ? 26 : 12, 6); puff(e.x, 1.2, e.z, C.white, 10, 5); }
    if (e.type === 'hit') puff(e.x, e.y, e.z, C.yellow, 3, 2.5);
    if (e.type === 'thud') puff(e.x, .2, e.z, C.rockTop, 5, 2.5);
    if (e.type === 'break') { puff(e.x, 1, e.z, C.teal, e.blown ? 30 : 22, e.blown ? 9 : 5); puff(e.x, 1, e.z, e.blown ? C.tealDark : C.yellow, 10, e.blown ? 7 : 4); shake(.12); }
    if (e.type === 'nope' && e.hands) note = [w.t + 2, 'Hands full. Stack it or drop it first.'];
    if (e.type === 'nope' && e.nocrew) note = [w.t + 2.5, 'You have no crew yet. A flat square of four makes a mate.'];
    if (e.type === 'nope' && e.full) note = [w.t + 2.5, 'Your team is full. No room for another.'];
  }

  /* ---------- cameras: each one places the view and says which way the player is aiming ---------- */
  const cam = new THREE.PerspectiveCamera(38, 1, .5, 260), focus = new THREE.Vector3(0, 4, 20), ray = new THREE.Raycaster(), floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), -1), spot = new THREE.Vector3();
  const mouse = new THREE.Vector2(0, .3); let mouseSeen = false, lastX = 0, lastY = 0;
  // Everyone sees their own base at the bottom. Sticks and keys mean what they look like, so they turn with it.
  const sights = {}; let sight = '';
  const sightFor = want => {
    if (!sights[want]) { const c = '#' + TEAM[want].main.toString(16).padStart(6, '0'), ring = (col, k) => `<g fill="none" stroke="${col}" stroke-width="${k}" stroke-linecap="round"><circle cx="24" cy="24" r="14"/><path d="M24 4v11M24 33v11M4 24h11M33 24h11"/></g><circle cx="24" cy="24" r="${1.4 + k / 2}" fill="${col}"/>`; sights[want] = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48">${ring('#17263b', 9)}${ring('#ffffff', 7)}${ring(c, 3.6)}</svg>`)}")`; } return sights[want]; };
  function aimCursor() {
    const on = view === 'overhead' && !watching && !picking && !isTouch() && menu.hidden && !w.over, want = on ? my : 0; if (want === sight) return; sight = want;
    $('view').style.cursor = want ? sightFor(want) + ' 24 24, crosshair' : '';
  }
  let homeward = [0, 1]; const spin = (x, z) => [x * homeward[1] + z * homeward[0], z * homeward[1] - x * homeward[0]], unspin = (x, z) => [x * homeward[1] - z * homeward[0], z * homeward[1] + x * homeward[0]];
  function faceHome() { const u = Sim.me(w, ME); if (u) my = u.team; if (picking || my === 1) homeward = [0, 1]; else { const o = Sim.out(my), d = Math.hypot(o.x, o.z) || 1; homeward = [o.x / d, o.z / d]; } }
  const tallOnes = () => (w.fx || []).some(f => f.kind === 'tornado' || f.kind === 'ufo' || f.kind === 'hand' || (f.kind === 'rain' && f.left > 0));        // step back so they fit in the picture
  const cameras = {
    overhead: {
      zoom: 1, panX: 0, panZ: 0,
      place(b, dt) {
        const wide = picking || (watching && follow === 'map'); let far = wide ? 2.05 * Math.max(1, 1.32 / cam.aspect) : (b.kind === 'mech' || b.big ? 1.45 : 1.2) * (big && big.t < 2.4 ? 1.3 : tallOnes() ? 1.32 : 1) * Math.max(1, 1.05 / Math.sqrt(cam.aspect)); if (watching && !picking) far *= this.zoom; this.far = (this.far || far) + (far - (this.far || far)) * Math.min(1, dt * 3);
        const lead = mouseSeen && !watching ? 1.6 : 0; if (wide) spot.set(picking ? 0 : this.panX, 1, picking ? .5 : 1.8 + this.panZ); else { const [x, z] = unspin(b.x, b.z); spot.set(x + mouse.x * lead, G(b.x, b.z), cam.aspect > 1.1 ? Math.min(Sim.mapOf(w).size - 6.9, z - mouse.y * lead) : z - mouse.y * lead + (watching ? 0 : 2.6)); } if (big && big.t < 1.7 && !wide) { const [x, z] = unspin(big.x, big.z); spot.x += (x - spot.x) * .42; spot.z += (z - 3 - spot.z) * .42; } { const [x, z] = spin(spot.x, spot.z); spot.x = x; spot.z = z; }   // look towards the Big One
        focus.lerp(spot, Math.min(1, dt * (watching ? 3 : 7)));
        const [ox, oz] = spin(0, 15.5 * this.far), [lx, lz] = spin(0, 1); cam.position.set(focus.x + ox, focus.y + 18 * this.far, focus.z + oz); cam.lookAt(focus.x + lx, focus.y + .5, focus.z + lz); },
      aim(b) { ray.setFromCamera(mouse, cam); let h = G(b.x, b.z); for (let i = 0; i < 4; i++) { floor.constant = -(h + 1); if (!ray.ray.intersectPlane(floor, spot)) return [0, 0]; h = G(spot.x, spot.z); } return [spot.x - b.x, spot.z - b.z]; }
    }
    ,
    /* First person. The rules only ever hear a direction, exactly as they do from the camera above. */
    /* At the wheel of something, the camera drops back and follows it. You still look with the mouse; the sight in the middle is what gets shot. */
    cockpit: {
      chase: false, was: 0, ease: 0, stillFor: 0, from: new THREE.Vector3(), BACK: { jeep: [8.4, 1], tank: [10, 1.3], magnet: [10.2, 1.4], mech: [12, 1.6] },
      // what the sight is on, as a point in the world
      mark(b) { const d = this.line(), E = [cam.position.x, cam.position.y, cam.position.z], t = Sim.scan(w, b.team, E, d, this.gap || this.BACK[b.kind][0] + 1.6); return E.map((v, i) => v + d[i] * t); },
      follow(b, dt) {
        const [back, rise] = this.BACK[b.kind], d = this.line(), top = G(b.x, b.z) + b.y + Sim.SIGHT[b.kind][0] + rise; this.rise = this.rise === null || Math.abs(this.rise - top) > 4 ? top : this.rise + (top - this.rise) * Math.min(1, dt * 14);
        let far = back; for (let t = 1.2; t <= back; t += .3) { const x = b.x - d[0] * t, z = b.z - d[2] * t, y = this.rise - d[1] * t - G(x, z); if (y < .5 || Sim.mapOf(w).rocks.some(k => Math.hypot(k[0] - x, k[1] - z) < k[2] + .3 && y < Sim.topOf(w, k, x, z) + .3) || w.targets.some(q => q.hq && q.hp > 0 && y < 7.8 && Math.hypot(q.x - x, q.z - z) < q.r + .3)) { far = Math.max(2.4, t - .3); break; } }       // never inside a rock, a wall or the ground
        this.gap = (this.gap || far) + (far - (this.gap || far)) * Math.min(1, dt * (far < this.gap ? 18 : 4));
        spot.set(b.x - d[0] * this.gap, Math.max(this.rise - d[1] * this.gap, G(b.x - d[0] * this.gap, b.z - d[2] * this.gap) + .5), b.z - d[2] * this.gap); this.ease = Math.max(0, this.ease - dt * 3); const k = this.ease * this.ease * (3 - 2 * this.ease); spot.lerp(this.from, k);
        cam.position.copy(spot); cam.lookAt(spot.x + d[0], spot.y + d[1], spot.z + d[2]); focus.set(b.x, G(b.x, b.z), b.z);
        // hands off the mouse for a moment and it swings round behind the way you are driving
        this.stillFor += dt; const turn = Math.atan2(Math.sin(b.yaw - this.yaw), Math.cos(b.yaw - this.yaw)), moving = b.walked !== this.walked; this.walked = b.walked; if (moving && !firing && !thumb && this.stillFor > 1.1 && Math.abs(turn) < 2) this.yaw += turn * Math.min(1, dt * .65);
      },
      yaw: 0, pitch: -.08, on: false, rise: null,
      eye: b => Sim.SIGHT[b.kind][0] * (b.big ? 3 : 1), line() { const c = Math.cos(this.pitch); return [Math.sin(this.yaw) * c, Math.sin(this.pitch), Math.cos(this.yaw) * c]; },
      // the rules measure from the machine itself, so hand them the line from there to whatever the sight is on
      look(b) { if (!this.chase || !Sim.KINDS[b.kind].ride) return this.line(); const P = this.mark(b), d = [P[0] - b.x, P[1] - G(b.x, b.z) - b.y - this.eye(b), P[2] - b.z], n = Math.hypot(...d) || 1; return d.map(v => v / n); },
      turn(dx, dy) { if (Math.abs(dx) + Math.abs(dy) > .002) this.stillFor = 0; this.yaw -= dx; this.pitch = Math.max(-1.1, Math.min(.75, this.pitch - dy)); },
      place(b, dt) {
        if (this.chase) return this.follow(b, dt);
        const y = G(b.x, b.z) + b.y + this.eye(b); this.rise = this.rise === null || Math.abs(this.rise - y) > 3 ? y : this.rise + (y - this.rise) * Math.min(1, dt * 22);        // smooths the facets of the slope, not the jumps
        const bob = calm || b.y > .1 ? 0 : Math.sin(b.walked * (b.kind === 'mech' ? 1.5 : 2.6) * 2) * (b.kind === 'mech' ? .07 : .035), c = Math.cos(this.pitch), back = 0;
        cam.position.set(b.x + Math.sin(this.yaw) * back, this.rise + bob, b.z + Math.cos(this.yaw) * back); cam.lookAt(cam.position.x + Math.sin(this.yaw) * c, cam.position.y + Math.sin(this.pitch), cam.position.z + Math.cos(this.yaw) * c); focus.set(b.x, G(b.x, b.z), b.z); },
      // where the middle of the screen touches the ground: the direction to shoot, how far to lob, and which corner of the pad to fill
      aim(b) {
        if (this.chase && Sim.KINDS[b.kind].ride) { const P = this.mark(b); return [P[0] - b.x, P[2] - b.z]; }
        const s = Math.sin(this.yaw), c = Math.cos(this.yaw), k = Math.tan(this.pitch), y0 = G(b.x, b.z) + b.y + this.eye(b); let d = 1.2; while (d < 24 && y0 + k * d > G(b.x + s * d, b.z + c * d) + .3) d += .4;
        return [s * d, c * d]; }
    }
  };
  let spy = false, spied = 0, lens = null;                       // watching from inside: whose eyes, and who the camera is on right now
  let view = 'overhead', fps = false;                              // always opens in third person; first person is a choice
  const eye = cameras.cockpit;
  // what you see of yourself: whatever is in your hands, hung on the camera
  scene.add(cam); const mine = group(cam); let mineIs = ''; mine.visible = false;
  function drawMine(b, dt) {
    mine.visible = view === 'cockpit' && !eye.chase; if (!mine.visible) return; const key = [b.kind, b.gun, b.carry, b.team, watching ? '' : Locker.state.wear.paint].join();
    if (key !== mineIs) {
      mineIs = key; mine.clear(); mine.parts = {}; const T = TEAM[b.team], q = mine.parts;
      {
        q.left = group(mine, -.42, -.46, -.75); box(q.left, T.dark, .17, .17, .5, 0, 0, .12); box(q.left, C.face, .18, .18, .16, 0, 0, -.2);
        q.right = group(mine, .36, -.36, -.7); box(q.right, T.dark, .17, .17, .5, 0, -.1, .2); box(q.right, C.face, .18, .18, .16, 0, -.1, -.1);
        if (b.gun) { const g = gunModel(b.gun, watching ? null : Locker.state.wear.paint); g.rotation.y = Math.PI; g.scale.multiplyScalar(.52); g.position.set(0, .04, -.22); q.right.add(g); q.flash = new THREE.Mesh(unitBox, glow); q.flash.position.set(0, .06, -.74); q.right.add(q.flash); }        // a small muzzle flash of our own, that never hides the sights
        if (b.carry) { q.load = blockModel(b.carry).g || blockModel(b.carry); q.load.scale.setScalar(.56); q.load.position.set(0, -.86, -1.3); mine.add(q.load); q.left.position.set(-.46, -.72, -1); q.right.position.set(.46, -.62, -1); q.right.children.slice(2).forEach(c => { c.visible = false; }); }
      }
      mine.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
    }
    const m = live.get(b.id), q = mine.parts, kick = m?.kick || 0, jab = Math.sin((m?.punch || 0) * Math.PI), sway = calm ? 0 : Math.sin(b.walked * 2.6) * .018 * (m?.swing || 0);
    mine.position.set(sway, Math.abs(sway) * .8 - (b.y > .1 ? .03 : 0), 0);
    if (q.gun) q.gun.position.z = (q.gunZ ?? -1.5) + kick * .35; if (q.arms) q.arms.forEach((a, i) => { a.position.z = -1.7 + (b.shots % 2 === 1 - i ? kick * .3 : 0) - (b.swings % 2 === i ? jab * .9 : 0); });
    if (q.flash) { q.flash.visible = kick > .72 && !b.carry; q.flash.scale.setScalar(.07 + Math.random() * .07); q.flash.rotation.z = Math.random() * 3; }
    if (q.right && !b.carry) { q.right.position.z = -.7 + kick * .14; q.right.rotation.x = kick * .16; q.left.position.set(-.42 + jab * .5, -.46 + jab * .2, -.75 - jab * .55); q.left.rotation.y = -jab * .9; }
  }
  function setFps(on) { fps = on; if (!on) release(); if (on) grab(); }
  /* The mouse is held inside the game while you are in first person. Esc lets it go; a click takes it again. A refusal is
     normal (browsers won't take it back for a second or so after Esc), so keep trying: only a browser that says no to
     several clicks in a row gets the other way of looking, where moving the mouse turns you and the edges keep turning. */
  let lockable = !!$('view').requestPointerLock, refused = 0, freedAt = -9e9, heldAt = 0, letGo = false, byEsc = false, escAt = -9e9, lostAt = -9e9, mouseLog = 'not tried yet'; const locked = () => document.pointerLockElement === $('view');
  const no = e => { mouseLog = `refused: ${e?.name || 'no reason given'}`; if (performance.now() - freedAt < 2500) return; if (e?.name === 'SecurityError' || ++refused >= 4) lockable = false; };
  function grab(quiet) { if (!lockable || isTouch() || locked() || watching || picking || !menu.hidden) return; try { const q = $('view').requestPointerLock(); q?.then?.(() => { refused = 0; }, quiet ? () => {} : no); } catch (e) { if (!quiet) no(e); } }
  const release = () => { if (document.pointerLockElement) { letGo = true; document.exitPointerLock(); } };          // we meant to
  /* Lost it without asking to? Either the player pressed Esc, or something around the game took the keyboard focus. Ask for it
     back straight away: after Esc a browser refuses for a second, so this can only undo the second kind. */
  document.addEventListener('pointerlockchange', () => {
    firing = false; if (locked()) { refused = 0; heldAt = performance.now(); byEsc = false; mouseLog = 'held'; return; }
    freedAt = performance.now(); const focus = document.hasFocus(); mouseLog = `${letGo ? 'let go by the game' : 'taken away'} after ${((freedAt - heldAt) / 1000).toFixed(1)} s, focus ${focus ? 'kept' : 'lost'}`; if (letGo) { letGo = false; return; }
    byEsc = focus; if (freedAt - escAt < 400 || (heldAt - lostAt < 900 && freedAt - heldAt < 3000 && focus)) { byEsc = true; lostAt = -9e9; return; } lostAt = freedAt;        // Esc, or let go twice running: they mean it
    for (const ms of [0, 60, 200, 500]) setTimeout(() => { if (fps && view === 'cockpit' && !locked() && document.visibilityState === 'visible') { if (!document.hasFocus()) { window.focus(); $('view').focus({ preventScroll: true }); } grab(true); } }, ms);
  });
  addEventListener('keydown', e => { if (fps && !byEsc && view === 'cockpit' && !locked() && /^(Key[WASD]|Space|Arrow)/.test(e.code)) grab(true); });          // walking on takes it back too, unless Esc let it go
  addEventListener('keydown', e => { if (e.code === 'Escape') escAt = performance.now(); }, true);
  $('full').onclick = () => { wake(); $('full').blur(); const d = document; if (d.fullscreenElement) d.exitFullscreen(); else d.documentElement.requestFullscreen?.().then(() => { if (fps) grab(); }, () => { note = [w.t + 3, 'This page isn’t allowed to go full screen']; }); };
  document.addEventListener('fullscreenchange', () => { $('full').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; });
  if (!document.documentElement.requestFullscreen) $('full').hidden = true;
  $('view').addEventListener('click', () => { if (fps) grab(); });
  let toldStuck = false, stuckTill = -1;
  function chooseView(b, dt) {
    const u = Sim.me(w, ME), next = (watching ? spy && follow !== 'map' && !picking && !w.over && !Sim.isDead(w, b) : fps && !picking && !w.over && !Sim.isDead(w, u)) ? 'cockpit' : 'overhead';
    if (next !== view) { view = next; const inside = view === 'cockpit'; if (inside) { eye.yaw = b.aim; eye.pitch = -.08; eye.rise = null; } else { look = null; } document.body.classList.toggle('fps', inside); eye.chase = null; }
    const chase = view === 'cockpit' && !!Sim.KINDS[b.kind].ride; if (chase !== eye.chase || (chase && eye.was !== b.id)) {      // in or out of a machine
      if (chase) { eye.from.copy(cam.position); eye.ease = eye.chase === null || calm ? 0 : 1; eye.yaw = b.yaw; eye.pitch = -.14; eye.gap = 0; eye.stillFor = 0; } else if (eye.chase) eye.pitch = -.08;
      eye.chase = chase; eye.was = b.id; eye.rise = null; cam.near = view === 'cockpit' && !chase ? .12 : .5; document.body.classList.toggle('chase', chase); size(); showFov(false); }
    if (watching && view === 'cockpit') { const cut = spied !== b.id; if (cut) { spied = b.id; eye.rise = null; eye.gap = 0; eye.ease = 0; } const to = b.aim ?? b.yaw, d = Math.atan2(Math.sin(to - eye.yaw), Math.cos(to - eye.yaw)); eye.yaw = cut ? to : eye.yaw + d * Math.min(1, dt * 11); eye.pitch += ((chase ? -.16 : -.1) - eye.pitch) * Math.min(1, dt * 5); eye.stillFor = 0; } else spied = 0;       // looks where they look
    if (locked() && (!fps || watching || picking || w.over)) release();
    const loose = view === 'cockpit' && !watching && !isTouch() && !locked() && menu.hidden && performance.now() - freedAt > 650; $('free').hidden = !(loose && !watching && (lockable || w.t < stuckTill)); if (!lockable && !toldStuck && loose) { toldStuck = true; stuckTill = w.t + 7; $('free').innerHTML = 'Your browser won’t hold the mouse here<small>Move to the edge to keep turning, or try Full screen</small>'; }
    aimCursor(); document.body.classList.toggle('nocursor', view === 'cockpit' && !watching && !isTouch() && menu.hidden && !(loose && lockable)); if (!menu.hidden) $('mouse-log').textContent = 'Mouse: ' + mouseLog;
    if (view === 'cockpit' && !watching) { if (keys.ArrowLeft) eye.turn(-dt * 2.4, 0); if (keys.ArrowRight) eye.turn(dt * 2.4, 0); if (!lockable && !isTouch() && mouseSeen && menu.hidden) { const e = Math.abs(mouse.x) > .72 ? (Math.abs(mouse.x) - .72) / .28 * Math.sign(mouse.x) : 0; eye.turn(e * dt * 3, 0); } }
    const t = $('tView'), v = $('fpv'), say = fps ? 'Third person' : 'First person'; if (v.textContent !== say) v.textContent = t.textContent = say;
    const away = view === 'cockpit' && !Sim.padNear(w, u, 7); document.body.classList.toggle('nopanel', away);
  }

  /* ---------- controls ---------- */
  const keys = {}, press = { streak: false, use: false, build: false, jump: false, hit: false, fire: false, order: null }, held = { mouse: false, thumb: false }; let firing = false, stick = null, started = !!kept, note = null;
  const cv = $('view'), K = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
  const touchOn = () => document.body.classList.add('touch'); if (matchMedia('(pointer:coarse)').matches) touchOn();
  const isTouch = () => document.body.classList.contains('touch');
  addEventListener('keydown', e => { if (e.target.tagName === 'BUTTON' && e.code === 'Space') e.target.blur(); if (K[e.code] || e.code === 'Space') e.preventDefault(); wake(); started = true; if (!e.repeat) { if (e.code === 'KeyE') press.use = true; if (e.code === 'Space') press.jump = true; if (e.code === 'KeyQ') press.build = true; if (e.code === 'KeyF') press.hit = true; if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey) press.streak = true; const l = list[+e.key - 1]; if (l) press.order = l.id; } keys[e.code] = true; });
  addEventListener('keyup', e => { keys[e.code] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; firing = held.mouse = held.thumb = false; });
  let look = null;                                              // the finger that is looking around
  const point = e => { if (view === 'cockpit' && !watching && mouseSeen && (locked() || !lockable) && menu.hidden) eye.turn((locked() ? e.movementX : e.clientX - lastX) * .0024, (locked() ? e.movementY : e.clientY - lastY) * .0024); lastX = e.clientX; lastY = e.clientY; mouse.set(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2); mouseSeen = true; };
  addEventListener('pointermove', e => { if (e.pointerType !== 'touch') point(e); else if (look?.id === e.pointerId) { eye.turn((e.clientX - look.x) * .0062, (e.clientY - look.y) * .005); look.x = e.clientX; look.y = e.clientY; } else if (stick?.id === e.pointerId) { let x = (e.clientX - stick.x) / 45, y = (e.clientY - stick.y) / 45; const d = Math.max(1, Math.hypot(x, y)); stick.mx = x / d; stick.mz = y / d; $('stick').style.setProperty('--x', stick.mx * 32 + 'px'); $('stick').style.setProperty('--y', stick.mz * 32 + 'px'); } });
  cv.addEventListener('pointerdown', e => { cv.focus(); wake(); if (picking) return; started = true; if (watching) return touchView(e); if (view === 'cockpit' && e.pointerType === 'touch' && e.clientX > innerWidth * .45) { touchOn(); look = { id: e.pointerId, x: e.clientX, y: e.clientY }; return; } if (view === 'cockpit' && e.pointerType !== 'touch' && !locked() && lockable && !isTouch()) return; if (e.pointerType === 'touch') { touchOn(); stick = { id: e.pointerId, x: e.clientX, y: e.clientY, mx: 0, mz: 0 }; Object.assign($('stick').style, { display: 'block', left: e.clientX + 'px', top: e.clientY + 'px' }); $('stick').style.setProperty('--x', 0); $('stick').style.setProperty('--y', 0); } else { document.body.classList.remove('touch'); point(e); if (e.button === 2) held.mouse = press.hit = true; else firing = press.fire = true; } });
  addEventListener('mousedown', e => { if (e.target === cv && e.button === 2) held.mouse = true; if (e.target === cv && e.button === 0 && !watching && !(view === 'cockpit' && lockable && !locked())) firing = true; });   // second button while the first is down
  addEventListener('mouseup', e => { if (e.button === 2) held.mouse = false; else firing = false; });
  const lift = e => { if (look?.id === e.pointerId) { look = null; return; } if (stick?.id === e.pointerId) { stick = null; $('stick').style.display = 'none'; } else if (e.pointerType !== 'touch') firing = held.mouse = false; };
  addEventListener('pointerup', lift); addEventListener('pointercancel', lift); cv.addEventListener('contextmenu', e => e.preventDefault());
  $('tUse').onpointerdown = () => { wake(); started = true; press.use = true; }; $('tBuild').onpointerdown = () => { wake(); started = true; press.build = true; };
  $('streak-go').onclick = () => { wake(); press.streak = true; $('streak-go').blur(); };
  $('tJump').onpointerdown = () => { wake(); started = true; press.jump = true; };
  $('tHit').onpointerdown = () => { wake(); started = true; held.thumb = press.hit = true; }; for (const k of ['onpointerup', 'onpointercancel', 'onpointerleave']) $('tHit')[k] = () => { held.thumb = false; };
  let thumb = false; $('tFire').onpointerdown = e => { wake(); thumb = press.fire = true; if (view === 'cockpit' && !look) look = { id: e.pointerId, x: e.clientX, y: e.clientY }; };        // keep the thumb on Fire and slide it to aim
  $('fpv').onclick = () => { wake(); setFps(!fps); $('fpv').blur(); }; $('tView').onpointerdown = () => { wake(); touchOn(); setFps(!fps); };
  addEventListener('keydown', e => { if (e.code === 'KeyV' && !e.repeat && !picking) { if (watching) setSpy(!spy); else setFps(!fps); } });
  /* Watching: wheel, pinch, + and - or the buttons bring the camera nearer or further. In the whole-map view a drag moves it about.
     A click or tap that doesn't move still picks somebody to follow. */
  const over = cameras.overhead, fingers = new Map(); let dragged = 0;
  function zoomBy(k) { over.zoom = Math.max(.35, Math.min(1.7, over.zoom * k)); keepPan(); $('zIn').disabled = over.zoom <= .351; $('zOut').disabled = over.zoom >= 1.699; }
  function keepPan() { const m = Sim.mapOf(w).size * Math.max(0, Math.min(1, 1.25 - over.zoom)), d = Math.hypot(over.panX, over.panZ); if (d > m) { over.panX *= m / d; over.panZ *= m / d; } }
  function touchView(e) { if (e.pointerType === 'touch') touchOn(); if (!fingers.size) dragged = 0; fingers.set(e.pointerId, [e.clientX, e.clientY]); }
  addEventListener('pointermove', e => {
    const f = fingers.get(e.pointerId); if (!f || !watching) return; const dx = e.clientX - f[0], dy = e.clientY - f[1], other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
    if (other) { const was = Math.hypot(f[0] - other[0], f[1] - other[1]), now = Math.hypot(e.clientX - other[0], e.clientY - other[1]); dragged = 99; if (view !== 'cockpit' && was > 10 && now > 10) zoomBy(was / now); }
    else { dragged += Math.hypot(dx, dy); if (dragged > 8 && follow === 'map' && view !== 'cockpit') { const k = 31.5 * over.far * Math.tan(19 * Math.PI / 180) * 1.5 / innerHeight; over.panX -= dx * k; over.panZ -= dy * k * 1.25; keepPan(); } }
    f[0] = e.clientX; f[1] = e.clientY;
  });
  for (const k of ['pointerup', 'pointercancel']) addEventListener(k, e => { if (!fingers.delete(e.pointerId) || !watching || fingers.size) return; if (k === 'pointerup' && dragged <= 8 && view !== 'cockpit') pick(e.clientX, e.clientY); });
  cv.addEventListener('wheel', e => { if (!watching || picking) return; e.preventDefault(); if (view !== 'cockpit') zoomBy(Math.exp(Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 30 : 1))) * .0016)); }, { passive: false });
  addEventListener('keydown', e => { if (!watching || picking || !menu.hidden || view === 'cockpit') return; if (e.key === '+' || e.key === '=') zoomBy(1 / 1.18); if (e.key === '-' || e.key === '_') zoomBy(1.18); });
  $('zIn').onclick = () => { zoomBy(1 / 1.3); $('zIn').blur(); }; $('zOut').onclick = () => { zoomBy(1.3); $('zOut').blur(); }; $('wEyes').onclick = () => { wake(); setSpy(!spy); $('wEyes').blur(); };
  // Through somebody's eyes: whoever the camera is on, or the liveliest one if it was looking at the whole map. It stays with that one until you choose another.
  function setSpy(on) { spy = on; if (on) { if (typeof follow !== 'number') { follow = 'action'; const s = subject(), id = s && (Sim.person(s) ? s.id : s.driver); if (id) follow = id; } } }
   for (const k of ['onpointerup', 'onpointercancel', 'onpointerleave']) $('tFire')[k] = () => { thumb = false; };
  $('mute').onclick = () => { muted = !muted; wake(); label(); try { localStorage.setItem('yard-mute', muted ? '1' : '0'); } catch (e) {} };
  let benched = false;                                          // our headquarters fell and the match went on without us
  const restart = () => { w = fresh(); staged(); if (online() && !picking) Net.begin(); }, staged = () => { played = 0; faceHome(); if (Sim.me(w, ME)) eye.yaw = Sim.me(w, ME).aim; delete $('over').dataset.t; buildStage(); showSides(); showLadder(); if (benched) { benched = false; setWatch(false); started = false; } note = null; critAt = supplyAt = alarmAt = raidAt = -99; $('feed').textContent = ''; for (const [, m] of live) scene.remove(m.g); live.clear(); if (big) big.t = 99; for (const o of reds) o.t = 99; sweep(); document.activeElement?.blur?.(); };
  $('again').onclick = restart;
  function showSides() {
    document.body.classList.toggle('many', w.teams.length > 2); document.body.classList.toggle('range', w.teams.length === 1); for (const t of [2, 3, 4]) { $('s' + t).hidden = !w.teams.includes(t); $('plan' + t).hidden = !w.teams.includes(t); }
    const room = online() && Net.people.length > 0, H = room && split ? Math.max(1, present().length) : 1, B = Math.min(bots, 4 - H), n = Math.max(2, H + B), here = present();
    $('pick-practice').hidden = B > 0; $('pick-modes').classList.toggle('four', !B); for (const t of [1, 2, 3, 4]) { $('sides-' + t).setAttribute('aria-pressed', B === t - 1); $('sides-' + t).disabled = t - 1 > 4 - H; }
    for (const v of ['bowl', 'spinner']) $('map-' + v).setAttribute('aria-pressed', map === v); const ringy = map === 'spinner'; $('pick-skill').hidden = !B; for (const v of [1, 2, 3]) $('skill-' + v).setAttribute('aria-pressed', skill === v); $('pick-split').hidden = !room; $('split-no').setAttribute('aria-pressed', !split); $('split-yes').setAttribute('aria-pressed', split);
    const say = room && split ? here.length > 1 ? here.map((q, i) => `${q.name} is ${TEAMS[i + 1]}`).join(', ') + '.' : 'Everyone gets their own team. You’re Blue, and the first friend to join is Red.' : B ? '' : room ? 'Nobody to fight. Pick “Own teams” to play against each other.' : Net.can() ? 'No computer players: have a wander, or play online to face a friend.' : 'No computer players: just you and the crates.';
    $('pick-note').textContent = say; $('pick-note').hidden = !say;
    $('say-gold').textContent = `Grab them from the middle and bank ${n > 2 ? 'three' : 'five'}. Steal theirs.${ringy ? ' The racks move when the ring spins.' : ''}`; $('say-hq').textContent = ringy ? 'Yours starts behind your pad, then the ring takes it for a ride.' : n > 2 ? 'Lose yours and you’re out. The last one standing wins.' : room && split ? 'Knock down theirs before they get yours. Bring explosives.' : 'Red’s is at ten o’clock, yours at four. Bring explosives.'; $('say-kills').textContent = n > 2 ? 'Every team for itself. First to ten kills.' : 'First team to ten kills.'; if (ringy) $('say-kills').textContent += ' Mind the ring.';
  }
  for (const v of ['bowl', 'spinner']) $('map-' + v).onclick = () => { wake(); map = v; try { localStorage.setItem('yard-map', v); } catch (e) {} if (game === 'practice') game = 'gold'; restart(); };
  for (const v of [1, 2, 3]) $('skill-' + v).onclick = () => { wake(); skill = v; try { localStorage.setItem('yard-skill', v); } catch (e) {} restart(); };
  for (const v of [false, true]) $(v ? 'split-yes' : 'split-no').onclick = () => { wake(); split = v; if (game === 'practice') game = 'gold'; restart(); Net.update(); };
  $('pick-practice').onclick = () => { wake(); game = 'practice'; restart(); choose(false); if (fps) grab(); };
  for (const t of [1, 2, 3, 4]) $('sides-' + t).onclick = () => { wake(); bots = t - 1; if (game === 'practice') game = 'gold'; restart(); };
  showSides();
  const choose = on => { picking = on; $('fov-box').hidden = true; $('pick').hidden = !on; document.body.classList.toggle('picking', on); if (on) { $('over').hidden = true; setWatch(false); toggleMenu(false); started = false; } if (online()) on ? Net.lobby() : Net.begin(); };
  $('change').onclick = () => choose(true); $('reset').onclick = () => Net.role === 'guest' ? openNet(true) : choose(true);
  for (const g of ['gold', 'hq', 'kills']) $('pick-' + g).onclick = () => { wake(); game = g; restart(); choose(false); if (fps) grab(); };

  /* ---------- dev menu: ~ on a keyboard, or tap the score ---------- */
  let watching = !!saved?.watching, follow = saved?.follow || 'action', speed = 1, thoughts = false, star = null, starAt = -9; const cheats = { god: false, ammo: false };
  let dropFoe = false; const foeTeam = () => Sim.others(w, my)[0] || my, dropTeam = () => dropFoe ? foeTeam() : my, shutMenu = () => { toggleMenu(false); if (fps) grab(); };
  const menu = $('dev'), opts = {
    mode: [['watch', 'Watch the match', () => watching, () => setWatch(true)], ['join', 'Join the game', () => !watching, () => setWatch(false)]],
    game: [['gold', 'Golden crates', () => game === 'gold', () => { game = 'gold'; restart(); }], ['hq', 'Destroy the HQ', () => game === 'hq', () => { game = 'hq'; restart(); }], ['kills', 'First to 10 kills', () => game === 'kills', () => { game = 'kills'; restart(); }], ['practice', 'Shooting range', () => game === 'practice', () => { game = 'practice'; restart(); }]],
    rules: [['solo', 'Solo: start with one, build your crew', () => mode === 'solo', () => { mode = 'solo'; restart(); }], ['friends', 'Friends: 3 a side, back in 3 s', () => mode === 'friends', () => { mode = 'friends'; restart(); }]],
    sides: [1, 2, 3, 4].map(n => ['n' + n, ['None', '1 team', '2 teams', '3 teams'][n - 1], () => bots === n - 1, () => { bots = n - 1; if (game === 'practice') game = 'gold'; restart(); }]),
    map: [['bowl', 'The Bowl'], ['spinner', 'The Spinner']].map(([id, text]) => ['m-' + id, text, () => w.map === 'spinner' === (id === 'spinner') && game !== 'practice', () => { $('map-' + id).click(); }]),
    skill: [1, 2, 3].map(n => ['lv' + n, ['Easy', 'Normal', 'Hard'][n - 1], () => (w.skill || 3) === n, () => { skill = w.skill = n; try { localStorage.setItem('yard-skill', n); } catch (e) {} showSides(); }]),
    score: [['p-me', '+1 for us', null, () => Sim.cheat(w, ME, 'point', 0, my)], ['p-foe', '+1 for them', null, () => Sim.cheat(w, ME, 'point', 0, foeTeam())], ['win', 'We win', null, () => { Sim.cheat(w, ME, 'win', 0, my); shutMenu(); }], ['lose', 'They win', null, () => { Sim.cheat(w, ME, 'win', 0, foeTeam()); shutMenu(); }], ['new', 'New match', null, () => restart()]],
    ring: [['r-spin', 'Spin it now', null, () => { Sim.cheat(w, ME, 'ring', 'spin'); shutMenu(); }], ['r-hold', 'Keep it still', () => !!w.ring?.hold, () => Sim.cheat(w, ME, 'ring', 'hold')]],
    view: [['v-out', 'Third person', () => !(watching ? spy : fps), () => watching ? setSpy(false) : setFps(false)], ['v-in', 'First person', () => watching ? spy : fps, () => { if (watching) setSpy(true); else setFps(true); shutMenu(); }], ['v-mute', 'Sound', () => !muted, () => $('mute').click()]],
    camera: [['action', 'Follow the action', () => follow === 'action', () => { follow = 'action'; spy = false; }], ['whole', 'Whole map', () => follow === 'map', () => { follow = 'map'; spy = false; }], ['next', 'Next character', () => typeof follow === 'number', () => hop(1)]],
    side: [['s-me', 'My team', () => !dropFoe, () => { dropFoe = false; }], ['s-foe', 'An enemy team', () => dropFoe, () => { dropFoe = true; }]],
    packs: [['gift', 'Give me a pack', null, () => Locker.gift()], ['all', 'Unlock everything', null, () => Locker.all()], ['again', 'Start my collection over', null, () => Locker.again()]],
    streaks: [...Sim.STREAKS.map(q => ['k-' + q.id, q.name, null, () => { Sim.cheat(w, ME, 'streak', q.id, dropTeam()); shutMenu(); }]), ['k-mine', 'Load my three onto R', null, () => { for (const q of [...perks].reverse()) Sim.cheat(w, ME, 'ready', q); }]],
    speed: [0, .5, 1, 2, 4].map(n => ['s' + n, n ? n + '×' : 'Pause', () => speed === n, () => { speed = n; }]),
    cheats: [['god', 'Can’t be hurt', () => cheats.god, () => { cheats.god = !cheats.god; }], ['ammo', 'Endless ammo', () => cheats.ammo, () => { cheats.ammo = !cheats.ammo; }], ['heal', 'Heal me', null, () => Sim.cheat(w, ME, 'heal')], ['out', 'Knock me out', null, () => { Sim.cheat(w, ME, 'out'); shutMenu(); }], ['wipe', 'Knock out all enemies', null, () => Sim.cheat(w, ME, 'wipe')], ['think', 'Show AI plans', () => thoughts, () => { thoughts = !thoughts; }]],
    gun: Object.keys(Sim.GUNS).filter(g => !/cannon|mechgun|jeepgun|magnetgun/.test(g)).map(g => ['g-' + g, (g.endsWith('_x') ? 'Adv. ' : '') + ({ rocket: 'rockets', grenade: 'nades', nuke: 'Big One' }[base(g)] || base(g)), () => Sim.me(w, ME)?.gun === g, () => Sim.cheat(w, ME, 'gun', g)]),
    drop: [['mate', 'Mate', null, () => Sim.cheat(w, ME, 'mate', 0, dropTeam())], ...[['tank', 'Tank'], ['mech', 'Mech'], ['jeep', 'Jeep'], ['magnet', 'Magnet truck']].map(([id, text]) => [id, text, null, () => Sim.cheat(w, ME, 'machine', id, dropTeam())]), ['plain', 'Six crates', null, () => Sim.cheat(w, ME, 'crates')], ['crate', 'Red crate', null, () => Sim.cheat(w, ME, 'crate')], ['gcrate', 'Golden crate', null, () => Sim.cheat(w, ME, 'gold')], ['med', 'Medipack', null, () => Sim.cheat(w, ME, 'med')], ['abox', 'Ammo box', null, () => Sim.cheat(w, ME, 'ammo')]],
    pads: [[4, 'Stack 4'], [8, 'Fill it'], [0, 'Clear it']].map(([n, text]) => ['pad' + n, text, null, () => Sim.cheat(w, ME, 'pad', n, dropTeam())])
  };
  for (const k in opts) { const box = $('dev-' + k); for (const [id, text, , act] of opts[k]) { const b = document.createElement('button'); b.id = 'dev-' + id; b.textContent = text; b.onclick = () => { wake(); act(); b.blur(); showMenu(); }; box.append(b); } }
  function showMenu() { for (const k in opts) for (const [id, , on] of opts[k]) if (on) $('dev-' + id).setAttribute('aria-pressed', !!on()); $('dev-only').hidden = watching; $('dev-ringbox').hidden = !w.ring; }
  function toggleMenu(on = menu.hidden) { if (on) release(); menu.hidden = !on; if (on) showMenu(); }
  function setWatch(on) { if (!on && w.out[my] && !w.over && !picking) return; /* no way back in once our HQ is gone */ watching = on; $('wJoin').hidden = !!w.out[my]; started = true; star = null; document.body.classList.toggle('watch', on); if (!on) { for (const k in keys) keys[k] = false; firing = thumb = false; } }
  $('score').onclick = () => { if (Net.role !== 'guest') toggleMenu(); }; $('dev-close').onclick = () => { toggleMenu(false); if (fps) grab(); };
  // A press anywhere outside the menu closes it, and that press does nothing else.
  let shutBy = false; addEventListener('pointerdown', e => { shutBy = !menu.hidden && !menu.contains(e.target) && !$('score').contains(e.target); if (shutBy) { e.stopPropagation(); e.preventDefault(); toggleMenu(false); } }, true); for (const k of ['mousedown', 'click']) addEventListener(k, e => { if (!shutBy) return; e.stopPropagation(); e.preventDefault(); if (k === 'click') { shutBy = false; if (fps) grab(); } }, true);
  addEventListener('keydown', e => { if (e.code === 'Backquote' || e.key === '~' || e.key === '`') { e.preventDefault(); if (!picking && Net.role !== 'guest') toggleMenu(); } else if (e.code === 'Escape') toggleMenu(false); });
  document.body.classList.toggle('watch', watching); $('pick').hidden = !picking; document.body.classList.toggle('picking', picking);
  // who the camera is on while watching: the one you picked, or whoever is closest to a fight
  // Everyone you can watch, in order: blue, red, then the two wide views.
  const seats = () => [...w.teams.flatMap(t => w.units.filter(u => Sim.person(u) && u.team === t).map(u => u.id)), 'action', 'map'];
  function hop(step) { const l = spy ? seats().filter(q => typeof q === 'number') : seats(); if (!l.length) return; const i = l.indexOf(typeof follow === 'number' && !l.includes(follow) ? 'action' : follow); follow = l[(i + step + l.length) % l.length]; }
  function pick(x, y) {                                        // click or tap somebody to follow them
    let best = null, d = 70; for (const u of w.units) if (Sim.person(u)) { spot.set(u.x, G(u.x, u.z) + u.y + 1.4, u.z).project(cam); const q = Math.hypot((spot.x + 1) / 2 * innerWidth - x, (1 - spot.y) / 2 * innerHeight - y); if (q < d) { d = q; best = u.id; } } if (best !== null) follow = best;
  }
  $('wPrev').onclick = () => hop(-1); $('wNext').onclick = () => hop(1); $('wMap').onclick = () => { const was = follow === 'map' && !spy; follow = was ? 'action' : 'map'; spy = false; over.panX = over.panZ = 0; }; $('wJoin').onclick = () => setWatch(false);
  addEventListener('keydown', e => { if (!watching || !menu.hidden) return; if (e.code === 'ArrowRight' || e.code === 'KeyD' || e.code === 'Tab') { e.preventDefault(); hop(e.shiftKey ? -1 : 1); } else if (e.code === 'ArrowLeft' || e.code === 'KeyA') hop(-1); else if (e.code === 'KeyM') $('wMap').click(); });
  let lastTeam = 1;
  function say(text, team) { const el = document.createElement('div'); el.textContent = text; el.className = 'g' + team; $('feed').prepend(el); while ($('feed').children.length > 4) $('feed').lastChild.remove(); setTimeout(() => el.remove(), 6000); }
  function subject() {
    if (!watching) return Sim.body(w, ME); const ride = u => u.riding ? w.units.find(v => v.id === u.riding) || u : u, people = w.units.filter(Sim.person);
    if (typeof follow === 'number') { const u = people.find(u => u.id === follow) || w.dead.find(u => u.id === follow); if (u) { lastTeam = u.team; return ride(u); } const heir = people.find(v => v.team === lastTeam); follow = heir ? heir.id : 'action'; if (heir) return ride(heir); }
    if (!star || !people.includes(star) || w.t - starAt > 5) { const heat = u => { const v = ride(u), d = Math.min(30, ...Sim.foes(w, u.team).map(f => Math.hypot(f.x - v.x, f.z - v.z))); return d - (v !== u ? 5 : 0) - (u.gun === 'nuke' ? 6 : 0) - (u.carry === 'boom' ? 4 : 0) - (u === star ? 1.5 : 0); }; star = people.sort((a, b) => heat(a) - heat(b))[0]; starAt = w.t; }
    return star ? ride(star) : Sim.body(w, ME);
  }
  function feed(e) {
    const el = document.createElement('div'), part = (t, k) => { const q = document.createElement('b'); q.textContent = t; if (k) q.className = 't' + k; el.append(q); }, how = { slap: 'slap', crate: 'red crate', cannon: 'tank', mechgun: 'mech', jeepgun: 'jeep', magnetgun: 'magnet truck', nuke: 'Big One', cheat: 'cheat', k_hand: 'giant hand', k_rain: 'crate rain', k_giant: 'giant', k_tornado: 'tornado', k_ufo: 'UFO', k_chicken: 'chicken', k_banana: 'banana', k_mystery: 'mystery crate' }[base(e.gun)] || thing[base(e.gun)] || '';
    if (e.killer) { part(e.killer, e.kteam); el.append(' got '); } part(e.name, e.team); el.append(e.killer ? ` (${how})` : /^k_/.test(e.gun || '') ? ` lost to a ${how}` : ' blew up'); $('feed').prepend(el); while ($('feed').children.length > 4) $('feed').lastChild.remove(); setTimeout(() => el.remove(), 6000);
  }
  let hurtGlow = 0;

  function readInput() {
    if (watching) { press.use = press.build = press.jump = press.hit = press.fire = press.streak = false; press.order = null; return { mx: 0, mz: 0, ax: 0, az: 0, auto: true }; }
    const b = Sim.body(w, ME); let mx = stick?.mx || 0, mz = stick?.mz || 0, a = [0, 0];
    const inside = view === 'cockpit'; for (const k in K) if (keys[k] && !(inside && /Left|Right/.test(k))) { mx += K[k][0]; mz += K[k][1]; }
    if (inside) { const s = Math.sin(eye.yaw), c = Math.cos(eye.yaw), f = -mz, q = mx; mx = s * f - c * q; mz = c * f + s * q; a = eye.aim(b); }
    if (!inside)    [mx, mz] = spin(mx, mz);
    if (inside) {} else if (isTouch()) {}                                          // thumbs: the rules handle aim assist
    else if (mouseSeen) a = cameras[view].aim(b);
    const i = { mx, mz, ax: a[0], az: a[1], fire: firing || thumb || press.fire, use: press.use, streak: press.streak, build: press.build, order: press.order, look: inside ? eye.look(b) : null, assist: isTouch() && !inside, jump: press.jump, hit: !!keys.KeyF || held.mouse || held.thumb || press.hit }; press.use = press.build = press.jump = press.hit = press.fire = press.streak = false; press.order = null; return i;
  }

  /* ---------- words on screen ---------- */
  // each recipe drawn as the little stack you need to build
  function shape(l) {
    const red = i => l.needs && i === 5 ? ' h' : '', P = (...p) => p.map(q => q.join()).join(' ');
    return `<svg viewBox="0 0 40 40" aria-hidden="true">${[...l.cells].sort((a, b) => (a > 3) - (b > 3) || (a % 2 + (a % 4 >> 1)) - (b % 2 + (b % 4 >> 1))).map(i => {
      const a = i % 2, b = i % 4 >> 1, x = 20 + (a - b) * 9, y = 20 + (a + b) * 5 - (i > 3 ? 10 : 0);
      return `<polygon class="a${red(i)}" points="${P([x, y - 5], [x + 9, y], [x, y + 5], [x - 9, y])}"/><polygon class="b${red(i)}" points="${P([x - 9, y], [x, y + 5], [x, y + 15], [x - 9, y + 10])}"/><polygon class="c${red(i)}" points="${P([x + 9, y], [x, y + 5], [x, y + 15], [x + 9, y + 10])}"/>`; }).join('')}</svg>`;
  }
  let list = [], cells = []; const tags = new Map();             // the recipes along the bottom: only what we brought
  function showLadder() {
    list = Sim.inDeck(Sim.crewPad(w, my)); if (list.length > 12) list = list.filter(l => l.id !== 'mate'); $('ladder').style.setProperty('--n', list.length); $('ladder').classList.toggle('lots', list.length > 10);
    $('ladder').innerHTML = list.map(l => `<li><button id="order-${l.id}" aria-label="Order the crew to build: ${l.name}">${shape(l)}${l.name}</button></li>`).join('');
    cells = [...$('ladder').querySelectorAll('button')]; cells.forEach((c, i) => { c.onclick = () => { wake(); started = true; press.order = list[i].id; c.blur(); }; });
  }
  /* ---------- loadout: what to bring ---------- */
  const about = { blaster: 'Cheap and quick to build. Fine at everything.', rocket: 'Blast that throws people. Cracks machines and HQs.', minigun: 'A stream of bullets. Eats ammo.', shotgun: 'Brutal up close, useless far away.', grenade: 'Lobs over rocks. Good against stacks and HQs.', nuke: 'One shot, huge blast. Needs a red crate.', tank: 'Slow, tough, explosive shells.', mech: 'The biggest thing here. Needs a red crate, soft at the back.',
    hook: 'Yanks people, crates and stacks to you, from wherever you point. Hardly hurts.', flame: 'Sets people alight. Five steps at most.', sniper: 'Two hits from right across the bowl. Slow to reload.', jeep: 'Fastest thing here, light gun, thin armour.', magnet: 'Hauls crates home, pulls their stacks apart, shoves people away. Not a weapon.' };
  let draft = [...deck]; const owns = id => Locker.has(Locker.state, id);
  $('deck-list').innerHTML = Sim.LADDER.filter(l => l.pts).map(l => `<li><button id="bring-${l.id}" aria-pressed="false">${shape(l)}<span><b>${{ grenade: 'Grenades', hook: 'Hook gun', flame: 'Flamethrower', magnet: 'Magnet truck' }[l.id] || l.name}</b><em>${about[l.id]}</em><small>${l.n} ${l.n === 1 ? 'crate' : 'crates'}</small></span><i>${l.pts}</i></button></li>`).join('');
  function showDeck() {
    const c = Sim.checkDeck(draft); for (const l of Sim.LADDER) if (l.pts) { const b = $('bring-' + l.id), o = owns(l.id); b.setAttribute('aria-pressed', draft.includes(l.id)); b.disabled = !o; b.querySelector('small').textContent = o ? `${l.n} ${l.n === 1 ? 'crate' : 'crates'}` : 'Comes in packs. Try it in the shooting range (0 computer teams).'; }
    $('deck-points').textContent = `${c.pts} of ${Sim.DECK.points} points`; $('deck-count').textContent = `${c.n} of ${Sim.DECK.slots} items`; $('deck-bar').style.width = Math.min(100, c.pts / Sim.DECK.points * 100) + '%'; $('deck').classList.toggle('over', c.pts > Sim.DECK.points || c.n > Sim.DECK.slots);
    $('deck-say').textContent = c.why || (c.pts < Sim.DECK.points && c.n < Sim.DECK.slots ? `${Sim.DECK.points - c.pts} ${Sim.DECK.points - c.pts === 1 ? 'point' : 'points'} left to spend` : 'Ready to go'); $('deck-done').disabled = !c.ok;
    const now = Sim.checkDeck(deck); $('deck-open').querySelector('em').textContent = `${now.n} items, ${now.pts} of ${Sim.DECK.points} points`; $('deck-mini').innerHTML = Sim.inDeck({ deck }).map(shape).join('');
  }
  const openDeck = on => { $('deck').hidden = !on; $('pick').hidden = on || !picking; if (on) { draft = [...deck]; $('deck').scrollTop = 0; } showDeck(); };
  for (const l of Sim.LADDER) if (l.pts) $('bring-' + l.id).onclick = () => { draft = draft.includes(l.id) ? draft.filter(i => i !== l.id) : [...draft, l.id]; showDeck(); };
  $('deck-open').onclick = () => { wake(); openDeck(true); }; $('deck-back').onclick = () => openDeck(false);
  $('deck-done').onclick = () => { deck = [...draft]; Locker.setDeck(deck); openDeck(false); };
  $('deck-start').onclick = () => { draft = [...Sim.DECK.start]; showDeck(); }; $('deck-luck').onclick = () => { draft = Sim.dealDeck(Math.random, owns).filter(i => i !== 'mate'); showDeck(); };
  showDeck(); showLadder();

  /* ---------- killstreaks: which three to bring ---------- */
  const streakSay = { mystery: 'An advanced weapon, a pile of health, or a very short fuse.', banana: 'Ten peels all over the ground. Tanks slide too.', chicken: 'Chases and pecks the other side. Nobody left? It comes for you.', hand: 'Slaps everything under it across the bowl, stacks and all.', rain: 'Red crates fall from the sky. About half are already lit.', moon: 'Everyone floats and slaps send people flying, for 12 seconds.', giant: 'Three times the size, four times the health, bare hands. 15 seconds.', tornado: 'Wanders where it likes, throwing people, tanks and crates.', ufo: 'Beams people up and drops them somewhere else. Three trips.' }, streakName = id => Sim.STREAKS.find(q => q.id === id)?.name || '';
  function showPerks() {
    $('perks-open').querySelector('em').textContent = 'For 2, 3 and 5 kills'; $('perks-mini').replaceChildren(...perks.map(id => pic(photo('streak', id)))); if ($('perks').hidden) return;
    $('perks-list').replaceChildren(...Sim.LEVELS.flatMap(n => { const ol = el('ol'); ol.append(...Sim.STREAKS.filter(q => q.n === n).map(q => { const li = el('li'), b = el('button'), s = el('span'); b.id = 'perk-' + q.id; b.setAttribute('aria-pressed', perks.includes(q.id)); s.append(el('b', '', q.name), streakSay[q.id]); b.append(pic(photo('streak', q.id)), s); b.onclick = () => { Locker.setPerks(Sim.checkPicks([q.id, ...perks.filter(p => Sim.STREAKS.find(x => x.id === p).n !== n)])); $('perk-' + q.id).focus(); }; li.append(b); return li; })); return [el('h3', '', `${n} kills`), ol]; }));
  }
  const openPerks = on => { $('perks').hidden = !on; $('pick').hidden = on || !picking; if (on) $('perks').scrollTop = 0; showPerks(); };
  $('perks-open').onclick = () => { wake(); openPerks(true); }; $('perks-back').onclick = () => openPerks(false);
  let bannerTill = 0; function banner(text, sub, team) { const b = $('banner'); b.hidden = true; void b.offsetWidth; b.className = 't' + team; b.firstChild.textContent = text; b.lastChild.textContent = sub; b.hidden = false; bannerTill = performance.now() + 2300; }
  function streakHud(u, b, dead) {
    if (!$('banner').hidden && performance.now() > bannerTill) $('banner').hidden = true; const on = !!w.picks && !watching && !picking && !w.over && !(dead && !u.ready?.length); $('streak').hidden = !on; if (!on) return;
    [...$('streak-pips').children].forEach((p, i) => p.classList.toggle('on', i < (u.streak || 0))); const r = u.ready || [], go = $('streak-go'), say = r.length ? streakName(r.at(-1)) + (r.length > 1 ? ` +${r.length - 1}` : '') : ''; go.hidden = !say || dead; if (go.lastChild.textContent !== say) go.lastChild.textContent = say;
    const left = [u.big ? `Giant: ${Math.max(0, Math.ceil(u.big - w.t))} s` : '', w.moon > w.t ? `Low gravity: ${Math.ceil(w.moon - w.t)} s` : ''].filter(Boolean).join('  '); $('streak-now').hidden = !left; put('streak-now', left);
  }

  /* ---------- packs and the locker ---------- */
  // Little pictures of the real models, taken once each when first needed.
  const shots = {}; let snap = null;
  function photo(kind, id) {
    const key = kind + id; if (shots[key]) return shots[key];
    try {
      if (!snap) { const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true }); r.outputEncoding = THREE.LinearEncoding; r.setSize(200, 160, false); const sc = new THREE.Scene(), l = new THREE.DirectionalLight(0xffffff, .5); l.position.set(3, 5, 6); sc.add(l, new THREE.HemisphereLight(0xffffff, 0xaab8d0, .55)); snap = { r, sc, c: new THREE.PerspectiveCamera(28, 1.25, .1, 60) }; }
      let g = new THREE.Group(), turn = .55, up = .32; const u = { team: 1, kind: 'guy' };
      if (kind === 'crate') g.add(blockModel('gold').g || blockModel('gold'));
      else if (kind === 'streak') { g = streakPhoto(id); turn = id === 'hand' ? 2.9 : .5; }
      else if (kind === 'gear') { g = ({ mech, magnet, tank, jeep }[id]?.(u).g) || gunModel(id); if (!Sim.KINDS[id]) turn = 1.1; }
      else if (kind === 'hat' || kind === 'face') { const m = dress(crew(u), TEAM[1], { [kind]: id }); g = m.head; m.top.remove(g); g.position.set(0, 0, 0); turn = .45; up = .16; }
      else if (kind === 'paint') { g = id ? gunModel('minigun', id) : gunModel('minigun'); turn = 1.1; }
      else { const P = { confetti: rain, popcorn: [0xfff6d8, 0xffd980], slime: [0x6fe03a, 0x2f9c1e], coins: [0xffc928, 0xfff0a0], fireworks: [0xff5aa8, 0xffd23f, 0x2f8cf0, 0xffffff] }[id] || [C.red, C.white, C.ink]; for (let i = 0; i < 46; i++) { const a = i * 2.4, h = 1 - 2 * (i + .5) / 46, R = (id === 'fireworks' ? 1.5 : .5 + (i * 37 % 10) / 9) , q = Math.sqrt(1 - h * h), k = .13 + (i * 13 % 7) * .025; box(g, P[i % P.length], k, k, k, Math.cos(a) * q * R, h * R, Math.sin(a) * q * R).rotation.set(i, i * 2, 0); } }
      const hold = new THREE.Group(); hold.add(g); hold.rotation.y = turn; snap.sc.add(hold); hold.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(hold), c = b.getCenter(new THREE.Vector3()), R = b.getSize(new THREE.Vector3()).length() / 2;
      const d = R / Math.sin(14 * Math.PI / 180) * .92; snap.c.position.set(c.x, c.y + Math.sin(up) * d, c.z + Math.cos(up) * d); snap.c.lookAt(c); snap.r.render(snap.sc, snap.c); shots[key] = snap.r.domElement.toDataURL(); snap.sc.remove(hold); return shots[key];
    } catch (e) { return ''; }
  }
  const gearName = { grenade: 'Grenades', nuke: 'Big One', magnet: 'Magnet truck', mech: 'Mech', sniper: 'Sniper' }, gearSay = { hat: 'Headgear for your character', face: 'For your character’s face', paint: 'Painted on your whole crew’s weapons', burst: 'Goes off when you knock someone out' };
  const facts = id => { const l = Locker.look(id); return l ? { kind: l.slot, name: l.name, tag: Locker.RARE[l.rare], cls: 'r' + l.rare, say: gearSay[l.slot] } : { kind: 'gear', name: gearName[id], tag: Sim.KINDS[id] ? 'New vehicle' : 'New weapon', cls: 'gear', say: `${about[id]} ${Sim.byId(id).pts} points.` }; };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const pic = f => { const i = el('img'); i.alt = ''; i.src = f; return i; };
  const toGo = () => Locker.FULL - Locker.state.earned % Locker.FULL, waiting = () => Locker.packs(Locker.state), full = () => !Locker.missing(Locker.state).length;
  const packLine = () => full() ? 'You have everything!' : waiting() ? `${waiting()} ${waiting() === 1 ? 'pack' : 'packs'} to open` : toGo() === 1 ? 'Play 1 more game to next pack' : '1 more win to next pack';
  const pips = () => { const p = el('p', 'pips'); const n = waiting() || full() ? Locker.FULL : Locker.state.earned % Locker.FULL; for (let i = 0; i < Locker.FULL; i++) p.append(el('i', i < n ? 'on' : '')); return p; };
  function showLocker() {
    const s = Locker.state; $('locker-say').textContent = `${s.own.length} of ${Locker.ALL.length} collected`; $('locker-next').textContent = packLine(); $('locker-pips').replaceChildren(pips()); $('locker-pack').hidden = !waiting(); $('locker-where').textContent = Locker.where === 'account' ? 'Saved privately to your Claude account' : 'Saved in this browser only';
    $('locker-list').replaceChildren(...Object.keys(Locker.SLOTS).map(slot => { const sec = el('section'); sec.append(el('h3', '', Locker.SLOTS[slot])); const ol = el('ol');
      for (const l of [{ id: '', name: { hat: 'Hard hat', face: 'Nothing', paint: 'Factory paint', burst: 'Plain' }[slot], rare: -1 }, ...Locker.LOOKS.filter(l => l.slot === slot)]) {
        const got = !l.id || s.own.includes(l.id), li = el('li'), b = el('button', got ? 'r' + l.rare : 'locked'); b.id = 'wear-' + slot + '-' + (l.id || 'none'); b.disabled = !got; b.setAttribute('aria-pressed', (s.wear[slot] || '') === l.id);
        b.append(pic(photo(slot, l.id)), el('b', '', l.name), el('small', '', !l.id ? 'Standard' : got ? Locker.RARE[l.rare] : 'In packs')); b.onclick = () => { wake(); Locker.wear(slot, l.id); sound('take'); $(b.id)?.focus({ preventScroll: true }); }; li.append(b); ol.append(li); }
      sec.append(ol); return sec; }));
  }
  const openLocker = on => { $('locker').hidden = !on; $('pick').hidden = on || !picking; if (on) { showLocker(); $('locker').scrollTop = 0; } showPackButtons(); };
  function showPackButtons() { $('locker-open').querySelector('em').textContent = packLine(); $('locker-open').classList.toggle('ready', waiting() > 0); $('over-open').hidden = !waiting(); $('over-pack').querySelector('span').textContent = packLine(); $('over-pips').replaceChildren(pips()); }
  $('locker-open').onclick = () => { wake(); openLocker(true); }; $('locker-back').onclick = () => openLocker(false);
  // Opening one: three slaps, like everything else around here. Then choose.
  let slaps = 0, chosen = null, cameFrom = null;
  function openPack(from) {
    if (!waiting()) return; cameFrom = from || cameFrom; slaps = 0; chosen = null; $('pack').hidden = false; $('locker').hidden = true; $('pick').hidden = true; const b = $('pack-crate'); b.hidden = false; b.className = ''; b.replaceChildren(pic(photo('crate', ''))); $('pack-title').textContent = 'Slap it open!'; $('pack-say').textContent = '☆☆☆'; $('pack-cards').replaceChildren(); $('pack-foot').hidden = true; b.focus({ preventScroll: true });
  }
  const closePack = () => { $('pack').hidden = true; if (cameFrom === 'over') { showPackButtons(); } else openLocker(true); };
  $('pack-crate').onclick = () => {
    wake(); if (slaps >= 3) return; slaps++; slapSound(1, slaps); const b = $('pack-crate'); b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); b.style.setProperty('--tilt', (slaps % 2 ? -1 : 1) * (6 + slaps * 3) + 'deg'); $('pack-say').textContent = '★'.repeat(slaps) + '☆'.repeat(3 - slaps);
    if (slaps === 3) { b.classList.add('burst'); sound('built'); setTimeout(showCards, calm ? 0 : 330); }
  };
  function showCards() {
    $('pack-crate').hidden = true; $('pack-title').textContent = 'Pick one'; $('pack-say').textContent = 'The others go back and can turn up again.';
    $('pack-cards').replaceChildren(...Locker.offer(Locker.state).map((id, i) => { const f = facts(id), li = el('li'), b = el('button', f.cls); b.id = 'card-' + id; b.style.animationDelay = i * .1 + 's'; b.setAttribute('aria-pressed', false); b.append(el('i', '', f.tag), pic(photo(f.kind, id)), el('b', '', f.name), el('span', '', f.say)); b.onclick = () => { chosen = id; sound('take'); for (const c of $('pack-cards').querySelectorAll('button')) c.setAttribute('aria-pressed', c === b); $('pack-take').disabled = false; $('pack-take').textContent = `Take the ${f.name}`.replace('the Grenades', 'grenades').replace('the Horned', 'the horned'); }; li.append(b); return li; }));
    foot([['pack-take', 'Choose a card', take, true]]); $('pack-take').disabled = true;
  }
  function foot(list) { $('pack-foot').hidden = false; $('pack-foot').replaceChildren(...list.map(([id, text, act, main]) => { const b = el('button', main ? 'main' : '', text); b.id = id; b.onclick = () => { wake(); act(); }; return b; })); }
  function take() {
    const id = chosen, f = facts(id); if (!id || !Locker.take(id)) return; sound('banked'); $('pack-title').textContent = 'It’s yours!'; $('pack-say').textContent = f.kind === 'gear' ? 'Add it to your loadout before the next match.' : ''; for (const li of [...$('pack-cards').children]) if (li.firstChild.id !== 'card-' + id) li.remove(); else { li.firstChild.disabled = true; li.firstChild.classList.add('won'); }
    foot([...(f.kind === 'gear' ? [['pack-use', 'Edit loadout', () => { $('pack').hidden = true; if (!picking) choose(true); openDeck(true); }, true]] : [['pack-use', f.kind === 'burst' || f.kind === 'paint' ? 'Use it now' : 'Wear it now', () => { Locker.wear(f.kind, id); waiting() ? openPack() : closePack(); }, true]]), ...(waiting() ? [['pack-more', `Open another (${waiting()})`, () => openPack()]] : []), ['pack-done', 'Done', closePack]]);
  }
  $('locker-pack').onclick = () => { wake(); openPack('locker'); }; $('over-open').onclick = () => { wake(); openPack('over'); };
  // What a match is worth. You have to have played it, not watched it.
  let played = 0, paid = !!w.over;
  function settle() {
    if (!w.over) { paid = false; if (!watching && !picking && started) played += 1 / 60; return; } if (paid) return; paid = true; const won = w.over.team === my, met = !w.bots || w.bots.length > 0 || new Set(Object.keys(w.players).map(p => Sim.me(w, p)?.team)).size > 1, counts = met && w.game !== 'practice' && (played > 40 || benched), before = waiting(); played = 0; if (full()) return showPackButtons();
    if (counts) Locker.earn(won); showPackButtons(); if (!counts) $('over-pack').querySelector('span').textContent = met ? 'Play the match yourself to earn packs' : 'Nobody to beat, so no pack this time'; else if (waiting() > before) $('over-pack').querySelector('span').textContent = won ? 'You won a pack!' : 'That makes three: you earned a pack!';
  }
  let lastWear = ''; onLocker = () => { const d = mine4(); if (d.join() !== deck.join()) deck = d; perks = Sim.checkPicks(Locker.state.perks); showPerks(); const o = JSON.stringify([localWear(), deck, perks]); if (Net.role && o !== lastWear) Net.rewear(); lastWear = o; if ($('deck').hidden) draft = [...deck]; showDeck(); showPackButtons(); if (!$('locker').hidden) showLocker(); };
  showPackButtons(); showPerks();
  const thing = { blaster: 'blaster', rocket: 'rocket launcher', minigun: 'minigun', grenade: 'grenade launcher', shotgun: 'shotgun', nuke: 'Big One', mate: 'new mate', tank: 'tank', mech: 'mech', hook: 'hook gun', flame: 'flamethrower', sniper: 'sniper rifle', jeep: 'jeep', magnet: 'magnet truck' }; let lastHint = '';
  const stars = u => u.slaps && w.t - u.slapAt < Sim.MELEE.window ? ' ' + '★'.repeat(u.slaps) + '☆'.repeat(Sim.MELEE.combo - u.slaps) : '';
  const hqTags = {};
  const rounds = { blaster: 'shots', rocket: 'rockets', minigun: 'bullets', grenade: 'grenades', shotgun: 'shells', cannon: 'shells', mechgun: 'rounds', nuke: 'big ones', hook: 'hooks', flame: 'fuel', sniper: 'bullets', jeepgun: 'rounds', magnetgun: 'pulls' };
  const meTag = document.createElement('div'); meTag.className = 'tag mine'; $('tags').append(meTag);
  const put = (id, text) => { const e = $(id); if (e.textContent !== text) e.textContent = text; };
  let hpWas = 0;
  function hud(u, b, dead) {
    const on = view === 'cockpit' && (watching || !dead); $('hud').hidden = !on; $('aim').hidden = on && !!eye.chase && !(Sim.GUNS[b.gun] && b.ammo > 0); if (!on) return;
    const hp = Math.max(1, Math.ceil(b.hp / b.max * 100)), g = Sim.GUNS[b.gun], busy = !!b.carry; $('hud-hp').classList.toggle('low', hp <= 30); if (hp < hpWas) { $('hud-hp').classList.remove('hit'); void $('hud-hp').offsetWidth; $('hud-hp').classList.add('hit'); } hpWas = hp;
    put('hp-now', String(hp)); $('hp-bar').style.width = hp + '%'; put('hp-what', eye.chase ? thing[b.kind][0].toUpperCase() + thing[b.kind].slice(1) : stars(b).trim() || 'Health');
    const name = busy ? b.carry === 'gold' ? 'Golden crate' : b.carry === 'boom' ? 'Red crate' : 'Crate' : !g ? 'No weapon' : { cannon: 'Cannon', mechgun: 'Mech guns', jeepgun: 'Jeep gun', magnetgun: 'Magnet' }[base(b.gun)] || (n => n[0].toUpperCase() + n.slice(1))(thing[base(b.gun)]);
    put('ammo-what', (g && !busy && b.gun.endsWith('_x') ? 'Advanced ' + (name === 'Big One' ? name : name.toLowerCase()) : name)); put('ammo-now', g && !busy ? String(b.ammo) : '–'); put('ammo-max', g && !busy ? '/ ' + g.max : ''); $('hud-ammo').classList.toggle('low', !!g && !busy && b.ammo <= g.block * .3);
    let shut = false; if (eye.chase && g) { const P = eye.mark(b), E = [b.x, G(b.x, b.z) + b.y + eye.eye(b), b.z], d = P.map((v, i) => v - E[i]), n = Math.hypot(...d) || 1; shut = Sim.scan(w, b.team, E, d.map(v => v / n), .5) < n - 1.6; }       // the camera can see over things the guns can't
    $('aim').classList.toggle('shut', shut); $('aim').style.backgroundImage = eye.chase && !shut ? sightFor(watching ? b.team : my) : '';
  }
  function words() {
    const u = Sim.me(w, ME), dead = Sim.isDead(w, u), pad = Sim.padNear(w, u, 4.6) || Sim.crewPad(w, u.team), n = Sim.count(pad), r = Sim.recipe(pad), t = dead ? null : Sim.useTarget(w, u), T = isTouch(), verb = { place: 'Stack', drop: 'Drop', grab: 'Grab', take: t?.pad?.team === u.team ? 'Take' : 'Swipe', steal: 'Steal', arm: u.gun === t?.gun?.gun ? 'Ammo' : u.gun ? 'Swap' : 'Pick up', enter: t?.unit?.team === u.team ? 'Get in' : 'Hijack', exit: 'Get out' }[t?.what] || 'Grab', E = T ? verb : 'E', body = Sim.body(w, ME), B = T ? 'Build' : 'Q', a = s => (/^Rocket/.test(s) ? 'rocket launcher' : s === 'Nades' ? 'grenade launcher' : s.toLowerCase());
    let h;
    if (w.over) h = w.over.team === u.team ? 'You did it!' : 'So close. One more?';
    else if (watching) h = '';
    else if (dead) h = `Knocked out. Back in ${Math.max(1, Math.ceil(u.back))}.`;
    else if (note && note[0] > w.t) h = note[1];
    else if (!started) h = `${w.game === 'practice' ? 'Shooting range: no enemies, just targets' : w.game === 'gold' ? `Bank ${w.goal} golden crates to win` : w.game === 'hq' ? w.teams.length > 2 ? 'Be the last HQ standing' : `Destroy the ${TEAMS[Sim.others(w, my)[0]] || 'other'} HQ to win` : `First to ${w.goal} kills`}. ${view === 'cockpit' ? T ? 'Left thumb walks, right thumb looks.' : 'Click, then WASD and mouse.' : T ? 'Drag to walk.' : 'Click, then use WASD.'}`;
    else if (u.carry === 'gold') h = T ? 'Take it to the gold rack by your pad, or throw it in' : 'Take it to the gold rack by your pad, or click to throw it';
    else if (t?.what === 'steal') h = t.locked ? 'Just banked. Locked for a few seconds.' : `${E} steals a golden crate!`;
    else if (t?.what === 'grab' && t.block.type === 'gold') h = `${E} picks up the golden crate`;
    else if (u.riding && body.kind === 'magnet' && body.ammo) h = T ? 'Fire pulls in crates or a stack' : 'Click to pull in crates or a stack. E climbs out.';
    else if (u.riding) h = !body.ammo ? `Out of ammo. ${T ? 'Slap' : 'F'} smashes blocks for more.` : T ? 'Hold Fire. Slap smashes blocks.' : 'Hold click to fire. F smashes blocks. E climbs out.';
    else if (u.carry && u.load?.fuse !== undefined) h = t?.what === 'place' ? `${T ? 'Stack it and build' : 'E stacks it, then Q'}, or ${T ? 'throw it' : 'click to throw it'}!` : T ? 'It’s going to blow! Throw it!' : 'It’s going to blow! Click to throw it!';
    else if (u.carry === 'boom' && t?.what !== 'place') h = 'Explosive! Build with it for an advanced weapon.';
    else if (t?.what === 'place') h = t.pad.plan?.ordered ? `${E} adds it to the crew’s stack` : T ? view === 'cockpit' ? 'Look at the corner you want, then Stack' : 'Step round the pad to pick a corner' : view === 'cockpit' ? 'E stacks it. Look at the corner you want.' : 'E stacks it. Point the mouse to pick a corner.';
    else if (u.carry) h = n >= Sim.FULL ? 'The pad is full' : 'Carry it to your pad, or throw it';
    else if (t?.what === 'enter') h = t.unit.team === u.team ? `${E} climbs into the ${thing[t.unit.kind]}` : `${E} hijacks their ${thing[t.unit.kind]}!`;
    else if (t?.what === 'take' && t.pad.team !== u.team) h = `${T ? 'Tap Swipe' : 'E'} to pull a crate off ${TEAMS[t.pad.team]}’s stack. Then throw it!`;
    else if (t?.what === 'arm') { const nm = g => `${g.endsWith('_x') ? 'advanced ' : ''}${{ rocket: 'rocket launcher', grenade: 'grenade launcher', nuke: 'Big One', hook: 'hook gun', flame: 'flamethrower', sniper: 'sniper rifle' }[base(g)] || base(g)}`, left = t.gun.dropped ? t.gun.ammoLeft : Sim.GUNS[t.gun.gun].start; h = u.gun === t.gun.gun ? `${T ? 'Tap Ammo' : 'E'} to take what’s left in it` : u.gun ? `${T ? 'Tap Swap' : 'E'} to trade your ${nm(u.gun)} for the ${nm(t.gun.gun)} (${left} left)` : `${T ? 'Tap Pick up' : 'E'} for the ${nm(t.gun.gun)}`; }
    else if (u.gun === 'nuke' && !u.ammo) h = 'Boom.';
    else if (u.gun && !u.ammo && !(t?.what === 'grab')) h = 'Out of ammo. Slap a block until it breaks.';
    else if (r) h = r.id === 'mech' ? `${B} ${T ? 'makes' : 'builds'} ${pad.cells.filter(c => c === 'boom').length > 1 ? 'a powered-up' : 'the'} mech!` : Sim.isHot(pad) ? `${B} ${T ? 'makes' : 'builds'} ${r.needs ? 'the Big One' : r.make === 'weapon' ? 'an advanced ' + a(r.name) : 'a powered-up ' + a(r.name)}!` : `${B} ${T ? 'makes' : 'builds'} a ${a(r.name)}, or keep stacking`;
    else if (Sim.shapeOf(pad)?.needs && Sim.padNear(w, u, 4.6)) h = 'This shape needs a red crate in it';
    else if (n && Sim.padNear(w, u, 4.6)) h = 'This shape makes nothing yet. Match one below.';
    else if (t?.what === 'grab') h = T ? 'Grab it to build, or slap or shoot it for ammo' : 'E grabs it to build. Slap or shoot it for ammo.';
    else if (!u.gun) h = 'Crates land in the middle. Go and grab one.';
    else h = T ? 'Hold Fire to shoot' : 'Hold click to shoot';
    if (T && $('tUse').textContent !== verb) $('tUse').textContent = verb;
    if (T) { $('tUse').classList.toggle('dim', !t); $('tBuild').classList.toggle('dim', !r || !!u.riding); $('tHit').classList.toggle('dim', !!u.carry); const ft = u.carry ? 'Throw' : 'Fire'; if ($('tFire').textContent !== ft) $('tFire').textContent = ft; $('tJump').classList.toggle('dim', !!Sim.KINDS[body.kind].wheels); }
    if (h !== lastHint) { $('hint').textContent = lastHint = h; $('hint').hidden = !h; }
    if (watching) { const f = typeof follow === 'number' && w.units.concat(w.dead).find(v => v.id === follow), name = f ? f.name : follow === 'map' ? 'Whole map' : 'Following the action'; if ($('wName').textContent !== name) $('wName').textContent = name; $('wName').className = f ? 't' + f.team : ''; const eyes = spy ? 'Third person' : 'First person'; if ($('wEyes').textContent !== eyes) $('wEyes').textContent = eyes; $('wMap').textContent = follow === 'map' ? 'Close up' : 'Whole map'; }
    const gold = w.game === 'hq' ? Sim.others(w, my).map(t => { const q = Sim.hqOf(w, t); return { x: q.x, z: q.z, team: t, d: Math.hypot(q.x - body.x, q.z - body.z) }; }).sort((a, b) => a.d - b.d)[0] : Sim.goldNow(w), arrow = $('arrow'); let away = false;     // an arrow at the edge when the golden crate is off screen
    if (gold && !w.over && !picking && !(w.game === 'hq' && watching)) { spot.set(gold.x, G(gold.x, gold.z) + 1.5, gold.z).project(cam); if (spot.z > 1) { spot.x *= -9; spot.y = -Math.abs(spot.y) - 2; } const m = Math.max(Math.abs(spot.x), Math.abs(spot.y)); away = m > .96; if (away) { const a = Math.atan2(-spot.y, spot.x), hx = innerWidth / 2 - 44, hy = innerHeight / 2 - 44, k = Math.min(hx / Math.max(.01, Math.abs(Math.cos(a))), hy / Math.max(.01, Math.abs(Math.sin(a)))), low = document.body.classList.contains('watch') ? 80 : 150; arrow.style.transform = `translate(${innerWidth / 2 + Math.cos(a) * k}px,${Math.min(innerHeight - low, Math.max(84, innerHeight / 2 + Math.sin(a) * k))}px) rotate(${a}rad)`; arrow.className = gold.team ? 't' + gold.team : ''; } }
    arrow.hidden = !away;
    // On the Spinner home moves about, so a little house at the edge of the screen says which way it went: your headquarters, or your rack when you have a golden crate to bank.
    { const el = $('homeward'), on = w.ring && !w.over && !picking && !watching && !dead && (w.game === 'hq' ? !w.out[my] : w.game === 'gold' && u.carry === 'gold'); let show = false;
      if (on) { const q = Sim.ringSpot(w, my); spot.set(q.x, G(q.x, q.z) + 1.5, q.z).project(cam); if (spot.z > 1) { spot.x *= -9; spot.y = -Math.abs(spot.y) - 2; } if (Math.max(Math.abs(spot.x), Math.abs(spot.y)) > .96) { show = true; const a = Math.atan2(-spot.y * innerHeight, spot.x * innerWidth), hx = innerWidth / 2 - 40, hy = innerHeight / 2 - 44, k = Math.min(hx / Math.max(.01, Math.abs(Math.cos(a))), hy / Math.max(.01, Math.abs(Math.sin(a)))); el.style.transform = `translate(${innerWidth / 2 + Math.cos(a) * k}px,${Math.min(innerHeight - 170, Math.max(140, innerHeight / 2 + Math.sin(a) * k))}px)`; el.className = 't' + my; } }
      el.hidden = !show; }
    const crew = Sim.crewPad(w, u.team), plan = crew.plan, mates = Sim.crewOf(w, ME);
    const line = plan?.ordered ? `Your order: ${thing[plan.id]}, ${Math.min(Sim.count(crew), Sim.byId(plan.id).n)} of ${Sim.byId(plan.id).n}` : !mates.length ? 'No crew yet: build a Mate' : plan ? `Crew: ${thing[plan.id]}, ${plan.why}` : 'Crew has free will';
    if ($('crew').textContent !== line) $('crew').textContent = line;
    const gun = Sim.GUNS[body.gun], one = (n, s) => `${n} ${n === 1 ? s.slice(0, -1) : s}`;   // ammo, right over your head
    const place = (el, v, h) => { spot.set(v.x, G(v.x, v.z) + v.y + h, v.z).project(cam); if (spot.z > 1) { el.style.transform = 'translate(-900px,0)'; return; } el.style.transform = `translate(${(spot.x + 1) / 2 * innerWidth}px,${(1 - spot.y) / 2 * innerHeight}px) translate(-50%,-100%)`; };
    const label = (el, text, v) => { if (!el.lastChild) el.innerHTML = '<span></span><i><b></b></i>'; if (el.firstChild.textContent !== text) el.firstChild.textContent = text; el.lastChild.hidden = !v; if (v) el.lastChild.firstChild.style.width = Math.max(0, v.hp / v.max * 100) + '%'; };
    const head = v => v.big ? 7.6 : v.kind === 'mech' ? 5.2 : v.kind === 'tank' ? 3 : v.kind === 'magnet' ? 3.4 : v.kind === 'jeep' ? 2.9 : v.carry ? 4 : 2.7;
    hud(u, watching && lens ? lens : body, dead); streakHud(u, body, dead);
    meTag.hidden = view === 'cockpit' || watching || dead || (body.load?.fuse !== undefined && !!body.carry);
    if (!meTag.hidden) { label(meTag, (gun && !body.carry && !(body.gun === 'nuke' && !body.ammo) ? one(body.ammo, rounds[base(body.gun)]) : 'You') + stars(body), body); meTag.classList.toggle('low', !!gun && body.ammo <= gun.block * .3 && !body.carry); place(meTag, body, head(body)); }
    for (const t of w.targets) if (t.hq) { let el = hqTags[t.team]; if (!el) { el = hqTags[t.team] = document.createElement('div'); el.className = 'tag hq t' + t.team; $('tags').append(el); } el.hidden = t.hp <= 0; label(el, TEAMS[t.team] + ' HQ', t); place(el, { x: t.x, z: t.z, y: 0 }, 8); }
    for (const k in hqTags) if (w.game !== 'hq' || !w.teams.includes(+k)) hqTags[k].hidden = true;
    const inside = view === 'cockpit' && watching && lens ? lens : body, shown = w.units.filter(v => v !== (watching && view !== 'cockpit' ? null : inside) && (Sim.person(v) ? !v.riding : true) && (view !== 'cockpit' || (v.team === inside.team ? true : Sim.sees(w, inside, v))));       // from inside, no names through rock
    for (const m of shown) {                                   // name and health over everybody's head
      let el = tags.get(m.id); if (!el) { el = document.createElement('div'); $('tags').append(el); tags.set(m.id, el); }
      const who = Sim.person(m) ? m : w.units.find(v => v.id === m.driver), st = stars(m), cls = 'tag t' + m.team + (st ? ' hot' : ''); if (el.className !== cls) el.className = cls;
      label(el, (who ? who.name : `Empty ${thing[m.kind]}`) + st + (thoughts && who?.ai ? ` · ${who.hide > w.t ? 'hiding' : who.riding ? 'driving' : who.carry === 'gold' ? 'has the gold' : who.carry ? 'carrying' : who.role || 'fight'}` : ''), m); place(el, m, head(m));
    }
    for (const [k, el] of tags) if (!shown.some(m => m.id === k)) { el.remove(); tags.delete(k); }
    $('plans').hidden = !(watching || thoughts) || !!w.over;
    if (!$('plans').hidden) for (const t of w.teams) { if (w.out[t]) { $('plan' + t).textContent = `${TEAMS[t]} is out`; continue; } const p = Sim.crewPad(w, t).plan, m = w.minds[t], s = `${{ defend: 'Defending', regroup: 'Regrouping', race: 'Racing for the gold', escort: 'Escorting the gold', hunt: 'Hunting the carrier', steal: 'Off to steal gold', rebuild: 'Rebuilding', siege: 'Attacking the HQ', sneak: 'Sneaking to the HQ', push: 'Pushing', raid: 'Raiding their pad', build: 'Building up', skirmish: 'Skirmishing', over: '' }[m.stance] || ''}${p ? `, making ${p.id === 'nuke' ? 'the ' : p.hot && !Sim.byId(p.id).needs ? 'an advanced ' : 'a '}${thing[p.id]} (${Sim.count(Sim.crewPad(w, t))} of ${Sim.byId(p.id).n}): ${p.why}` : ''}`; const el = $('plan' + t); if (el.textContent !== s) el.textContent = s; }
    cells.forEach((c, i) => { c.classList.toggle('on', list[i] === r); c.classList.toggle('hot', list[i] === r && Sim.isHot(pad)); c.classList.toggle('ordered', !!plan?.ordered && plan.id === list[i].id); c.classList.toggle('far', n > 0 && list[i] !== r && !Sim.possible(pad, list[i])); });
    for (const t of w.teams) { const q = w.game === 'hq' && Sim.hqOf(w, t), v = w.out[t] ? 'Out' : q ? Math.ceil(q.hp / q.max * 100) + '%' : String(w.score[t]); if ($('s' + t).textContent !== v) $('s' + t).textContent = v; }
    { const g = Net.role === 'guest'; $('again').hidden = $('change').hidden = g; $('over-wait').hidden = !g; $('net-lost').hidden = !Net.stale; }
    $('over').hidden = picking || !w.over || w.t - w.over.t < (w.game === 'hq' ? 2.6 : 1.2);
    if (!$('over').hidden && $('over').dataset.t !== String(w.over.t)) { $('over').dataset.t = w.over.t; $('overTitle').textContent = w.teams.length > 2 ? w.game === 'hq' ? `${TEAMS[w.over.team]} wins! Last HQ standing` : `${TEAMS[w.over.team]} wins with ${w.score[w.over.team]}` : w.game === 'hq' ? `${TEAMS[w.over.team]} wins! ${TEAMS[3 - w.over.team]} HQ destroyed` : `${TEAMS[w.over.team]} wins ${Math.max(w.score[1], w.score[2])}–${Math.min(w.score[1], w.score[2])}`; $('over').className = 'o' + w.over.team; const l = [...w.units, ...w.dead].filter(Sim.person).sort((a, b) => (b.golds || 0) * 3 + (b.kills || 0) - (a.golds || 0) * 3 - (a.kills || 0)).slice(0, 6); $('overList').replaceChildren(...l.map(v => { const li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('b'); a.textContent = Net.role && v === Sim.me(w, ME) ? 'You' : v.name; a.className = 't' + v.team; b.textContent = w.game === 'gold' ? `${v.golds || 0} banked, ${v.kills || 0} KO` : `${v.kills || 0}`; li.append(a, b); return li; })); }
  }

  /* ---------- loop: rules tick at a fixed 60 a second, drawing runs as fast as the screen ---------- */
  let last = 0, owed = 0;
  /* First-person field of view, given the way players know it: how many degrees you see from left to right on a wide screen.
     The camera wants top to bottom, and an upright phone starts from a taller picture, so both are worked out from the one number. */
  const FOV = { min: 70, max: 120, start: 120, drawn: 95 }, half = d => Math.tan(d * Math.PI / 360); let fov = FOV.start; try { const v = +localStorage.getItem('yard-view'); if (v >= FOV.min && v <= FOV.max) fov = v; } catch (e) {}
  const wider = () => half(fov) / half(FOV.drawn), tall = base => Math.atan(half(base) * wider()) * 360 / Math.PI;
  function setFov(v, tellMe) {
    fov = Math.max(FOV.min, Math.min(FOV.max, Math.round(v)));
    if (view === 'cockpit' && !eye.chase) { cam.fov = tall(cam.aspect > 1 ? 64 : 80); cam.updateProjectionMatrix(); } mine.scale.set(wider(), wider(), 1);       // your own gun keeps its size on screen
    $('fov-range').value = fov; $('fov-now').textContent = fov + '°'; if (tellMe) note = [w.t + 1.6, `Field of view ${fov}°`];
  }
  const keepFov = () => { try { localStorage.setItem('yard-view', fov); } catch (e) {} };       // only once somebody has chosen, so everyone else follows the default
  const showFov = on => { $('fov-box').hidden = !on; $('fov').setAttribute('aria-expanded', on); if (on) document.exitPointerLock?.(); };
  $('fov').onclick = () => { wake(); showFov($('fov-box').hidden); $('fov').blur(); }; $('fov-range').oninput = e => { setFov(+e.target.value); keepFov(); }; $('fov-reset').onclick = () => { setFov(FOV.start); keepFov(); }; $('fov-done').onclick = () => { showFov(false); if (fps) grab(); };
  for (const k of ['keydown', 'keyup']) $('fov-range').addEventListener(k, e => e.stopPropagation());
  $('view').addEventListener('pointerdown', () => showFov(false));
  addEventListener('keydown', e => { if (view === 'cockpit' && !eye.chase && !picking && (e.code === 'BracketLeft' || e.code === 'BracketRight')) setFov(fov + (e.code === 'BracketLeft' ? -5 : 5), true), keepFov(); });
  setFov(fov);
  function size() { const r = Math.min(devicePixelRatio || 1, matchMedia('(pointer:coarse)').matches ? 1.5 : 2); renderer.setPixelRatio(r); renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.fov = view !== 'cockpit' ? 38 : eye.chase ? cam.aspect > 1 ? 56 : 70 : tall(cam.aspect > 1 ? 64 : 80); if (view === 'cockpit' && cam.aspect < 1) cam.setViewOffset(innerWidth, innerHeight, 0, innerHeight * .13, innerWidth, innerHeight); else cam.clearViewOffset(); /* upright phone: sights higher up, clear of the buttons */ cam.updateProjectionMatrix(); }
  addEventListener('resize', size); size();
  const IDLE = { mx: 0, mz: 0, ax: 0, az: 0, auto: true };        // nobody at the controls: the crew brain plays them
  function advance(dt) {
    if (freeze > 0 && !Net.role) freeze -= dt; else owed += dt * slow() * (picking ? 0 : speed);
    for (let n = 0; owed >= TICK && n < 40; n++) { owed -= TICK; const all = { [ME]: readInput() }; for (const pid in w.players) if (pid !== ME) all[pid] = online() && Net.input(pid) || IDLE; Sim.step(w, all, TICK); settle(); if (cheats.god || cheats.ammo) Sim.cheat(w, ME, 'top up', cheats); Net.after(w); w.events.forEach(hear); }
  }
  let hiddenAt = 0; const hiddenTick = () => { const t = performance.now(), dt = Math.min(.25, (t - hiddenAt) / 1000); hiddenAt = t; if (dt > 0) { advance(dt); last = t; } };       // hosting from a background tab
  function frame(now) {
    const dt = Math.min(.1, (now - last) / 1000 || TICK); last = now;
    if (Net.role === 'guest') { freeze = 0; const g = Net.frame(dt, readInput, hear); if (g) w = g; } else advance(dt);
    owed = Math.min(owed, TICK * 2); hurtGlow = Math.max(0, hurtGlow - dt * 1.8); $('hurt').style.opacity = watching ? 0 : Math.max(hurtGlow * .8, Sim.me(w, ME).hp < 7 && !Sim.isDead(w, Sim.me(w, ME)) ? .45 : 0);
    faceHome(); const b = lens = subject(); chooseView(b, dt); cameras[view].place(b, dt);
    drawWorld(dt); drawFlags(dt); drawMine(b, dt); if (view === 'cockpit' && !eye.chase) { const m = live.get(b.id); if (m) m.g.visible = false; } drawAim(b, dt); drawTicking(); drawHits(dt); drawBig(dt); drawReds(dt); drawDust(dt * (slow() < 1 ? .45 : 1)); words();
    sun.position.set(focus.x * .4 - 14, 36, focus.z * .4 + 12); sun.target.position.set(focus.x * .4, 2, focus.z * .4);
    shakeAmt = Math.max(0, shakeAmt - dt * 1.6); const s = shakeAmt * shakeAmt * (view === 'cockpit' ? .5 : 2.2); cam.position.x += Math.sin(now * .09) * s; cam.position.y += Math.sin(now * .113) * s;
    renderer.render(scene, cam); requestAnimationFrame(frame);
  }
  /* ---------- playing with friends ---------- */
  const roomLink = () => `${location.origin}${location.pathname}?room=${Net.code}`, store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch (e) { return null; } };
  let netBusy = '', netSay = '';
  function openNet(on) { $('net').hidden = !on; $('pick').hidden = on || !picking; if (on) { document.exitPointerLock?.(); showNet(); } }
  function showNet() {
    const R = Net.role, inRoom = !!Net.people.length, here = Net.people.filter(q => q.here).length, guest = R === 'guest';
    $('net-ask').hidden = !!R; $('net-room').hidden = !inRoom; $('net-say').textContent = netBusy || netSay; $('net-say').hidden = !(netBusy || netSay); $('net-code').textContent = Net.code; $('net-link').value = Net.code ? roomLink() : '';
    $('net-people').replaceChildren(...Array.from({ length: Net.MOST }, (_, i) => { const q = Net.people[i], li = el('li', q?.here ? 'c' + q.team : 'free', !q ? 'Waiting for someone' : q.name + (q.pid === Net.me ? ' (you)' : q.pid === 'p1' ? ' (host)' : '') + (q.here ? '' : ', left')); return li; }));
    $('net-next').textContent = guest ? Net.playing ? '' : `You’re in! Waiting for ${Net.people[0]?.name || 'the host'} to start the match.${new Set(Net.people.map(q => q.team)).size > 1 ? ` You’re ${TEAMS[Net.people.find(q => q.pid === Net.me)?.team || 1]}.` : ''}` : here > 1 ? 'Everyone in? Pick a mode to start, on the same team or against each other. More friends can join during the match.' : 'Send the link or the code to your friends. You can also start now and let them join later.';
    $('net-go').hidden = guest && !Net.playing; $('net-go').textContent = guest ? 'Back to the match' : picking ? 'Choose a mode' : 'Back to the match'; $('net-leave').hidden = !R; $('net-leave').textContent = guest ? 'Leave' : inRoom ? 'Close the room' : 'Cancel'; $('net-back').hidden = !!R;
    $('net-open').querySelector('b').textContent = R === 'host' && inRoom ? `Room ${Net.code}` : 'Play online'; $('net-open').querySelector('em').textContent = R === 'host' && inRoom ? `${here} of ${Net.MOST} players` : 'With up to 3 friends'; $('net-open').classList.toggle('ready', R === 'host' && here > 1); $('reset').textContent = guest ? 'Room' : 'New game';
    document.body.classList.toggle('guest', guest);
  }
  const myNetName = () => { const n = Net.cleanName($('net-name').value || 'Player'); store('yard-name', n); $('net-name').value = n; return n; };
  // Back to playing alone, whatever happened.
  function goSolo() { ME = 'p1'; my = 1; picking = true; restart(); choose(true); $('pick').hidden = true; showNet(); }
  Net.use({
    wear: localWear, deck: () => deck, perks: () => perks, team: pid => Net.playing ? Sim.me(w, pid)?.team : split ? present().findIndex(q => q.pid === pid) + 1 : 1, people: () => { showNet(); if (online()) showSides(); if (Net.role === 'guest' && !Net.playing && !picking) { picking = true; document.body.classList.add('picking'); $('over').hidden = true; setWatch(false); started = false; openNet(true); } },
    status: (k, why) => { netBusy = k === 'retry' ? 'Lost the connection. Trying to get back in…' : ''; netSay = k === 'failed' ? why : ''; if (k === 'failed') { goSolo(); openNet(true); } else showNet(); },
    stage: g => { w = g; ME = Net.me; sides = g.teams.length; picking = false; staged(); $('pick').hidden = true; $('net').hidden = true; document.body.classList.remove('picking'); setWatch(false); started = true; showNet(); if (fps) grab(); },
    ticked: () => settle(), tick: () => { hiddenTick(); },
    joined: (pid, name) => { seat(w, pid, name); const t = Sim.me(w, pid)?.team || 1; say(split ? `${name} joined as ${TEAMS[t]}` : `${name} joined`, t); }, left: (pid, name) => { if (Net.playing) say(`${name} left. The crew brain takes over.`, Sim.me(w, pid)?.team || 1); }
  });
  document.addEventListener('visibilitychange', () => { hiddenAt = performance.now(); });
  $('net-open').hidden = !Net.can(); $('pick-mine').classList.toggle('three', Net.can());
  $('net-open').onclick = () => { wake(); openNet(true); }; $('net-back').onclick = () => { netSay = ''; openNet(false); }; $('net-go').onclick = () => openNet(false);
  $('net-host').onclick = () => { wake(); netSay = ''; netBusy = 'Opening a room…'; Net.host(myNetName()); showNet(); };
  const tryJoin = () => { wake(); const c = $('net-ask-code').value.toUpperCase().replace(/[^A-Z]/g, ''); if (c.length !== 4) { netSay = 'The code is 4 letters.'; return showNet(); } netSay = ''; netBusy = `Joining ${c}…`; Net.join(c, myNetName()); showNet(); };
  $('net-join').onclick = tryJoin; for (const i of ['net-name', 'net-ask-code', 'net-link']) for (const k of ['keydown', 'keyup']) $(i).addEventListener(k, e => { e.stopPropagation(); if (k === 'keydown' && e.key === 'Enter' && i === 'net-ask-code') tryJoin(); });
  $('net-leave').onclick = () => { Net.leave(); netBusy = netSay = ''; goSolo(); openNet(false); };
  $('net-copy').onclick = async () => { let ok = false; try { await navigator.clipboard.writeText(roomLink()); ok = true; } catch (e) { $('net-link').select(); try { ok = document.execCommand('copy'); } catch (e) {} } $('net-copy').textContent = ok ? 'Copied' : 'Copy it by hand'; setTimeout(() => { $('net-copy').textContent = 'Copy link'; }, 2000); };
  $('net-name').value = store('yard-name') || '';
  { const c = Net.can() && new URLSearchParams(location.search).get('room'); if (c && picking) { $('net-ask-code').value = c.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); openNet(true); $('net-name').focus(); } }
  showNet();
  window.claude?.hot?.snapshot(() => ({ world: w, watching, follow }));
  requestAnimationFrame(frame);
}
window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data ?? {});
}
