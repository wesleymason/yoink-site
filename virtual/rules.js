// The virtual white elephant's rules, as plain functions over one JSON document.
// The browser uses this file to know which buttons to offer; the server uses the same file to
// decide whether a move is allowed, so the two can't disagree.

export const LIMITS = {
  minPlayers: 3,
  maxPlayers: 60,
  partyName: 40,
  playerName: 24,
  giftTitle: 60,
  giftNote: 140,
  link: 500,
  priceLimit: 20,
};

export const WRAPS = [
  'berry-box', 'sky-box', 'pine-box', 'sun-box', 'plum-box',
  'berry-bag', 'sky-bag', 'pine-bag', 'sun-bag', 'plum-bag',
];

export const DEFAULT_RULES = { maxSteals: 3, finalSwap: true, priceLimit: '', callLink: '' };

export class RuleError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RuleError';
  }
}

const fail = (message) => { throw new RuleError(message); };
const clone = (value) => JSON.parse(JSON.stringify(value));

function text(value, max, what, required = false) {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (required && !clean) fail(`${what} can't be empty.`);
  if (clean.length > max) fail(`${what} is too long (${max} characters at most).`);
  return clean;
}

function link(value, what) {
  const clean = String(value ?? '').trim();
  if (!clean) return '';
  if (clean.length > LIMITS.link) fail(`${what} is too long.`);
  let url;
  try { url = new URL(/^https?:\/\//i.test(clean) ? clean : `https://${clean}`); } catch { fail(`${what} doesn't look like a web address.`); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') fail(`${what} has to be a web address.`);
  if (!url.hostname.includes('.')) fail(`${what} doesn't look like a web address.`);
  return url.href;
}

export function cleanRules(input = {}) {
  let maxSteals = input.maxSteals === null ? null : Number(input.maxSteals ?? DEFAULT_RULES.maxSteals);
  if (maxSteals !== null && (!Number.isInteger(maxSteals) || maxSteals < 1 || maxSteals > 5)) fail('Steals before a gift locks has to be 1 to 5, or unlimited.');
  return {
    maxSteals,
    finalSwap: input.finalSwap === undefined ? DEFAULT_RULES.finalSwap : Boolean(input.finalSwap),
    priceLimit: text(input.priceLimit, LIMITS.priceLimit, 'The price limit'),
    callLink: link(input.callLink, 'The video call link'),
  };
}

export function newGame({ name, hostName, rules } = {}) {
  const state = {
    name: text(name, LIMITS.partyName, 'The party name', true),
    rules: cleanRules(rules),
    phase: 'lobby',
    host: null,
    players: [],
    gifts: [],
    order: [],
    round: 0,
    current: null,
    blocked: null,
    log: [],
    seq: 0,
  };
  const { state: withHost, id } = addPlayer(state, hostName);
  withHost.host = id;
  return withHost;
}

export function player(state, id) {
  return state.players.find((p) => p.id === id) ?? null;
}

export function gift(state, id) {
  return state.gifts.find((g) => g.id === id) ?? null;
}

export function giftFrom(state, playerId) {
  return state.gifts.find((g) => g.giver === playerId) ?? null;
}

export function giftHeldBy(state, playerId) {
  return state.gifts.find((g) => g.opened && g.holder === playerId) ?? null;
}

export function isLocked(state, g) {
  return state.rules.maxSteals !== null && g.steals >= state.rules.maxSteals;
}

export function addPlayer(input, name) {
  const state = clone(input);
  if (state.phase === 'finalSwap' || state.phase === 'done') fail('This game has finished taking players.');
  if (state.players.length >= LIMITS.maxPlayers) fail(`This game is full (${LIMITS.maxPlayers} players).`);
  const clean = text(name, LIMITS.playerName, 'Your name', true);
  const id = `p${++state.seq}`;
  state.players.push({ id, name: clean });
  return { state, id };
}

export function renamePlayer(input, playerId, name) {
  const state = clone(input);
  const p = player(state, playerId) ?? fail("That player isn't in this game.");
  p.name = text(name, LIMITS.playerName, 'Your name', true);
  return state;
}

// Only before the game starts: once gifts are moving, taking a player out would strand one.
export function removePlayer(input, playerId) {
  const state = clone(input);
  if (state.phase !== 'lobby') fail('Players can only be removed before the game starts.');
  if (playerId === state.host) fail("The organizer can't be removed.");
  if (!player(state, playerId)) fail("That player isn't in this game.");
  state.players = state.players.filter((p) => p.id !== playerId);
  state.gifts = state.gifts.filter((g) => g.giver !== playerId);
  return state;
}

// A player's one gift. It can change until someone opens it. Someone who joins after the game
// has started takes a place at the end of the order when they add theirs.
export function setGift(input, playerId, details = {}) {
  const state = clone(input);
  if (!player(state, playerId)) fail("That player isn't in this game.");
  if (state.phase === 'finalSwap' || state.phase === 'done') fail('This game is past adding gifts.');
  const wrap = WRAPS.includes(details.wrap) ? details.wrap : WRAPS[0];
  const fields = {
    title: text(details.title, LIMITS.giftTitle, 'The gift', true),
    link: link(details.link, 'The gift link'),
    note: text(details.note, LIMITS.giftNote, 'The note'),
    wrap,
  };
  const existing = giftFrom(state, playerId);
  if (existing) {
    if (existing.opened) fail("That gift has been opened, so it can't change now.");
    Object.assign(existing, fields);
    return state;
  }
  state.gifts.push({ id: `g${++state.seq}`, giver: playerId, ...fields, opened: false, holder: null, steals: 0 });
  if (state.phase === 'playing') {
    state.order.push(playerId);
    state.log.push({ t: 'join', by: playerId });
  }
  return state;
}

export function setRules(input, rules) {
  const state = clone(input);
  if (state.phase !== 'lobby') fail('The rules are set once the game starts.');
  state.rules = cleanRules({ ...state.rules, ...rules });
  return state;
}

export function readyPlayers(state) {
  return state.players.filter((p) => giftFrom(state, p.id));
}

// `shuffle` takes an array and returns it in a new order, so tests can pass a fixed one.
export function start(input, shuffle = shuffled) {
  const state = clone(input);
  if (state.phase !== 'lobby') fail('This game has already started.');
  const ready = readyPlayers(state).map((p) => p.id);
  if (ready.length < LIMITS.minPlayers) fail(`It takes at least ${LIMITS.minPlayers} players with a gift to start.`);
  state.order = shuffle(ready);
  state.round = 0;
  state.current = state.order[0];
  state.blocked = null;
  state.phase = 'playing';
  state.log.push({ t: 'start' });
  return state;
}

export function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// What the player may do right now. Works on the full document and on the copy sent to
// browsers, where a wrapped gift doesn't say who brought it: `myGiftId` covers that.
export function legal(state, playerId, myGiftId = null) {
  const none = { open: [], steal: [], swap: [], keep: false };
  if (!playerId || state.current !== playerId) return none;
  const mine = (g) => g.giver === playerId || g.id === myGiftId;
  const takeable = state.gifts.filter((g) => g.opened && g.holder !== playerId && !isLocked(state, g));
  if (state.phase === 'playing') {
    const wrapped = state.gifts.filter((g) => !g.opened);
    const others = wrapped.filter((g) => !mine(g));
    return {
      // Your own gift is only on offer when it's the last one wrapped.
      open: (others.length ? others : wrapped).map((g) => g.id),
      steal: takeable.filter((g) => g.id !== state.blocked).map((g) => g.id),
      swap: [],
      keep: false,
    };
  }
  if (state.phase === 'finalSwap') {
    return { open: [], steal: [], swap: takeable.map((g) => g.id), keep: true };
  }
  return none;
}

export function move(input, playerId, action = {}) {
  const state = clone(input);
  if (state.phase !== 'playing' && state.phase !== 'finalSwap') fail("The game isn't being played right now.");
  if (state.current !== playerId) fail("It isn't that player's turn.");
  const options = legal(state, playerId);
  const target = action.gift ? gift(state, action.gift) : null;

  if (action.type === 'open') {
    if (target && !target.opened && target.giver === playerId && !options.open.includes(target.id)) {
      fail(`That's the gift ${player(state, playerId)?.name ?? 'they'} brought. Pick another one.`);
    }
    if (!target || !options.open.includes(target.id)) fail("That gift can't be opened right now.");
    target.opened = true;
    target.holder = playerId;
    state.log.push({ t: 'open', by: playerId, gift: target.id });
    state.round += 1;
    state.blocked = null;
    if (state.round < state.order.length) {
      state.current = state.order[state.round];
    } else {
      finishRounds(state);
    }
    return state;
  }

  if (action.type === 'steal') {
    if (!target || !options.steal.includes(target.id)) fail("That gift can't be stolen right now.");
    const from = target.holder;
    target.holder = playerId;
    target.steals += 1;
    state.log.push({ t: 'steal', by: playerId, gift: target.id, from });
    // The player who lost it goes next, and can't take the same gift straight back.
    state.current = from;
    state.blocked = target.id;
    return state;
  }

  if (action.type === 'swap') {
    if (!target || !options.swap.includes(target.id)) fail("That gift can't be swapped for right now.");
    const own = giftHeldBy(state, playerId) ?? fail('There is no gift to swap.');
    const other = target.holder;
    target.holder = playerId;
    target.steals += 1;
    own.holder = other;
    state.log.push({ t: 'swap', by: playerId, gift: target.id, from: other, gave: own.id });
    finish(state);
    return state;
  }

  if (action.type === 'keep') {
    if (!options.keep) fail("There's nothing to keep right now.");
    state.log.push({ t: 'keep', by: playerId });
    finish(state);
    return state;
  }

  return fail("That isn't a move.");
}

function finishRounds(state) {
  const first = state.order[0];
  state.current = first;
  state.blocked = null;
  state.phase = 'finalSwap';
  const worthAsking = state.rules.finalSwap && legal(state, first).swap.length > 0;
  if (!worthAsking) finish(state);
}

function finish(state) {
  state.phase = 'done';
  state.current = null;
  state.blocked = null;
  state.log.push({ t: 'end' });
}

// The organizer can stop early. Whoever holds a gift keeps it.
export function end(input) {
  const state = clone(input);
  if (state.phase !== 'playing' && state.phase !== 'finalSwap') fail("The game isn't being played right now.");
  finish(state);
  return state;
}

// Undo. A snapshot holds only what a move changes, so putting one back doesn't lose a player who
// joined or a gift that was edited since it was taken.
export function snapshot(state) {
  return {
    phase: state.phase,
    round: state.round,
    current: state.current,
    blocked: state.blocked,
    log: state.log.length,
    gifts: state.gifts.map((g) => ({ id: g.id, opened: g.opened, holder: g.holder, steals: g.steals })),
  };
}

export function restore(input, snap) {
  const state = clone(input);
  state.phase = snap.phase;
  state.round = snap.round;
  state.current = snap.current;
  state.blocked = snap.blocked;
  for (const was of snap.gifts) {
    const g = gift(state, was.id);
    if (g) Object.assign(g, { opened: was.opened, holder: was.holder, steals: was.steals });
  }
  // Moves made since the snapshot leave the log; someone joining since then stays in it.
  state.log = state.log.filter((entry, index) => index < snap.log || entry.t === 'join');
  return state;
}

// The copy every browser gets. A wrapped gift shows its wrapping and nothing else, and who
// brought what stays out until the game is over.
export function publicView(state) {
  const over = state.phase === 'done';
  return {
    name: state.name,
    rules: state.rules,
    phase: state.phase,
    host: state.host,
    players: state.players.map((p) => ({ id: p.id, name: p.name, ready: Boolean(giftFrom(state, p.id)) })),
    order: state.order,
    round: state.round,
    current: state.current,
    blocked: state.blocked,
    gifts: state.gifts.map((g) => (g.opened
      ? {
        id: g.id, wrap: g.wrap, opened: true, title: g.title, link: g.link, note: g.note,
        holder: g.holder, steals: g.steals, ...(over ? { giver: g.giver } : {}),
      }
      : { id: g.id, wrap: g.wrap, opened: false, holder: null, steals: 0, ...(over ? { giver: g.giver, title: g.title, link: g.link, note: g.note } : {}) })),
    log: state.log.slice(-40),
    moves: state.log.length,
  };
}
