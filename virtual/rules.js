// The virtual white elephant's rules, as plain functions over one JSON document.
// The browser uses this file to know which buttons to offer; the server uses the same file to
// decide whether a move is allowed, so the two can't disagree.

import { PACKS } from './prompts.js';

export { PACKS };

export const LIMITS = {
  minPlayers: 3,
  maxPlayers: 60,
  partyName: 40,
  playerName: 24,
  giftTitle: 60,
  giftNote: 140,
  link: 500,
  priceLimit: 20,
  ownPrompts: 30,
  prompt: 140,
};

export const WRAPS = [
  'berry-box', 'sky-box', 'pine-box', 'sun-box', 'plum-box',
  'berry-bag', 'sky-bag', 'pine-bag', 'sun-bag', 'plum-bag',
];

// How big the wrapped gift looks on the table. A gift saved before sizes existed is medium.
export const SIZES = ['small', 'medium', 'large'];
export const sizeOf = (g) => (SIZES.includes(g?.size) ? g.size : 'medium');

// maxSteals: steals before a gift locks (null = never). maxChain: steals in a row before the
// next player has to open a wrapped gift (null = no limit). stealBack: whether a player can take
// their gift straight back from whoever just stole it. icebreakers: the question packs in play
// and the organizer's own questions; with neither, there are no questions.
export const DEFAULT_RULES = {
  maxSteals: 3, maxChain: null, stealBack: false, finalSwap: true, priceLimit: '', callLink: '',
  icebreakers: { packs: [], own: [] },
};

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

function cleanIcebreakers(input) {
  const packs = Array.isArray(input?.packs) ? input.packs : [];
  const own = Array.isArray(input?.own) ? input.own : String(input?.own ?? '').split('\n');
  const questions = [...new Set(own.map((line) => text(line, LIMITS.prompt, 'An icebreaker question')).filter(Boolean))];
  if (questions.length > LIMITS.ownPrompts) fail(`That's a lot of your own questions (${LIMITS.ownPrompts} at most).`);
  return { packs: PACKS.map((pack) => pack.id).filter((id) => packs.includes(id)), own: questions };
}

export function cleanRules(input = {}) {
  const maxSteals = input.maxSteals === null ? null : Number(input.maxSteals ?? DEFAULT_RULES.maxSteals);
  if (maxSteals !== null && (!Number.isInteger(maxSteals) || maxSteals < 1 || maxSteals > 5)) fail('Steals before a gift locks has to be 1 to 5, or unlimited.');
  const maxChain = input.maxChain === null || input.maxChain === undefined ? null : Number(input.maxChain);
  if (maxChain !== null && (!Number.isInteger(maxChain) || maxChain < 1 || maxChain > 5)) fail('Steals in a row has to be 1 to 5, or no limit.');
  return {
    maxSteals,
    maxChain,
    stealBack: Boolean(input.stealBack),
    finalSwap: input.finalSwap === undefined ? DEFAULT_RULES.finalSwap : Boolean(input.finalSwap),
    priceLimit: text(input.priceLimit, LIMITS.priceLimit, 'The price limit'),
    callLink: link(input.callLink, 'The video call link'),
    icebreakers: cleanIcebreakers(input.icebreakers),
  };
}

// Every question the rules put in play.
export function questions(rules) {
  const chosen = rules?.icebreakers?.packs ?? [];
  return [...PACKS.filter((pack) => chosen.includes(pack.id)).flatMap((pack) => pack.prompts), ...(rules?.icebreakers?.own ?? [])];
}

export function newGame({ name, hostName, rules } = {}) {
  const state = {
    name: text(name, LIMITS.partyName, 'The party name', true),
    rules: cleanRules(rules),
    phase: 'lobby',
    host: null,
    // The organizer starts out as a player. hostPlays: null until they choose, false once they
    // say they are only hosting (they then leave `players`), true once they say they are playing.
    hostName: '',
    hostPlays: null,
    players: [],
    gifts: [],
    order: [],
    round: 0,
    current: null,
    blocked: null,
    chain: 0,
    deck: [],
    log: [],
    seq: 0,
  };
  const { state: withHost, id } = addPlayer(state, hostName);
  withHost.host = id;
  withHost.hostName = player(withHost, id).name;
  return withHost;
}

