/* Playing over the internet. One player's browser runs the whole match (the host); the others send their controls and are sent the match back.
   No drawing in here and no match rules. If there is ever a real server, it takes over the host's half and the rest stays.
   Two lines to each guest: a dependable one (who is here, what happened) and a quick one (controls, the state of the match) where a lost packet is simply replaced by the next. */
const Net = (() => {
  const PROTO = 4, MOST = 4, LETTERS = 'ABCDEFGHJKLMNPRSTUVWXYZ', PREFIX = 'blockyard-room-', EVERY = 3, DELAY = .1, TICK = 1 / 60;
  let role = null, peer = null, code = '', me = 'p1', people = [], cb = {}, match = 0, playing = false, hostName = '';
  const tell = (k, ...a) => cb[k]?.(...a);
  const num = (v, m) => Number.isFinite(v) ? Math.max(-m, Math.min(m, v)) : 0;
  const cleanName = n => String(n ?? '').replace(/[^\p{L}\p{N} _.\-!?]/gu, '').trim().slice(0, 12) || 'Friend';
  const cleanWear = w => { const o = {}; for (const s in Locker.SLOTS) if (w && typeof w[s] === 'string' && Locker.look(w[s])?.slot === s) o[s] = w[s]; return o; };
  const cleanDeck = d => Array.isArray(d) && d.length < 20 && d.every(i => typeof i === 'string') && Sim.checkDeck(d).ok ? [...d] : [...Sim.DECK.start];
  const broker = () => window.YARD_BROKER || {};                 // PeerJS's free matchmaking service unless told otherwise. It only introduces the browsers; the match doesn't pass through it
  const words = e => ({ 'peer-unavailable': 'No room with that code. Check it with whoever is hosting.', network: 'Can’t reach the matchmaking service. Check your internet and try again.', 'server-error': 'The matchmaking service is having trouble. Try again in a minute.', 'socket-error': 'Can’t reach the matchmaking service. Check your internet and try again.', 'browser-incompatible': 'This browser can’t do online play. Try Chrome, Edge, Firefox or Safari.' }[e?.type] || 'Something went wrong with the connection. Try again.');

  /* ---------- squeezing the match down ---------- */
  // What only the computer's own brain needs. Guests don't run one.
  const PRIVATE = new Set(['path', 'stay', 'spot', 'beat', 'foe', 'checkAt', 'stepAt', 'pathAt', 'seenAt', 'markAt', 'eyesAt', 'medAt', 'wasX', 'wasZ', 'turnAt', 'eyes', 'gx', 'gz', 'best', 'lx', 'lz', 'mvx', 'mvz', 'wobble', 'wobbleAt', 'looking', 'eyeAt', 'born', 'digAt', 'hitCool', 'stuck', 'med', 'job', 'dig', 'mark', 'side', 'hurtAt', 'burnBy']);
  const slim = u => { const o = {}; for (const k in u) if (!PRIVATE.has(k)) o[k] = u[k]; return o; };
  function photo(w) { const o = { ...w, events: [], units: w.units.map(slim), dead: w.dead.map(slim), minds: {} }; for (const t in w.minds) o.minds[t] = { stance: w.minds[t].stance }; return JSON.stringify(o, (k, v) => typeof v === 'number' && k !== 't' && k !== 'seed' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v); }
  const can = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
  const through = async (data, S) => { const s = new S('deflate-raw'), wr = s.writable.getWriter(); wr.write(data).catch(() => {}); wr.close().catch(() => {}); return new Response(s.readable).arrayBuffer(); };
  const zip = t => can ? through(new TextEncoder().encode(t), CompressionStream) : Promise.resolve(t);
  const unzip = async d => typeof d === 'string' ? d : new TextDecoder().decode(await through(d, DecompressionStream));

  /* ---------- lines ---------- */
  function wire(conn, onMsg, onFast) {                           // the quick line rides on the same connection
    const L = { conn, fast: null, say: m => { if (conn.open) conn.send(JSON.stringify(m)); }, quick: d => { const f = L.fast; if (f && f.readyState === 'open') { if (f.bufferedAmount < 60000) f.send(d); } else if (conn.open && (conn.dataChannel?.bufferedAmount || 0) < 60000) conn.send(d); } };
    try { const f = conn.peerConnection.createDataChannel('fast', { negotiated: true, id: 77, ordered: false, maxRetransmits: 0 }); f.binaryType = 'arraybuffer'; f.onmessage = e => onFast(e.data); L.fast = f; } catch (e) {}
    conn.on('data', d => { if (d instanceof ArrayBuffer || ArrayBuffer.isView(d) || d instanceof Blob) return d instanceof Blob ? d.arrayBuffer().then(onFast) : onFast(d); if (typeof d !== 'string') return; if (d[0] === '[') return onFast(d); let m; try { m = JSON.parse(d); } catch (e) { return; } if (m && typeof m === 'object') onMsg(m); });
    return L;
  }

  /* ---------- hosting ---------- */
  const guests = new Map();                                      // pid -> { L, token, name, wear, q, seen, ack, last, dry, owe, here }
  let since = 0, news = [], shot = 0, beat = null, metro = null;
  const roster = () => { people = [{ pid: 'p1', name: hostName, wear: cb.wear(), here: true }, ...[...guests].map(([pid, g]) => ({ pid, name: g.name, wear: g.wear, here: g.here }))]; for (const q of people) q.team = cb.team(q.pid) || 1; for (const [pid, g] of guests) if (g.here) g.L.say({ k: 'room', you: pid, people, playing, match }); tell('people'); };
  const once = (n, pid) => { let q = n, i = 2; while ([hostName, ...[...guests].filter(([p]) => p !== pid).map(([, g]) => g.name)].some(x => x.toLowerCase() === q.toLowerCase())) q = n.slice(0, 10) + ' ' + i++; return q; };
  function host(name) {
    leave(); role = 'host'; me = 'p1'; hostName = cleanName(name); let tries = 0;
    const open = () => {
      const mine = code = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join(''), p = peer = new Peer(PREFIX + mine, broker()); let up = false;
      p.on('open', () => { if (peer !== p) return; up = true; roster(); tell('status', 'open'); });
      p.on('connection', c => { if (peer === p) greet(c); });
      p.on('disconnected', () => { if (peer === p && !p.destroyed) setTimeout(() => { if (peer === p && !p.destroyed && p.disconnected) p.reconnect(); }, 2000); });       // guests already in are not affected; this lets new ones find us again
      p.on('error', e => { if (peer !== p) return; if (e.type === 'unavailable-id' && !up && tries++ < 5) { p.destroy(); return open(); } if (!up) { leave(); tell('status', 'failed', words(e)); } });
    };
    open(); beat = setInterval(() => { const now = Date.now(); for (const [pid, g] of guests) if (g.here) { if (now - g.heard > 9000) gone(pid, g.L); else g.L.say({ k: 'ping', t: now }); } }, 2000);
    // A tab in the background is only woken once a second, which would freeze the match for everybody. A worker keeps time instead.
    try { const url = URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),16)'], { type: 'text/javascript' })); metro = new Worker(url); metro.onmessage = () => { if (document.hidden && playing) tell('tick'); }; } catch (e) {}
  }
  function greet(conn) {
    let pid = null; const L = wire(conn, m => {
      const g = pid && guests.get(pid); if (g) g.heard = Date.now();
      if (m.k === 'hello' && !pid) {
        if (m.v !== PROTO) { L.say({ k: 'no', why: 'You have different versions of the game. Reload the page, both of you.' }); return setTimeout(() => conn.close(), 500); }
        const token = String(m.token || '').slice(0, 40); let slot = token && [...guests].find(([, g]) => g.token === token)?.[0];     // back after a dropped connection: same place, same character
        if (!slot) { const used = i => guests.get(i)?.here; slot = ['p2', 'p3', 'p4'].slice(0, MOST - 1).find(i => !guests.has(i)) || ['p2', 'p3', 'p4'].find(i => !used(i)); }
        if (!slot) { L.say({ k: 'no', why: 'That room is full (4 players).' }); return setTimeout(() => conn.close(), 500); }
        const old = guests.get(slot); pid = slot; guests.set(pid, { L, token, name: once(cleanName(m.name), pid), wear: cleanWear(m.wear), deck: cleanDeck(m.deck), perks: Sim.checkPicks(m.perks), q: [], seen: 0, ack: 0, last: null, dry: 0, owe: 0, turns: 0, here: true, heard: Date.now() }); if (old?.L && old.L !== L) try { old.L.conn.close(); } catch (e) {}
        roster(); if (playing) { tell('joined', pid, guests.get(pid).name); roster(); } return;
      }
      if (!g || g.L !== L) return; if (m.k === 'wear') { g.wear = cleanWear(m.wear); g.deck = cleanDeck(m.deck); g.perks = Sim.checkPicks(m.perks); roster(); } if (m.k === 'pong' && Number.isFinite(m.t)) g.ping = Date.now() - m.t;
    }, d => { const g = pid && guests.get(pid); if (!g || g.L !== L || typeof d !== 'string' || d.length > 20000) return; g.heard = Date.now(); let a; try { a = JSON.parse(d); } catch (e) { return; } if (!Array.isArray(a) || a[0] !== match) return; for (const x of a.slice(1, 40)) { const i = read(x); if (i && i.n > g.seen && i.n < 1e9) { g.seen = i.n; g.q.push(i); } } });
    conn.on('close', () => pid && gone(pid, L)); conn.on('error', () => pid && gone(pid, L));
  }
  function gone(pid, L) { const g = guests.get(pid); if (!g || g.L !== L || !g.here) return; g.here = false; try { L.conn.close(); } catch (e) {} roster(); tell('left', pid, g.name); }
  // Whatever arrives was typed by somebody else's computer: check every field.
  function read(x) {
    if (!Array.isArray(x) || !Number.isInteger(x[0])) return null; const b = x[5] | 0, l = x[7]; let look = null;
    if (Array.isArray(l) && l.length === 3 && l.every(Number.isFinite)) { const m = Math.hypot(...l); if (m > .5 && m < 2) look = l.map(v => v / m); }
    return { n: x[0], mx: num(x[1], 1.5), mz: num(x[2], 1.5), ax: num(x[3], 200), az: num(x[4], 200), fire: !!(b & 1), use: !!(b & 2), build: !!(b & 4), assist: !!(b & 8), jump: !!(b & 16), hit: !!(b & 32), auto: !!(b & 64), streak: !!(b & 128), order: typeof x[6] === 'string' && Sim.byId(x[6]) ? x[6] : null, look };
  }
  const press = (to, from) => { for (const k of ['use', 'build', 'jump', 'streak']) to[k] = to[k] || from[k]; to.fire = to.fire || from.fire; to.hit = to.hit || from.hit; to.order = to.order || from.order; };
  // One set of controls per guest per tick. If theirs are late, keep them walking for a moment; if they pile up, catch up without losing a button.
  function input(pid) {
    const g = guests.get(pid); if (!g || !g.here) return null;
    while (g.q.length > 1 && (g.owe > 0 || g.q.length > 7)) { const x = g.q.shift(); press(g.q[0], x); if (g.owe > 0) g.owe--; }
    if (g.q.length) { const i = g.q.shift(); g.ack = i.n; g.last = i; g.dry = 0; g.low = Math.min(g.low ?? 9, g.q.length); if (++g.turns >= 60) { if (g.low > 1) g.owe += g.low - 1; g.low = 9; g.turns = 0; } return i; }      // a queue that never empties is only delay: shorten it
    if (!g.last || ++g.dry > 24) return { mx: 0, mz: 0, ax: 0, az: 0 }; g.owe = Math.min(8, g.owe + 1); return { ...g.last, use: false, build: false, jump: false, streak: false, order: null };
  }
  function begin() { if (role !== 'host') return; match++; playing = true; since = EVERY; news = []; for (const g of guests.values()) { g.q = []; g.seen = g.ack = 0; g.last = null; g.owe = g.dry = 0; } roster(); }
  function lobby() { if (role !== 'host' || !playing) return; playing = false; roster(); }
  function after(w) {                                            // the host calls this once the rules have taken a step
    if (role !== 'host' || !playing) return; if (w.events.length) news.push(...w.events.map(e => [w.t, e])); if (++since < EVERY) return; since = 0;
    const here = [...guests.values()].filter(g => g.here); if (!here.length) { news = []; return; }
    if (news.length) { const m = { k: 'news', n: match, e: news }; news = []; for (const g of here) g.L.say(m); }
    const acks = {}; for (const [pid, g] of guests) acks[pid] = g.ack; const n = match, id = ++shot;
    zip(`{"n":${n},"i":${id},"a":${JSON.stringify(acks)},"w":${photo(w)}}`).then(d => { for (const g of here) if (g.here) g.L.quick(typeof d === 'string' ? '[' + d + ']' : d); }).catch(() => {});
  }

  /* ---------- being a guest ---------- */
  let line = null, token = '', snaps = [], world = null, shownN = 0, base = null, clock = 0, heardAt = 0, sent = [], seq = 0, odd = 0, queue = [], slip = { x: 0, y: 0, z: 0 }, tries = 0, wanted = null, waitT = null, newest = 0;
  function join(c, name) { leave(); role = 'guest'; code = String(c).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); token = Math.random().toString(36).slice(2) + Date.now().toString(36); wanted = { name: cleanName(name) }; tries = 0; dial(); }
  function dial() {
    const p = peer = new Peer(broker()); let inside = false; clearTimeout(waitT);
    waitT = setTimeout(() => { if (peer === p && !inside) fail('Couldn’t connect. One of your networks may be blocking it: try mobile data or another Wi-Fi.'); }, 15000);
    const fail = why => { if (peer !== p) return; if (wanted?.was) wanted.why ||= why; if (wanted?.was && tries++ < 4) { p.destroy(); tell('status', 'retry'); return void (waitT = setTimeout(() => { if (role === 'guest') dial(); }, 1500)); } const said = wanted?.why || why; leave(); tell('status', 'failed', said); };
    p.on('error', e => fail(words(e)));
    p.on('open', () => {
      if (peer !== p) return; const c = p.connect(PREFIX + code, { reliable: true, serialization: 'raw' });
      c.on('open', () => { if (peer !== p) return; line = wire(c, m => {
        heardAt = Date.now();
        if (m.k === 'no') { wanted = null; leave(); return tell('status', 'failed', String(m.why).slice(0, 120)); }
        if (m.k === 'bye') { wanted = null; leave(); return tell('status', 'failed', 'The host closed the room.'); }
        if (m.k === 'ping') { line?.say({ k: 'pong', t: m.t }); return; }
        if (m.k === 'room' && Array.isArray(m.people)) { const first = !inside; inside = true; tries = 0; wanted.was = true; wanted.why = null; clearTimeout(waitT); me = ['p2', 'p3', 'p4'].includes(m.you) ? m.you : 'p2'; people = m.people.slice(0, MOST).map(q => ({ pid: String(q.pid), name: cleanName(q.name), wear: cleanWear(q.wear), here: !!q.here, team: [1, 2, 3, 4].includes(q.team) ? q.team : 1 })); if (playing && !m.playing) { world = base = null; snaps = []; queue = []; } playing = !!m.playing; if (first) tell('status', 'in'); tell('people'); return; }
        if (m.k === 'news' && Array.isArray(m.e)) { if (m.n >= shownN) for (const [t, e] of m.e) if (e && typeof e.type === 'string') queue.push({ n: m.n, t, e }); }
      }, takeIn); line.say({ k: 'hello', v: PROTO, name: wanted.name, wear: cb.wear(), deck: cb.deck(), perks: cb.perks(), token }); });
      c.on('close', () => fail('The host closed the room, or the connection dropped.')); c.on('error', () => fail(words()));
    });
    clearInterval(beat); beat = setInterval(() => { if (inside && Date.now() - heardAt > 9000 && peer === p) { inside = false; fail('Lost the connection to the host.'); } }, 1500);
  }
  async function takeIn(d) {
    heardAt = Date.now(); let m; try { m = JSON.parse(await unzip(typeof d === 'string' ? d.slice(1, -1) : d)); } catch (e) { return; } if (role !== 'guest' || !m?.w || !Array.isArray(m.w.units) || !playing) return;
    if (m.n < newest) return; if (m.n > newest) { newest = m.n; snaps = []; queue = queue.filter(q => q.n >= m.n); }
    if (snaps.some(s => s.i >= m.i)) return; snaps.push(m); if (snaps.length > 30) snaps.shift();
  }
  // Copy a received match over the one on screen, keeping the same objects for the same things.
  const over = (to, from) => { for (const k in to) if (!(k in from)) delete to[k]; return Object.assign(to, from); };
  function adopt(s) { for (const k in s.w) { const v = s.w[k], old = world[k]; if (Array.isArray(v) && v[0]?.id !== undefined && Array.isArray(old)) { const had = new Map(old.map(o => [o.id, o])); world[k] = v.map(o => had.has(o.id) ? over(had.get(o.id), o) : { ...o }); } else world[k] = v; } }
  const LISTS = ['units', 'blocks', 'shots', 'bombs', 'targets', 'pickups', 'fx'];
  const turn = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
  // Two moments a twentieth of a second apart, and everything drawn on its way from one to the other.
  function between(a, b, k) {
    for (const l of LISTS) { const A = new Map((a.w[l] || []).map(o => [o.id, o])), B = new Map((b.w[l] || []).map(o => [o.id, o])); for (const o of world[l] || []) { const p = A.get(o.id), q = B.get(o.id); if (!p || !q || !Number.isFinite(q.x) || Math.hypot(q.x - p.x, q.z - p.z) > (l === 'shots' ? 9 : 4)) continue; o.x = p.x + (q.x - p.x) * k; o.z = p.z + (q.z - p.z) * k; if (Number.isFinite(q.y) && Number.isFinite(p.y)) o.y = p.y + (q.y - p.y) * k; if (Number.isFinite(q.yaw)) { o.yaw = turn(p.yaw, q.yaw, k); o.aim = turn(p.aim, q.aim, k); } if (q.walked !== undefined) o.walked = p.walked + (q.walked - p.walked) * k; } }
    world.t = a.w.t + (b.w.t - a.w.t) * k; if (world.ring) Sim.placeRing(world);
  }
  const MOVES = ['x', 'y', 'z', 'yaw', 'vy', 'kx', 'kz', 'stun', 'walked', 'jumpAt'];
  // Our own character can't wait for the round trip: see mine() below.
  function frame(dt, readInput, hear) {                          // the guest's whole turn: send controls, move time on, work out what to draw
    if (!snaps.length) return null; const last = snaps.at(-1);
    if (!world || shownN !== last.n) { world = JSON.parse(JSON.stringify(last.w)); world.events = []; shownN = last.n; base = last; clock = last.w.t - DELAY; sent = []; seq = 0; odd = 0; own = null; tell('stage', world); }
    const want = last.w.t - DELAY; if (Math.abs(want - clock) > .6) clock = want; else clock += dt * (1 + Math.max(-.25, Math.min(.25, (want - clock) * 3))); clock = Math.min(clock, last.w.t);
    while (snaps.length > 2 && snaps[1].w.t <= clock) snaps.shift(); const a = snaps[0], b = snaps[1] && snaps[1].w.t > a.w.t ? snaps[1] : null; if (a !== base) { adopt(a); base = a; }
    if (b) between(a, b, Math.max(0, Math.min(1, (clock - a.w.t) / (b.w.t - a.w.t)))); else world.t = Math.max(a.w.t, Math.min(clock, a.w.t));
    mine(dt, readInput);
    const id = Sim.body(world, me)?.id, now = queue.filter(q => q.n === shownN && (q.t <= clock || q.e.unit === id || q.e.by === id)); queue = queue.filter(q => q.n >= shownN && !now.includes(q)); now.forEach(q => hear(q.e)); return world;
  }
  let own = null, bank = 0;                                      // own: { id, x, y, z } where our character is drawn
  function mine(dt, readInput) {
    bank = Math.min(bank + dt, .1); const s = snaps.at(-1), fresh_ = [];
    if (own && Sim.body(world, me)?.id === own.id) { const q = Sim.body(world, me); q.x = own.x; q.y = own.y; q.z = own.z; q.yaw = own.yaw; q.aim = own.aim; }     // controls are read from where we see ourselves
    while (bank >= TICK) { bank -= TICK; const i = readInput(); i.n = ++seq; sent.push(i); fresh_.push(i); tell('ticked'); } if (sent.length > 90) sent = sent.slice(-90);
    if (fresh_.length && (odd += fresh_.length) >= 2) { odd = 0; line?.quick(JSON.stringify([shownN, ...sent.slice(-14).map(i => [i.n, r3(i.mx), r3(i.mz), r3(i.ax), r3(i.az), (i.fire ? 1 : 0) | (i.use ? 2 : 0) | (i.build ? 4 : 0) | (i.assist ? 8 : 0) | (i.jump ? 16 : 0) | (i.hit ? 32 : 0) | (i.auto ? 64 : 0) | (i.streak ? 128 : 0), i.order || 0, i.look ? i.look.map(r3) : 0])])); }
    const u = Sim.me(world, me), b = u && Sim.body(world, me), real = b && s.w.units.find(q => q.id === b.id), ru = s.w.units.find(q => q.id === u?.id);
    if (!b || !real || !ru || ru.ai || (ru.riding || null) !== (u.riding || null) || Sim.isDead(world, u) || s.w.over) { own = null; return; }
    // where the host last had us, plus everything pressed since
    const t = world.t, P = {}; for (const k of MOVES) P[k] = real[k]; Object.assign(b, P); world.t = s.w.t; const ack = s.a?.[me] || 0, redo = sent.filter(i => i.n > ack).slice(-45); for (const i of redo) { world.t += TICK; Sim.predict(world, b, i, TICK); } world.t = t; if (redo.length || own) b.aim = redo.length ? b.aim : own.aim;
    // when the two disagree, slide over rather than jump
    if (own && own.id === b.id && s !== own.s) { const p = own.s2 ? again(own, s, ack, b) : null; if (p) { slip.x += p.x; slip.y += p.y; slip.z += p.z; } if (Math.hypot(slip.x, slip.z) > 3) slip.x = slip.y = slip.z = 0; }
    const k = Math.exp(-dt * 12); slip.x *= k; slip.y *= k; slip.z *= k; if (!own || own.id !== b.id) slip.x = slip.y = slip.z = 0;
    own = { id: b.id, s, s2: true, last: { x: b.x, y: b.y, z: b.z, n: seq }, x: b.x + slip.x, y: b.y + slip.y, z: b.z + slip.z, yaw: b.yaw, aim: b.aim }; b.x = own.x; b.y = own.y; b.z = own.z; if (u.riding) { u.x = b.x; u.y = b.y; u.z = b.z; }
  }
  // How far the new answer is from the old one for the very same presses: that is the real disagreement, and the only thing to smooth.
  function again(o, s, ack, b) { const old = o.s; const real = old.w.units.find(q => q.id === b.id); if (!real) return null; const keep = { ...b }, t = world.t; for (const k of MOVES) b[k] = real[k]; world.t = old.w.t; const from = old.a?.[me] || 0; for (const i of sent.filter(i => i.n > from).slice(-60)) { world.t += TICK; Sim.predict(world, b, i, TICK); } const d = { x: b.x - keep.x, y: b.y - keep.y, z: b.z - keep.z }; for (const k in b) if (!(k in keep)) delete b[k]; Object.assign(b, keep); world.t = t; return d; }
  const r3 = v => Math.round((v || 0) * 1000) / 1000;

  function leave() {
    const p = peer; peer = null; clearTimeout(waitT); clearInterval(beat); beat = null; metro?.terminate(); metro = null; const lines = [...guests.values()].map(g => g.L); guests.clear(); for (const l of lines) try { l.say({ k: 'bye' }); } catch (e) {} try { line?.conn.close(); } catch (e) {} line = null; if (p) lines.length ? setTimeout(() => p.destroy(), 400) : p.destroy();      // a moment for the goodbye to get out
    role = null; playing = false; people = []; code = ''; me = 'p1'; snaps = []; world = base = own = null; queue = []; news = []; shownN = 0; newest = 0; match = 0; sent = [];
  }
  addEventListener('pagehide', () => { if (role) leave(); });
  return { MOST, use: c => { cb = c; }, can: () => typeof Peer === 'function' && typeof RTCPeerConnection === 'function', host, join, leave, begin, lobby, after, input, frame, cleanName, read, photo,
    deckOf: pid => guests.get(pid)?.deck, perksOf: pid => guests.get(pid)?.perks, update: () => { if (role === 'host') roster(); },
    rewear: () => { if (role === 'host') roster(); else line?.say({ k: 'wear', wear: cb.wear(), deck: cb.deck(), perks: cb.perks() }); },
    get role() { return role; }, get code() { return code; }, get me() { return me; }, get people() { return people; }, get playing() { return playing; }, get lag() { return sent.length && snaps.length ? (seq - (snaps.at(-1).a?.[me] || 0)) / 60 * 1000 : 0; }, get stale() { return role === 'guest' && playing && Date.now() - heardAt > 1500; } };
})();
if (typeof module !== 'undefined') module.exports = Net;
