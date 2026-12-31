/* What a player owns, wears and has saved up. No drawing, no match rules. When there are real accounts, only this file changes.
   Nothing here makes anyone stronger: weapons and vehicles from packs cost the same loadout points as everything else, and the rest is looks. */
const Locker = (() => {
  const LOOKS = [
    { id: 'cone', slot: 'hat', name: 'Traffic cone', rare: 0 }, { id: 'party', slot: 'hat', name: 'Party hat', rare: 0 }, { id: 'bucket', slot: 'hat', name: 'Bucket', rare: 0 }, { id: 'chef', slot: 'hat', name: 'Chef’s hat', rare: 0 },
    { id: 'tophat', slot: 'hat', name: 'Top hat', rare: 1 }, { id: 'horns', slot: 'hat', name: 'Horned helmet', rare: 1 }, { id: 'propeller', slot: 'hat', name: 'Propeller cap', rare: 1 }, { id: 'duck', slot: 'hat', name: 'Rubber duck', rare: 2 }, { id: 'crown', slot: 'hat', name: 'Crown', rare: 2 },
    { id: 'shades', slot: 'face', name: 'Sunglasses', rare: 0 }, { id: 'tache', slot: 'face', name: 'Moustache', rare: 0 }, { id: 'nose', slot: 'face', name: 'Clown nose', rare: 0 }, { id: 'visor', slot: 'face', name: 'Laser visor', rare: 1 },
    { id: 'card', slot: 'paint', name: 'Cardboard', rare: 0 }, { id: 'camo', slot: 'paint', name: 'Camo', rare: 0 }, { id: 'gum', slot: 'paint', name: 'Bubblegum', rare: 0 }, { id: 'hazard', slot: 'paint', name: 'Hazard', rare: 0 }, { id: 'ice', slot: 'paint', name: 'Ice', rare: 1 }, { id: 'lava', slot: 'paint', name: 'Lava', rare: 1 }, { id: 'rainbow', slot: 'paint', name: 'Rainbow', rare: 2 }, { id: 'gold', slot: 'paint', name: 'Solid gold', rare: 2 },
    { id: 'confetti', slot: 'burst', name: 'Confetti', rare: 0 }, { id: 'popcorn', slot: 'burst', name: 'Popcorn', rare: 0 }, { id: 'slime', slot: 'burst', name: 'Slime', rare: 0 }, { id: 'coins', slot: 'burst', name: 'Jackpot', rare: 1 }, { id: 'fireworks', slot: 'burst', name: 'Fireworks', rare: 2 }
  ];
  const SLOTS = { hat: 'Headgear', face: 'Face', paint: 'Weapon paint', burst: 'Knock-out effect' }, RARE = ['Common', 'Rare', 'Legendary'];
  const GEAR = ['grenade', 'sniper', 'magnet', 'nuke', 'mech'];  // builds that come from packs; everything else you start with
  const ALL = [...GEAR, ...LOOKS.map(l => l.id)], FULL = 3, WIN = 3, LOSS = 1;                 // a pack takes 3: a win is a whole pack, a loss a third of one
  const look = id => LOOKS.find(l => l.id === id);
  const blank = (era = 0) => ({ era, salt: 1 + Math.floor(Math.random() * 1e9), own: [], opened: 0, earned: FULL, deck: null, perks: null, wear: {}, at: 0, uid: null });       // one pack to begin with
  // Anything read back may be old, damaged or edited: keep only what makes sense.
  function clean(d) {
    const b = blank(); if (!d || typeof d !== 'object') return b; const n = (v, x) => Number.isFinite(v) && v >= 0 ? Math.floor(v) : x;
    b.era = n(d.era, 0); b.salt = n(d.salt, b.salt) || 1; b.own = Array.isArray(d.own) ? ALL.filter(i => d.own.includes(i)) : []; b.opened = n(d.opened, 0); b.earned = n(d.earned, FULL); b.at = n(d.at, 0); b.uid = typeof d.uid === 'string' ? d.uid : null;
    b.perks = Array.isArray(d.perks) ? d.perks.filter(i => typeof i === 'string').slice(0, 3) : null;
    b.deck = Array.isArray(d.deck) ? d.deck.filter(i => typeof i === 'string').slice(0, 20) : null; for (const s in SLOTS) if (d.wear && b.own.includes(d.wear[s]) && look(d.wear[s])?.slot === s) b.wear[s] = d.wear[s]; return b;
  }
  // Two copies, say a phone and a laptop: keep everything won on either. Choices come from whichever changed last. Starting over (a newer era) beats both.
  function merge(a, b) { if (a.era !== b.era) return a.era > b.era ? a : b; const late = a.at >= b.at ? a : b; return clean({ ...late, salt: Math.min(a.salt, b.salt), own: [...a.own, ...b.own], opened: Math.max(a.opened, b.opened), earned: Math.max(a.earned, b.earned) }); }
  const missing = s => ALL.filter(i => !s.own.includes(i));
  const packs = s => Math.max(0, Math.min(missing(s).length, Math.floor(s.earned / FULL) - s.opened));
  const has = (s, id) => !GEAR.includes(id) || s.own.includes(id);
  /* Three to choose from. Always something new, always something to build while there is any left, and the same three
     however often the pack is looked at, so there's no reloading for a better one. */
  function offer(s) {
    let q = (s.salt * 7919 + s.own.length * 104729 + s.era * 31 + 1) % 2147483647; const roll = () => (q = q * 48271 % 2147483647) / 2147483647; for (let i = 0; i < 5; i++) roll();
    const left = missing(s), gear = left.filter(i => GEAR.includes(i)), looks = left.filter(i => !GEAR.includes(i)).map(look), out = [];
    if (gear.length) out.push(gear[Math.floor(roll() * gear.length)]);
    while (out.length < 3) {
      const free = looks.filter(l => !out.includes(l.id)), fresh = free.filter(l => !out.some(i => look(i)?.slot === l.slot)), from = fresh.length ? fresh : free;
      if (!from.length) { const g = gear.filter(i => !out.includes(i)); if (!g.length) break; out.push(g[Math.floor(roll() * g.length)]); continue; }
      const wt = l => [6, 3, 1][l.rare]; let r = roll() * from.reduce((n, l) => n + wt(l), 0); out.push((from.find(l => (r -= wt(l)) < 0) || from[0]).id);
    }
    return out;
  }
  /* ---------- keeping it ---------- */
  const KEY = 'yard-locker'; let s = null, doc = null, busy = false, dirty = false, where = 'browser', tell = () => {};
  const local = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} };
  async function push() { if (!doc) return; dirty = true; if (busy) return; busy = true; try { while (dirty) { dirty = false; await doc.set(JSON.parse(JSON.stringify(s))); } where = 'account'; } catch (e) { where = 'browser'; } busy = false; tell(); }
  const change = f => { f(s); s.at = Date.now(); local(); push(); tell(); };
  function open(onChange) {
    tell = onChange || tell; let d = null, old = null; try { d = JSON.parse(localStorage.getItem(KEY)); old = JSON.parse(localStorage.getItem('yard-deck')); } catch (e) {}
    s = clean(d); if (!d && Array.isArray(old)) { s.deck = old; s.own = GEAR.filter(i => old.includes(i)); }      // a loadout chosen before packs existed keeps what was in it
    local(); link(); return s;
  }
  // The player's Claude account, if this page can reach it. Never write before a real answer has come back, or an empty new phone would wipe everything.
  async function link() {
    try {
      const use = globalThis.claude?.use; if (!use) return; const [db, user] = await Promise.all([globalThis.claude.use('db'), globalThis.claude.use('user')]); const id = db && user && await user.id(); if (!id) return;
      const d = db.doc(`data/users/${id}/locker`); let got = await d.get(); for (let i = 0; i < 5 && got.metadata?.fromCache; i++) { await new Promise(r => setTimeout(r, 1500)); got = await d.get(); } if (got.metadata?.fromCache) return;
      if (s.uid && s.uid !== id) s = blank();                    // somebody else played in this browser: leave theirs out of it
      if (got.exists) s = merge(clean(got.data()), s); s.uid = id; local(); doc = d; await push();
    } catch (e) { tell(); }
  }
  return { LOOKS, SLOTS, RARE, GEAR, ALL, FULL, WIN, LOSS, look, blank, clean, merge, missing, packs, has, offer, open,
    get state() { return s; }, get where() { return where; },
    earn: won => change(s => { s.earned += won ? WIN : LOSS; }), take: id => { if (!packs(s) || !offer(s).includes(id)) return false; change(s => { s.own.push(id); s.opened++; }); return true; },
    wear: (slot, id) => change(s => { if (id) s.wear[slot] = id; else delete s.wear[slot]; }), setDeck: d => change(s => { s.deck = [...d]; }), setPerks: d => change(s => { s.perks = [...d]; }),
    gift: () => change(s => { s.earned += FULL; }), all: () => change(s => { s.own = [...ALL]; }), again: () => { const n = blank(s.era + 1); n.uid = s.uid; change(x => { for (const k in x) delete x[k]; Object.assign(x, n); }); } };
})();
if (typeof module !== 'undefined') module.exports = Locker;