// The organizer chooses, before the game starts, between playing and only hosting. A host who
// only hosts brings no gift and takes no turn: they leave the list of players, and a gift they
// had added goes with them. Choosing to play puts them back.
export function setHostRole(input, playing) {
  const state = clone(input);
  if (state.phase !== 'lobby') fail('That can only change before the game starts.');
  const name = state.hostName || player(state, state.host)?.name || 'The organizer';
  if (playing) {
    if (!player(state, state.host)) {
      if (state.players.length >= LIMITS.maxPlayers) fail(`This game is full (${LIMITS.maxPlayers} players).`);
      state.players.unshift({ id: state.host, name });
    }
    state.hostPlays = true;
    return state;
  }
  state.hostName = name;
  state.players = state.players.filter((p) => p.id !== state.host);
  state.gifts = state.gifts.filter((g) => g.giver !== state.host);
  state.order = [];
  state.hostPlays = false;
  return state;
}

// The organizer hands the game to one of the players, who gets every organizer control from
// then on. It works at any point in the game. An organizer who was playing stays a player.
export function handOver(input, playerId) {
  const state = clone(input);
  const next = player(state, playerId) ?? fail("That player isn't in this game.");
  if (next.id === state.host) fail('They are already the organizer.');
  state.host = next.id;
  state.hostName = next.name;
  state.hostPlays = true;
  return state;
}

// ---------- the organizer getting back in ----------

// How long the organizer's own devices get to say "still here" before the seat can be taken.
// A tab in the background checks in every 8 seconds, so this leaves room for one to answer.
export const HOST_CHECK_MS = 20000;
const HOST_CALL_LIFE_MS = 120000;

// An organizer whose browser has forgotten them has no one to ask for a link. So a device
// without the seat can ask for it: any device that still holds the organizer's seat answers by
// itself, which refuses the request. If none answers in time, the seat can be taken.
export function callHost(input, claimHash, now) {
  const state = clone(input);
  if (state.phase === 'done') fail('This game is over.');
  state.hostCall = { hash: claimHash, at: now, here: false };
  return state;
}

export function answerHostCall(input) {
  const state = clone(input);
  if (state.hostCall) state.hostCall.here = true;
  return state;
}

export function claimHost(input, claimHash, now) {
  const state = clone(input);
  const call = state.hostCall;
  if (!call || call.hash !== claimHash || now - call.at > HOST_CALL_LIFE_MS) fail('That check has run out. Start it again.');
  if (call.here) fail('The organizer is still in the game on another device.');
  if (now - call.at < HOST_CHECK_MS) fail('Still checking. Give it a few more seconds.');
  delete state.hostCall;
  return state;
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

// True once this turn has used up its steals in a row, so the player who is up has to open.
// (A game made before this rule existed has neither field, and is never out of steals.)
export function outOfSteals(state) {
  const cap = state.rules.maxChain ?? null;
  return cap !== null && (state.chain ?? 0) >= cap;
}

// The question for the player whose turn in the order it is. It stays with them: someone who is
// stolen from and picks again in the same round doesn't get another.
export function promptNow(state) {
  if (state.phase !== 'playing' || !state.deck?.length) return null;
  if (state.current !== state.order[state.round] || (state.chain ?? 0) > 0) return null;
  return state.deck[state.round % state.deck.length];
}

// The organizer swaps the question in play for another one, when the group would rather not
// answer it. The one they passed on goes to the back of the deck, so nobody else is dealt it
// unless the game runs through every question.
export function nextQuestion(input) {
  const state = clone(input);
  if (promptNow(state) === null) fail("There's no question to change right now.");
  if (state.deck.length < 2) fail('There are no other questions to switch to.');
  const at = state.round % state.deck.length;
  if (at === state.deck.length - 1) state.deck.push(state.deck.shift());
  else state.deck.push(...state.deck.splice(at, 1));
  return state;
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
  if (playerId === state.host) state.hostName = p.name;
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
  state.order = [];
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
    size: sizeOf(details),
  };
  const existing = giftFrom(state, playerId);
  if (existing) {
    if (existing.opened) fail("That gift has been opened, so it can't change now.");
    Object.assign(existing, fields);
    return state;
  }
  state.gifts.push({ id: `g${++state.seq}`, giver: playerId, ...fields, opened: false, holder: null, steals: 0 });
  // An order drawn in the lobby was drawn without this player, so it no longer stands.
  if (state.phase === 'lobby') state.order = [];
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

// True when the lobby has a turn order that covers exactly the players with a gift.
export function orderDrawn(state) {
  const ready = readyPlayers(state).map((p) => p.id);
  const order = state.order ?? [];
  return order.length > 0 && order.length === ready.length && ready.every((id) => order.includes(id));
}

// The organizer draws the turn order in the lobby, for everyone to see, once every player has
// wrapped a gift. It can be drawn again. `shuffle` takes an array and returns it in a new order,
// so tests can pass a fixed one.
export function drawOrder(input, shuffle = shuffled) {
  const state = clone(input);
  if (state.phase !== 'lobby') fail('The order is set once the game starts.');
  const ready = readyPlayers(state).map((p) => p.id);
  if (ready.length < LIMITS.minPlayers) fail(`It takes at least ${LIMITS.minPlayers} players with a gift to shuffle.`);
  if (ready.length < state.players.length) fail('Wait until everyone has wrapped a gift, then shuffle.');
  state.order = shuffle(ready);
  return state;
}

// Starting keeps an order drawn in the lobby, and draws one if there isn't one.
export function start(input, shuffle = shuffled) {
  const state = clone(input);
  if (state.phase !== 'lobby') fail('This game has already started.');
  const ready = readyPlayers(state).map((p) => p.id);
  if (ready.length < LIMITS.minPlayers) fail(`It takes at least ${LIMITS.minPlayers} players with a gift to start.`);
  if (!orderDrawn(state)) state.order = shuffle(ready);
  state.round = 0;
  state.current = state.order[0];
  state.blocked = null;
  state.chain = 0;
  // One question a player, dealt now so everyone sees the same one. A game can't outgrow the
  // deck: with more players than questions it goes round again.
  state.deck = shuffle(questions(state.rules)).slice(0, LIMITS.maxPlayers);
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
      steal: outOfSteals(state) ? [] : takeable.filter((g) => g.id !== state.blocked).map((g) => g.id),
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
    state.chain = 0;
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
    // The player who lost it goes next. Unless the rules allow it, they can't take the same
    // gift straight back.
    state.current = from;
    state.blocked = state.rules.stealBack ? null : target.id;
    state.chain = (state.chain ?? 0) + 1;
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
  state.chain = 0;
  state.phase = 'finalSwap';
  const worthAsking = state.rules.finalSwap && legal(state, first).swap.length > 0;
  if (!worthAsking) finish(state);
}

function finish(state) {
  state.phase = 'done';
  state.current = null;
  state.blocked = null;
  state.chain = 0;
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
    chain: state.chain ?? 0,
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
  state.chain = snap.chain ?? 0;
  for (const was of snap.gifts) {
    const g = gift(state, was.id);
    if (g) Object.assign(g, { opened: was.opened, holder: was.holder, steals: was.steals });
  }
  // Moves made since the snapshot leave the log; someone joining since then stays in it.
  state.log = state.log.filter((entry, index) => index < snap.log || entry.t === 'join');
  return state;
}

// The copy every browser gets. A wrapped gift shows its wrapping and size and nothing else, and
// who brought what stays out until the game is over.
export function publicView(state) {
  const over = state.phase === 'done';
  return {
    name: state.name,
    rules: state.rules,
    phase: state.phase,
    host: state.host,
    // A game made before the organizer could only host has neither field: its host is a player.
    hostName: state.hostName || player(state, state.host)?.name || '',
    hostPlays: state.hostPlays === undefined ? true : state.hostPlays,
    players: state.players.map((p) => ({ id: p.id, name: p.name, ready: Boolean(giftFrom(state, p.id)) })),
    order: state.order,
    round: state.round,
    current: state.current,
    blocked: state.blocked,
    chain: state.chain ?? 0,
    // Only the question in play goes out, never the rest of the deck.
    prompt: promptNow(state),
    gifts: state.gifts.map((g) => (g.opened
      ? {
        id: g.id, wrap: g.wrap, size: sizeOf(g), opened: true, title: g.title, link: g.link, note: g.note,
        holder: g.holder, steals: g.steals, ...(over ? { giver: g.giver } : {}),
      }
      : { id: g.id, wrap: g.wrap, size: sizeOf(g), opened: false, holder: null, steals: 0, ...(over ? { giver: g.giver, title: g.title, link: g.link, note: g.note } : {}) })),
    log: state.log.slice(-40),
    moves: state.log.length,
    // True while someone is asking for the organizer's seat and no organizer device has answered.
    hostCall: Boolean(state.hostCall && !state.hostCall.here),
  };
}
