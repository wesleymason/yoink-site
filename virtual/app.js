// The virtual white elephant's screens. One page: with no ?g= it's the set-up page, with a
// game code it's that game, and with &present=1 it's the big view to share on a video call.

import * as R from './rules.js';
import * as api from './api.js';
import { confetti } from './confetti.js';

const params = new URLSearchParams(location.search);
const app = document.getElementById('app');

const S = {
  code: (params.get('g') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''),
  present: params.get('present') === '1',
  token: null,
  view: null,
  missing: null,      // a sentence, when the game can't be loaded
  busy: false,
  editingGift: false,
  editingRules: false, // the organizer changing the rules in the lobby
  playingFor: false,  // the organizer taking the current player's turn
  choseToPlay: false, // the organizer picked "Playing" on this device and hasn't added a gift yet
  handing: false,     // the organizer is choosing who takes over
  linking: false,     // the organizer is choosing whose link to get
  seatLink: null,     // { name, url }: a player's new personal link, ready to copy
  mounted: null,
  dealtAt: 0,         // when a newly drawn turn order arrived, so the list can deal itself in
};

// ---------- small helpers ----------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'html') el.innerHTML = value; // only ever our own markup, never a player's text
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return el;
}

// On the local test server, &seat=2 gives a tab its own seat, so one browser can be several players.
const testSeat = ['localhost', '127.0.0.1'].includes(location.hostname) ? (params.get('seat') ?? '') : '';
const storeKey = (code) => `yoink.virtual.${code}${testSeat ? `.${testSeat}` : ''}`;
const remember = (code, token) => { try { localStorage.setItem(storeKey(code), token); } catch { /* private mode */ } };
const recall = (code) => { try { return localStorage.getItem(storeKey(code)); } catch { return null; } };

const liveFlag = ['localhost', '127.0.0.1'].includes(location.hostname) && params.has('live') ? '&live=1' : '';
const gameLink = (code) => `${location.origin}${location.pathname}?g=${code}${testSeat ? `&seat=${testSeat}` : ''}${liveFlag}`;

let toastTimer;
// `kind` 'good' is the green one with a tick, for something that worked.
function toast(message, kind = '') {
  document.querySelector('.v-toast')?.remove();
  const el = h('div', { class: `v-toast${kind ? ` v-toast-${kind}` : ''}`, role: 'status' }, message);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 4200);
}

function safeLink(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch { return null; }
}

function outLink(url, label, cls = 'v-link') {
  const href = safeLink(url);
  return href ? h('a', { class: cls, href, target: '_blank', rel: 'noopener noreferrer nofollow' }, label) : null;
}

// A form's button is always live. When it's pressed with something missing, the empty fields
// get a red outline (until they are typed in) and nothing is sent. True when all are filled.
function filled(...required) {
  const empty = required.filter((input) => !input.value.trim());
  for (const input of empty) {
    input.classList.add('is-missing');
    input.setAttribute('aria-invalid', 'true');
    input.addEventListener('input', () => { input.classList.remove('is-missing'); input.removeAttribute('aria-invalid'); }, { once: true });
  }
  empty[0]?.focus();
  return empty.length === 0;
}

// A button that asks once more before doing something that can't be taken back.
function confirmButton(cls, label, sure, action) {
  let armed = false;
  const el = h('button', {
    class: cls, type: 'button', onclick: () => {
      if (armed) { action(); return; }
      armed = true;
      el.textContent = sure;
      el.classList.add('is-armed');
      setTimeout(() => { armed = false; el.textContent = label; el.classList.remove('is-armed'); }, 4000);
    },
  }, label);
  return el;
}

// The link that moves this player's seat to another device.
function deviceLink() {
  if (!S.token) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${gameLink(S.code)}#k=${S.token}`);
      toast('Copied. Open it on your other device to keep your seat. It is only for you.', 'good');
    } catch { toast("Couldn't copy the link."); }
  };
  return h('div', { class: 'v-device' }, 'Switching devices? ',
    h('button', { class: 'v-text-button', type: 'button', onclick: copy }, 'Copy your personal link'));
}

// ---------- wrapping paper ----------

const WRAP_COLORS = {
  berry: ['#FF4D6D', '#D13F59', '#FFC23D'],
  sky: ['#4DA8FF', '#2F86DB', '#FFC23D'],
  pine: ['#1FB57A', '#178F60', '#FFC23D'],
  sun: ['#FFC23D', '#E0A21F', '#FF4D6D'],
  plum: ['#8558EC', '#6A41C9', '#FFC23D'],
};

function wrapArt(wrap) {
  const [colorName, shape] = String(wrap).split('-');
  const [face, shade, ribbon] = WRAP_COLORS[colorName] ?? WRAP_COLORS.berry;
  const box = `
    <rect x="14" y="40" width="72" height="50" rx="8" fill="${face}"/>
    <rect x="8" y="26" width="84" height="20" rx="7" fill="${shade}"/>
    <rect x="43" y="26" width="14" height="64" fill="${ribbon}"/>
    <path d="M50 26c-6-16-26-14-22-4 2 6 14 6 22 4zm0 0c6-16 26-14 22-4-2 6-14 6-22 4z" fill="${ribbon}"/>`;
  const bag = `
    <path d="M36 30c0-18 28-18 28 0" fill="none" stroke="${shade}" stroke-width="5" stroke-linecap="round"/>
    <path d="M20 30h60l6 54a8 8 0 0 1-8 8H22a8 8 0 0 1-8-8z" fill="${face}"/>
    <path d="M20 30h60l1.6 14H18.4z" fill="${shade}"/>
    <circle cx="50" cy="64" r="11" fill="${ribbon}"/>`;
  return `<svg viewBox="0 0 100 100" aria-hidden="true">${shape === 'bag' ? bag : box}</svg>`;
}

const wrapEl = (wrap, cls = 'v-wrap') => h('span', { class: cls, html: wrapArt(wrap) });
// Every gift on the table is drawn at one size (the server still accepts a size; nothing sets one).
const giftWrap = (gift, cls) => wrapEl(gift.wrap, `${cls ?? 'v-wrap'} v-size-medium`);

// ---------- talking to the server ----------

// The pressed button shows a spinner the instant it is pressed and can't be pressed twice.
// `run` returns 'leaving' when the page is about to change, so the spinner stays until it does.
async function working(button, run) {
  if (!button || button.classList.contains('is-working')) return;
  button.classList.add('is-working');
  button.setAttribute('aria-busy', 'true');
  let leaving = false;
  try {
    leaving = (await run()) === 'leaving';
  } finally {
    if (!leaving) {
      button.classList.remove('is-working');
      button.removeAttribute('aria-busy');
    }
  }
}
const pressed = (event) => event.submitter ?? event.target.querySelector('[type="submit"]');

// Going back to a page the browser kept in memory brings it back exactly as it was left, with the
// spinner of the button that led away still turning. Nothing is in flight by then, so clear it.
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  for (const button of document.querySelectorAll('.is-working')) {
    button.classList.remove('is-working');
    button.removeAttribute('aria-busy');
  }
  S.busy = false;
  document.body.classList.remove('v-busy');
});

// A game this device just made is handed to the game page, so it opens without asking again.
const BOOT = 'yoink.virtual.boot';
function handOver(code, view) {
  try { sessionStorage.setItem(BOOT, JSON.stringify({ code, view: { v: view.v, game: view.game, me: view.me, host: view.host, mine: view.mine } })); } catch { /* private mode */ }
}
function handedOver(code) {
  try {
    const boot = JSON.parse(sessionStorage.getItem(BOOT) ?? 'null');
    sessionStorage.removeItem(BOOT);
    return boot?.code === code && boot.view?.game ? boot.view : null;
  } catch { return null; }
}

async function act(action, body = {}) {
  if (S.busy) return null;
  S.busy = true;
  document.body.classList.add('v-busy');
  try {
    const out = await api.send(action, { code: S.code, token: S.token, ...body });
    if (out.game) take(out);
    return out;
  } catch (error) {
    toast(error.message);
    return null;
  } finally {
    S.busy = false;
    document.body.classList.remove('v-busy');
  }
}

let pollTimer;
async function poll() {
  clearTimeout(pollTimer);
  if (!S.code) return;
  if (!S.busy) {
    try {
      const asked = S.token;
      const out = await api.view(S.code, asked, S.view?.v ?? 0);
      // An answer asked for before this device had its seat would put it back on the join screen.
      if (out?.game && asked === S.token) take(out);
    } catch (error) {
      if (!S.view) { S.missing = error.message; render(); return; }
    }
  }
  // A tab in the background checks less often; it still needs to notice "your turn".
  pollTimer = setTimeout(poll, S.view?.game.phase === 'done' ? 15000 : document.hidden ? 8000 : 2000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

// A newer copy of the game arrived: show what just happened, then redraw.
function take(next) {
  const before = S.view;
  if (before && next.v < before.v) return;
  S.view = next;
  if (before && next.game.moves > before.game.moves) {
    const latest = [...next.game.log].reverse().find((e) => ['open', 'steal', 'swap'].includes(e.t));
    const isNew = latest && next.game.log.indexOf(latest) >= next.game.log.length - (next.game.moves - before.game.moves);
    if (isNew) showMoment(next.game, latest);
  }
  if (next.game.current !== before?.game.current) S.playingFor = false;
  if (before && next.game.phase === 'lobby' && next.game.order.length && next.game.order.join() !== before.game.order.join()) S.dealtAt = Date.now();
  celebrate(before, next);
  render();
  answerHostCall();
}

// Someone without a seat is asking for the organizer's. A device that still has that seat says
// so by itself, which refuses them: the organizer's way back in is only for when no organizer
// device is left in the game.
let answering = false;
function answerHostCall() {
  if (answering || !S.view?.host || !S.view.game.hostCall) return;
  answering = true;
  api.send('here', { code: S.code, token: S.token })
    .then((out) => { if (out.game) take(out); })
    .catch(() => {})
    .finally(() => { answering = false; });
}

// Confetti when the game finishes, on every screen that is watching. Someone who opens a game
// that already finished gets it once on that device, not on every reload.
function celebrate(before, next) {
  const key = `yoink.virtual.${S.code}.finished`;
  const seen = () => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };
  const mark = (on) => { try { if (on) localStorage.setItem(key, '1'); else localStorage.removeItem(key); } catch { /* private mode */ } };
  if (next.game.phase !== 'done') { if (before?.game.phase === 'done') mark(false); return; }
  if (before ? before.game.phase === 'done' : seen()) return;
  mark(true);
  confetti();
}

// ---------- words ----------

// An organizer who only hosts isn't in the list of players; their name travels with the game.
const nameOf = (game, id) => game.players.find((p) => p.id === id)?.name ?? (id === game.host && game.hostName ? game.hostName : 'Someone');
const giftOf = (game, id) => game.gifts.find((g) => g.id === id);

function sentence(game, entry) {
  const who = nameOf(game, entry.by);
  const what = giftOf(game, entry.gift)?.title ?? 'a gift';
  switch (entry.t) {
    case 'open': return `${who} opened ${what}`;
    case 'steal': return `${who} stole ${what} from ${nameOf(game, entry.from)}`;
    case 'swap': return `${who} swapped for ${what}`;
    case 'keep': return `${who} kept their gift`;
    case 'join': return `${who} joined the game`;
    case 'start': return 'The game started';
    case 'end': return "That's the game";
    default: return '';
  }
}

const steals = (n) => `${n} ${n === 1 ? 'steal' : 'steals'}`;
const hasIcebreakers = (rules) => R.questions(rules).length > 0;

// The rules of this game, one sentence each.
function ruleLines(rules) {
  const max = rules.maxSteals;
  const chain = rules.maxChain ?? null;
  return [
    'On your turn, open a wrapped gift or steal one that is already open.',
    rules.stealBack
      ? 'If yours is stolen you go again, and you can steal it straight back.'
      : 'If yours is stolen you go again, but you can’t take the same gift straight back.',
    max === null ? 'Gifts never lock.' : `A gift locks after ${steals(max)}.`,
    chain === null ? null : `After ${steals(chain)} in a row, the next player has to open a wrapped gift.`,
    rules.finalSwap ? 'The first player gets one last swap at the end.' : null,
    hasIcebreakers(rules) ? 'Each player answers an icebreaker question before they pick.' : null,
    rules.priceLimit ? `Price limit: ${rules.priceLimit}.` : null,
  ].filter(Boolean);
}

function stealLabel(game, gift) {
  const max = game.rules.maxSteals;
  if (max !== null && gift.steals >= max) return 'Locked';
  if (!gift.steals) return max === null ? 'Not stolen yet' : `Locks after ${max} ${max === 1 ? 'steal' : 'steals'}`;
  return max === null ? `Stolen ${gift.steals} ${gift.steals === 1 ? 'time' : 'times'}` : `Stolen ${gift.steals} of ${max}`;
}

// ---------- the reveal ----------

let momentTimer;
// The pop-up fades out before it leaves the page.
function hideMoment(el) {
  if (!el.isConnected || el.classList.contains('is-leaving')) return;
  el.classList.add('is-leaving');
  setTimeout(() => el.remove(), 220);
}

function showMoment(game, entry) {
  document.querySelector('.v-moment')?.remove();
  const gift = giftOf(game, entry.gift);
  if (!gift) return;
  const headline = entry.t === 'open' ? `${nameOf(game, entry.by)} opened`
    : entry.t === 'steal' ? `${nameOf(game, entry.by)} stole`
      : `${nameOf(game, entry.by)} swapped for`;
  const el = h('div', { class: `v-moment v-moment-${entry.t}`, onclick: () => hideMoment(el) },
    h('div', { class: 'v-moment-card' },
      giftWrap(gift, 'v-wrap v-wrap-big'),
      h('p', { class: 'v-moment-who' }, headline),
      h('p', { class: 'v-moment-what' }, gift.title),
      // The player it was taken from reads "from you" on their own screen.
      entry.t !== 'open' ? h('p', { class: 'v-moment-from' }, `from ${S.view?.me && entry.from === S.view.me ? 'you' : nameOf(game, entry.from)}`) : null));
  document.body.append(el);
  clearTimeout(momentTimer);
  momentTimer = setTimeout(() => hideMoment(el), S.present ? 4500 : 3000);
}

// ---------- screens ----------

function screenKey() {
  if (!S.code) return 'landing';
  if (S.missing) return 'missing';
  if (!S.view) return 'loading';
  const { game, me, mine, host } = S.view;
  if (S.present) return 'present';
  const open = game.phase === 'lobby' || game.phase === 'playing';
  if (!me && open) return 'join';
  // The organizer first says whether they are playing. One who only hosts gets the follow-along
  // screen, with the controls under it, for the whole game.
  if (host && game.phase === 'lobby' && game.hostPlays === null && !mine && !S.choseToPlay) return 'role';
  if (host && game.hostPlays === false) return game.phase === 'lobby' && S.editingRules ? 'rules' : 'hosting';
  if (me && open && (!mine || S.editingGift)) return 'gift';
  if (game.phase === 'lobby' && S.view.host && S.editingRules) return 'rules';
  if (game.phase === 'lobby') return 'lobby';
  if (game.phase === 'done') return 'recap';
  return 'game';
}

function render() {
  const key = screenKey();
  document.body.dataset.screen = key;
  document.body.classList.toggle('v-presenting', S.present || key === 'hosting');
  if (S.view) {
    const { game, me } = S.view;
    const myTurn = me && game.current === me && (game.phase === 'playing' || game.phase === 'finalSwap');
    document.title = `${myTurn ? 'Your turn! ' : ''}${game.name} | Yoink`;
  }
  // A form someone is typing in is left alone when the game changes underneath it.
  if (['join', 'gift', 'rules', 'landing'].includes(key) && S.mounted === key) return;
  if (S.mounted !== key) window.scrollTo(0, 0);
  S.mounted = key;
  const screens = { landing, missing, loading, join: joinScreen, role: roleScreen, hosting: hostingScreen, gift: giftScreen, rules: rulesScreen, lobby, game: gameScreen, recap, present };
  app.replaceChildren(...[screens[key]()].flat().filter(Boolean));
  for (const pile of app.querySelectorAll('.v-wrapped')) pile.layPile?.();
}

function hero(title, lede, small = false) {
  return h('section', { class: `v-hero${small ? ' v-hero-small' : ''}` },
    h('img', { class: 'v-mascot', src: '../assets/img/mascot.svg', alt: '', width: 150, height: 140 }),
    h('h1', {}, title),
    lede ? h('p', { class: 'v-lede' }, lede) : null);
}

function field(label, input, hint) {
  return h('label', { class: 'v-field' }, h('span', { class: 'v-label' }, label), input, hint ? h('span', { class: 'v-hint' }, hint) : null);
}

function check(input, label, hint) {
  return h('label', { class: 'v-check' }, input, h('span', {}, label, hint ? h('span', { class: 'v-hint' }, hint) : null));
}

// The rule choices, used when a game is set up and when the organizer changes them in the lobby.
// `read()` gives the rules as chosen, or null (with a message) when something is missing.
function rulesFields(rules = R.DEFAULT_RULES) {
  const lockAfter = h('select', {},
    [1, 2, 3, 4, 5].map((n) => h('option', { value: n, selected: n === rules.maxSteals }, steals(n))),
    h('option', { value: 'none', selected: rules.maxSteals === null }, 'It never locks'));
  const chain = h('select', {},
    h('option', { value: 'none', selected: (rules.maxChain ?? null) === null }, 'No limit'),
    [1, 2, 3, 4, 5].map((n) => h('option', { value: n, selected: n === rules.maxChain }, steals(n))));
  const finalSwap = h('input', { type: 'checkbox', checked: Boolean(rules.finalSwap) });
  const stealBack = h('input', { type: 'checkbox', checked: Boolean(rules.stealBack) });
  const price = h('input', { type: 'text', maxlength: R.LIMITS.priceLimit, placeholder: '$25', autocomplete: 'off', value: rules.priceLimit ?? '' });
  const call = h('input', { type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', maxlength: R.LIMITS.link, placeholder: 'https://zoom.us/j/…', autocomplete: 'off', value: rules.callLink ?? '' });

  const chosen = rules.icebreakers?.packs ?? [];
  const own = h('textarea', { rows: 3, placeholder: 'What is the best gift you ever got?', autocomplete: 'off' });
  own.value = (rules.icebreakers?.own ?? []).join('\n');
  const icebreakers = h('input', { type: 'checkbox', checked: hasIcebreakers(rules) });
  const packs = R.PACKS.map((pack) => ({ id: pack.id, input: h('input', { type: 'checkbox', checked: chosen.includes(pack.id) }), label: `${pack.name} (${pack.prompts.length})` }));
  const more = h('div', { class: 'v-more', hidden: !icebreakers.checked },
    h('span', { class: 'v-label' }, 'Questions to use'),
    h('div', { class: 'v-packs' }, packs.map((pack) => check(pack.input, pack.label))),
    field('Your own questions (optional, one per line)', own));
  icebreakers.addEventListener('change', () => {
    more.hidden = !icebreakers.checked;
    // Turning it on with nothing picked starts from two packs, so it works without more taps.
    if (icebreakers.checked && !packs.some((pack) => pack.input.checked) && !own.value.trim()) {
      for (const pack of packs.slice(0, 2)) pack.input.checked = true;
    }
  });

  return {
    nodes: [
      field('A gift locks after', lockAfter, 'Once a gift has been stolen this many times, it stays put.'),
      field('Steals in a row', chain, 'After this many steals in one turn, the next player has to open a wrapped gift.'),
      check(finalSwap, 'The first player gets one last swap at the end'),
      check(stealBack, 'A stolen gift can be stolen straight back'),
      check(icebreakers, 'Icebreaker questions', 'Each player answers a question out loud before they pick.'),
      more,
      field('Price limit (optional)', price),
      field('Video call link (optional)', call, 'Players get a Join the call button.'),
    ],
    read() {
      const picked = packs.filter((pack) => pack.input.checked).map((pack) => pack.id);
      const written = own.value.split('\n').map((line) => line.trim()).filter(Boolean);
      if (icebreakers.checked && !picked.length && !written.length) {
        toast('Pick some icebreaker questions, write your own, or turn them off.');
        return null;
      }
      return {
        maxSteals: lockAfter.value === 'none' ? null : Number(lockAfter.value),
        maxChain: chain.value === 'none' ? null : Number(chain.value),
        finalSwap: finalSwap.checked,
        stealBack: stealBack.checked,
        priceLimit: price.value,
        callLink: call.value,
        icebreakers: icebreakers.checked ? { packs: picked, own: written } : { packs: [], own: [] },
      };
    },
  };
}

// The set-up page asks one thing first: starting a game or joining one. The choice lives in the
// address (#new, #join), so the browser's back button returns to it.
const landingMode = () => ({ '#new': 'create', '#join': 'join' })[location.hash] ?? null;

function goLanding(hash) {
  history.pushState(null, '', hash || location.pathname + location.search);
  S.mounted = null;
  render();
}

function landing() {
  const mode = landingMode();
  const back = () => h('button', { class: 'v-text-button', type: 'button', onclick: () => goLanding('') }, 'Back');
  const name = h('input', { type: 'text', maxlength: R.LIMITS.partyName, placeholder: 'Team holiday party', autocomplete: 'off' });
  const host = h('input', { type: 'text', maxlength: R.LIMITS.playerName, placeholder: 'Your first name', autocomplete: 'given-name' });
  const rules = rulesFields();
  const code = h('input', { type: 'text', maxlength: 60, placeholder: 'A46H7S', autocomplete: 'off' });

  async function create(event) {
    event.preventDefault();
    if (!filled(name, host)) return;
    if (!api.ready) { toast("The game isn't switched on yet. Check back soon."); return; }
    const chosen = rules.read();
    if (!chosen) return;
    await working(pressed(event), async () => {
      const out = await act('create', { name: name.value, hostName: host.value, rules: chosen });
      if (!out) return null;
      remember(out.code, out.token);
      handOver(out.code, out);
      // Counts that a game was made. Nothing about the game goes with it.
      window.gtag?.('event', 'virtual_game_created');
      location.assign(gameLink(out.code));
      return 'leaving';
    });
  }

  function join(event) {
    event.preventDefault();
    if (!filled(code)) return;
    const typed = code.value.trim();
    const fromLink = typed.match(/[?&]g=([A-Za-z0-9]+)/)?.[1];
    const clean = (fromLink ?? typed).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean) { code.value = ''; filled(code); return; }
    working(pressed(event), async () => { location.assign(gameLink(clean)); return 'leaving'; });
  }

  if (mode === 'create') {
    return [
      hero('Set up your game', 'You get one link to share. Nobody needs an account.', true),
      h('form', { novalidate: true, class: 'v-card v-narrow v-setup', onsubmit: create },
        field('Party name', name),
        field('Your name', host),
        h('h3', { class: 'v-subhead' }, 'The rules'),
        rules.nodes,
        h('button', { class: 'button v-wide', type: 'submit' }, 'Create the game'),
        back()),
    ];
  }

  if (mode === 'join') {
    return [
      hero('Join a game', 'Paste the code or link your organizer sent.', true),
      h('form', { novalidate: true, class: 'v-card v-narrow', onsubmit: join },
        field('Game code or link', code),
        h('button', { class: 'button v-wide v-sky', type: 'submit' }, 'Join'),
        back()),
    ];
  }

  return [
    hero('Virtual white elephant', 'Play on a video call. Everyone opens and steals from their own phone or laptop. Free, with no sign-up.'),
    h('div', { class: 'v-choices' },
      h('div', { class: 'v-card v-choice' },
        wrapEl('berry-box', 'v-wrap v-choice-art'),
        h('h2', {}, 'Start a game'),
        h('span', { class: 'v-muted' }, 'Set it up in a minute and share one link.'),
        h('button', { class: 'button v-wide', type: 'button', onclick: () => goLanding('#new') }, 'Start a game')),
      h('div', { class: 'v-card v-choice' },
        wrapEl('sky-bag', 'v-wrap v-choice-art'),
        h('h2', {}, 'Join a game'),
        h('span', { class: 'v-muted' }, 'Have a code or link from your organizer?'),
        h('button', { class: 'button v-wide v-sky', type: 'button', onclick: () => goLanding('#join') }, 'Join a game'))),
  ];
}

function loading() {
  return [hero('One moment', 'Finding your game.', true), h('div', { class: 'v-spinner', role: 'status', 'aria-label': 'Loading' })];
}

function missing() {
  return [
    hero("This game didn't open", S.missing, true),
    h('p', { class: 'v-center' }, h('a', { class: 'button', href: location.pathname }, 'Set up a new game')),
  ];
}

function joinScreen() {
  const { game } = S.view;
  const name = h('input', { type: 'text', maxlength: R.LIMITS.playerName, placeholder: 'Your first name', autocomplete: 'given-name' });
  async function join(event) {
    event.preventDefault();
    if (!filled(name)) return;
    await working(pressed(event), async () => {
      const out = await api.send('join', { code: S.code, name: name.value }).catch((error) => { toast(error.message); return null; });
      if (!out) return;
      S.token = out.token;
      remember(S.code, out.token);
      S.mounted = null;
      take(out);
    });
  }
  const started = game.phase === 'playing';
  return [
    hero(game.name, `${nameOf(game, game.host)} is running a virtual white elephant. ${started ? 'It has started, but you can still get in.' : 'Add your name to join.'}`, true),
    h('form', { novalidate: true, class: 'v-card v-narrow', onsubmit: join },
      field("What's your name?", name),
      h('button', { class: 'button v-wide v-pine', type: 'submit' }, 'Join the game'),
      h('p', { class: 'v-note' }, `${game.players.length} ${game.players.length === 1 ? 'player' : 'players'} so far${game.rules.priceLimit ? `. Price limit: ${game.rules.priceLimit}` : ''}.`)),
    h('div', { class: 'v-center v-watch' },
      h('a', { class: 'v-link', href: `${gameLink(S.code)}&present=1` }, 'Just watching? Open the big view'),
      h('div', { class: 'v-rejoin' }, 'Already joined? Open your personal link, or ask the organizer for a new one.'),
      hostBackControl()),
  ];
}

// The organizer's way back in when their browser has forgotten them and there is no one to ask
// for a link. The server gives any device that still has the organizer's seat a few seconds to
// answer; if none does, this device takes the seat. It is one element that redraws itself and
// is handed back to every redraw of the screen: the join screen is left alone while someone may
// be typing in it, and the game screen is rebuilt whenever the game changes.
let hostBackBox;
function hostBackControl() {
  if (hostBackBox) return hostBackBox;
  const box = hostBackBox = h('div', { class: 'v-hostback' });
  const show = (...children) => box.replaceChildren(...children);
  const idle = () => show(h('button', { class: 'v-text-button', type: 'button', onclick: ask }, "I'm the organizer"));
  const ask = () => show(
    h('p', { class: 'v-note' }, 'Lost your place as the organizer? This checks that no other device is running the game, then puts you back in.'),
    h('div', { class: 'v-handover-names' },
      h('button', { class: 'button small v-pine', type: 'button', onclick: (event) => working(event.currentTarget, check) }, 'Get back in'),
      h('button', { class: 'button small v-ghost', type: 'button', onclick: idle }, 'Cancel')));
  async function check() {
    const call = await api.send('hostcall', { code: S.code }).catch((error) => { toast(error.message); return null; });
    if (!call) return;
    if (call.game) take(call);
    const until = Date.now() + call.wait + 1000;
    const line = h('p', { class: 'v-note', role: 'status' });
    show(line);
    const tick = async () => {
      // Joined as a player meanwhile, or left the page: drop it.
      if (!box.isConnected) { idle(); return; }
      // An organizer device answered. No need to wait out the rest.
      if (S.view && !S.view.game.hostCall) {
        show(h('p', { class: 'v-note' }, 'The organizer is still in the game on another device. Use that one, or copy your personal link from it.'),
          h('button', { class: 'v-text-button', type: 'button', onclick: idle }, 'OK'));
        return;
      }
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left > 0) {
        line.textContent = `Checking for another organizer device. ${left} ${left === 1 ? 'second' : 'seconds'} to go.`;
        setTimeout(tick, 500);
        return;
      }
      line.textContent = 'Putting you back in.';
      const back = await api.send('hostseat', { code: S.code, claim: call.claim }).catch((error) => { toast(error.message); return null; });
      if (!back) { idle(); return; }
      S.token = back.token;
      remember(S.code, back.token);
      S.mounted = null;
      idle();
      take(back);
      toast('You are the organizer again.', 'good');
    };
    tick();
  }
  idle();
  return box;
}

function giftScreen() {
  const { game, mine } = S.view;
  let wrap = mine?.wrap ?? R.WRAPS[Math.floor(Math.random() * R.WRAPS.length)];
  const title = h('input', { type: 'text', maxlength: R.LIMITS.giftTitle, placeholder: 'Cozy socks', autocomplete: 'off', value: mine?.title ?? '' });
  const link = h('input', { type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', maxlength: R.LIMITS.link, placeholder: 'https://…', autocomplete: 'off', value: mine?.link ?? '' });
  const note = h('input', { type: 'text', maxlength: R.LIMITS.giftNote, placeholder: 'Size, flavor, anything worth knowing', autocomplete: 'off', value: mine?.note ?? '' });
  const picker = h('div', { class: 'v-wraps', role: 'radiogroup', 'aria-label': 'Wrapping' });
  const drawPicker = () => picker.replaceChildren(...R.WRAPS.map((id) => h('button', {
    type: 'button', class: `v-wrap-pick${id === wrap ? ' is-picked' : ''}`, role: 'radio', 'aria-checked': String(id === wrap),
    'aria-label': id.replace('-', ' '), onclick: () => { wrap = id; drawPicker(); }, html: wrapArt(id),
  })));
  drawPicker();

  async function save(event) {
    event.preventDefault();
    if (!filled(title)) return;
    await working(pressed(event), async () => {
      const out = await act('gift', { gift: { title: title.value, link: link.value, note: note.value, wrap } });
      if (!out) return;
      S.editingGift = false;
      S.mounted = null;
      render();
    });
  }

  return [
    hero(mine ? 'Change your gift' : 'Add your gift', 'This is the gift you are giving. It stays wrapped until someone opens it, and nobody sees who brought it until the end.', true),
    h('form', { novalidate: true, class: 'v-card v-narrow', onsubmit: save },
      field('What is it?', title),
      field('Link to it (optional)', link, 'A shop page, so whoever wins it can see it.'),
      field('Note (optional)', note),
      h('div', { class: 'v-field' }, h('span', { class: 'v-label' }, 'Wrap it'), picker),
      game.rules.priceLimit ? h('p', { class: 'v-note' }, `Price limit: ${game.rules.priceLimit}`) : null,
      h('button', { class: 'button v-wide v-pine', type: 'submit' }, mine ? 'Save' : 'Wrap it up'),
      mine ? h('button', { class: 'v-text-button', type: 'button', onclick: () => { S.editingGift = false; S.mounted = null; render(); } }, 'Cancel') : null,
      // The organizer can still go back: to the choice, or to only hosting if they came from there.
      !mine && S.view.host && game.phase === 'lobby'
        ? h('button', { class: 'v-text-button', type: 'button', onclick: async () => {
          S.choseToPlay = false;
          S.mounted = null;
          if (game.hostPlays === null) render(); else await act('role', { playing: false });
        } }, 'Back') : null),
  ];
}

// The organizer changing the rules before the game starts.
function rulesScreen() {
  const { game } = S.view;
  const rules = rulesFields(game.rules);
  const close = () => { S.editingRules = false; S.mounted = null; render(); };
  async function save(event) {
    event.preventDefault();
    const chosen = rules.read();
    if (!chosen) return;
    await working(pressed(event), async () => { if (await act('rules', { rules: chosen })) close(); });
  }
  return [
    hero('Change the rules', 'They can change until you start the game. Everyone sees the new rules right away.', true),
    h('form', { novalidate: true, class: 'v-card v-narrow', onsubmit: save },
      rules.nodes,
      h('button', { class: 'button v-wide v-pine', type: 'submit' }, 'Save the rules'),
      h('button', { class: 'v-text-button', type: 'button', onclick: close }, 'Cancel')),
  ];
}

async function copyGameLink() {
  const url = gameLink(S.code);
  try { await navigator.clipboard.writeText(url); toast('Link copied!', 'good'); } catch { toast(url); }
}

function shareCard(game) {
  const url = gameLink(S.code);
  const copy = copyGameLink;
  // The share sheet is a phone and tablet thing; a computer has one too, but Copy the link does the job there.
  const touchDevice = window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
  const share = navigator.share && touchDevice ? () => navigator.share({ title: game.name, text: `Join ${game.name}, a virtual white elephant`, url }).catch(() => {}) : null;
  return h('div', { class: 'v-card v-share' },
    h('h2', {}, 'Invite everyone'),
    h('p', { class: 'v-code' }, S.code),
    h('p', { class: 'v-url' }, url.replace(/^https?:\/\//, '')),
    h('div', { class: 'v-row' },
      h('button', { class: 'button small', type: 'button', onclick: copy }, 'Copy the link'),
      share ? h('button', { class: 'button small v-sky', type: 'button', onclick: share }, 'Share') : null));
}

function myGiftCard(mine, canEdit) {
  if (!mine) return null;
  return h('div', { class: 'v-card v-mine' },
    giftWrap(mine),
    h('div', { class: 'v-mine-text' },
      h('span', { class: 'v-eyebrow' }, 'Your gift'),
      // What it is stays off this screen, in case the screen is being shared on the call.
      h('b', {}, 'Wrapped and hidden')),
    canEdit ? h('button', { class: 'v-text-button', type: 'button', onclick: () => { S.editingGift = true; render(); } }, 'Change') : null);
}

// Who is in, with the organizer's Shuffle and Start under it.
function playersCard() {
  const { game, me, host } = S.view;
  const ready = game.players.filter((p) => p.ready).length;
  const enough = ready >= R.LIMITS.minPlayers;
  // The organizer can draw the turn order once everyone here has wrapped a gift.
  const canShuffle = enough && ready === game.players.length;
  const drawn = game.order.length > 0;
  const dealing = drawn && Date.now() - S.dealtAt < 1500;
  const byId = (id) => game.players.find((p) => p.id === id);
  const listed = drawn ? [...game.order.map(byId).filter(Boolean), ...game.players.filter((p) => !game.order.includes(p.id))] : game.players;
  const startNote = !enough ? `It takes ${R.LIMITS.minPlayers} players with a gift to start.`
    : drawn ? 'The turn order is set.'
      : canShuffle ? 'Shuffle the order, then start.'
        : 'Shuffle once everyone has wrapped a gift. Remove anyone who is not playing.';
  return h('div', { class: 'v-card' },
    h('h2', {}, drawn ? 'Turn order' : `Players (${game.players.length})`),
    game.players.length ? null : h('div', { class: 'v-muted' }, 'Nobody has joined yet.'),
    h('ul', { class: `v-players${drawn ? ' is-drawn' : ''}${dealing ? ' is-dealing' : ''}` }, listed.map((p, index) => h('li', { style: `--i:${index}` },
      drawn ? h('span', { class: 'v-order-n' }, game.order.includes(p.id) ? index + 1 : '') : null,
      h('span', { class: 'v-avatar' }, p.name.slice(0, 1).toUpperCase()),
      h('span', { class: 'v-player-name' }, p.name, p.id === me ? ' (you)' : '', p.id === game.host ? h('span', { class: 'v-chip' }, 'Organizer') : null),
      h('span', { class: `v-chip ${p.ready ? 'v-chip-ready' : 'v-chip-wait'}` }, p.ready ? 'Gift wrapped' : 'Adding a gift'),
      host && p.id !== me ? confirmButton('v-text-button', 'Remove', `Remove ${p.name}?`, () => act('kick', { player: p.id })) : null))),
    host ? h('div', { class: 'v-start' },
      canShuffle && !drawn ? h('button', { class: 'button v-wide v-plum', type: 'button', onclick: (event) => working(event.currentTarget, () => act('shuffle')) }, 'Shuffle the order') : null,
      // Start waits for the shuffle, so everyone has seen the order before the first turn.
      h('button', { class: 'button v-wide v-pine', type: 'button', disabled: !(enough && drawn), onclick: (event) => working(event.currentTarget, () => act('start')) }, 'Start the game'),
      drawn ? h('button', { class: 'v-text-button', type: 'button', onclick: () => act('shuffle') }, 'Shuffle again') : null,
      h('span', { class: 'v-start-note' }, startNote),
      seatLinkControl(),
      handoverControl()) : null);
}

// The organizer passes the game to one of the players, who gets every organizer control: for a
// dead battery, or an organizer who has to leave the call.
function handoverControl() {
  const { game } = S.view;
  const others = game.players.filter((p) => p.id !== game.host);
  if (!others.length) return null;
  if (!S.handing) return h('button', { class: 'v-text-button', type: 'button', onclick: () => { S.handing = true; render(); } }, 'Make someone else the organizer');
  const give = async (p) => {
    const out = await act('handover', { player: p.id });
    if (!out) return;
    S.handing = false;
    S.playingFor = false;
    S.mounted = null;
    render();
    toast(`${p.name} is the organizer now.`, 'good');
  };
  return h('div', { class: 'v-handover' },
    h('span', { class: 'v-host-note' }, 'Who should run the game?'),
    h('div', { class: 'v-handover-names' }, others.map((p) => confirmButton('button small v-ghost', p.name, `Tap again for ${p.name}`, () => give(p)))),
    h('button', { class: 'v-text-button', type: 'button', onclick: () => { S.handing = false; render(); } }, 'Cancel'));
}

// For a player whose browser has forgotten them: the organizer gets that player a new personal
// link and sends it to them. Fetching it and copying it are two taps, because a browser only
// lets a page copy straight after a tap.
function seatLinkControl() {
  const { game, me } = S.view;
  if (S.seatLink) {
    const { name, url } = S.seatLink;
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(url);
        toast(`Copied. Send it to ${name} only.`, 'good');
      } catch { toast("Couldn't copy the link."); }
    };
    return h('div', { class: 'v-handover' },
      h('span', { class: 'v-host-note' }, `${name}'s link is ready. Opening it puts them back in their seat.`),
      h('button', { class: 'button small v-sky', type: 'button', onclick: copy }, `Copy ${name}'s link`),
      h('button', { class: 'v-text-button', type: 'button', onclick: () => { S.seatLink = null; render(); } }, 'Done'));
  }
  const others = game.players.filter((p) => p.id !== me);
  if (!others.length) return null;
  if (!S.linking) return h('button', { class: 'v-text-button', type: 'button', onclick: () => { S.linking = true; render(); } }, 'Get a player back in');
  const fetchLink = async (p) => {
    const out = await act('seat', { player: p.id });
    if (!out?.seat) return;
    S.linking = false;
    S.seatLink = { name: p.name, url: `${gameLink(S.code)}#k=${out.seat.token}` };
    render();
  };
  return h('div', { class: 'v-handover' },
    h('span', { class: 'v-host-note' }, 'Who lost their seat?'),
    h('div', { class: 'v-handover-names' }, others.map((p) => h('button', { class: 'button small v-ghost', type: 'button', onclick: (event) => working(event.currentTarget, () => fetchLink(p)) }, p.name))),
    h('button', { class: 'v-text-button', type: 'button', onclick: () => { S.linking = false; render(); } }, 'Cancel'));
}

// Its own module in a playing organizer's lobby, under the code: the tab to share on the call.
function bigViewCard() {
  return h('div', { class: 'v-bigview' },
    h('div', { class: 'v-bigview-text' },
      h('span', { class: 'v-bigview-icon', 'aria-hidden': 'true', html: MONITOR_ICON }),
      h('b', {}, 'The tab to share on your call')),
    h('a', { class: 'button small v-sky v-wide', href: `${gameLink(S.code)}&present=1`, target: '_blank', rel: 'noopener' }, 'Open the big view'));
}

function rulesCard() {
  const { game, host } = S.view;
  return h('div', { class: 'v-card' },
    h('h2', {}, 'The rules'),
    h('ul', { class: 'v-rules' }, ruleLines(game.rules).map((line) => h('li', {}, line))),
    h('div', { class: 'v-row' },
      outLink(game.rules.callLink, 'Join the call', 'button small v-sky'),
      host ? h('button', { class: 'button small v-ghost', type: 'button', onclick: () => { S.editingRules = true; render(); } }, 'Change the rules') : null));
}

function lobby() {
  const { game, host, mine } = S.view;
  return [
    hero(game.name, host ? 'Share the link, wait for everyone to add a gift, then start.' : `Waiting for ${nameOf(game, game.host)} to ${game.order.length ? '' : 'shuffle names and '}start the game.`, true),
    // One column: getting people in and starting, then this player's gift and the rules.
    h('div', { class: 'v-columns v-columns-lobby' },
      h('div', { class: 'v-side' }, shareCard(game), host ? bigViewCard() : null, playersCard()),
      h('div', { class: 'v-side' }, myGiftCard(mine, true), rulesCard())),
    deviceLink(),
  ];
}

// ---------- the organizer: playing, or only hosting ----------

const MONITOR_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M8.5 20h7M12 16v4"/></svg>';

// Right after creating a game, the organizer says which they are.
function roleScreen() {
  const { game } = S.view;
  return [
    hero(game.name, 'Are you hosting or playing?', true),
    h('div', { class: 'v-choices' },
      h('div', { class: 'v-card v-choice' },
        h('span', { class: 'v-choice-art v-choice-icon', 'aria-hidden': 'true', html: MONITOR_ICON }),
        h('h2', {}, 'Hosting'),
        h('span', { class: 'v-muted' }, 'Run the game and share your screen. No gift needed.'),
        h('button', { class: 'button v-wide v-sky', type: 'button', onclick: (event) => working(event.currentTarget, () => act('role', { playing: false })) }, 'Hosting')),
      h('div', { class: 'v-card v-choice' },
        wrapEl('berry-box', 'v-wrap v-choice-art'),
        h('h2', {}, 'Playing'),
        h('span', { class: 'v-muted' }, 'Add a gift and take turns like everyone else.'),
        h('button', { class: 'button v-wide', type: 'button', onclick: () => { S.choseToPlay = true; render(); } }, 'Playing'))),
  ];
}

// The organizer's controls while a game is being played.
function organizerCard(showBigView) {
  const { game, me } = S.view;
  const up = game.current;
  return h('div', { class: 'v-card v-host' },
    h('h2', {}, 'Organizer'),
    h('div', { class: 'v-host-row' },
      up && up !== me ? h('button', { class: `button small ${S.playingFor ? 'v-sky' : 'v-pine'}`, type: 'button', onclick: () => { S.playingFor = !S.playingFor; render(); } },
        S.playingFor ? 'Stop playing for them' : `Play for ${nameOf(game, up)}`) : null,
      h('button', { class: 'button small v-ghost', type: 'button', onclick: () => act('undo') }, 'Undo the last move')),
    showBigView ? h('a', { class: 'button small v-sky', href: `${gameLink(S.code)}&present=1`, target: '_blank', rel: 'noopener' }, 'Open the big view') : null,
    showBigView ? h('span', { class: 'v-host-note' }, 'The tab to share on your call') : null,
    confirmButton('v-text-button', 'End the game early', 'Tap again to end it', () => act('end')),
    seatLinkControl(),
    handoverControl());
}

// An organizer who only hosts sees the follow-along screen (the one to share on the call) with
// their controls under it.
function hostingScreen() {
  const { game } = S.view;
  const below = game.phase === 'lobby' ? [
    playersCard(),
    rulesCard(),
    h('div', { class: 'v-device' }, 'Want to play too? ',
      h('button', { class: 'v-text-button', type: 'button', onclick: () => act('role', { playing: true }) }, 'Add your gift')),
  ] : game.phase === 'done' ? [
    h('div', { class: 'v-after' },
      h('button', { class: 'v-text-button', type: 'button', onclick: () => act('undo') }, 'Undo the last move'),
      h('div', { class: 'v-after-row' },
        h('button', { class: 'button', type: 'button', onclick: shareRecap }, 'Share recap'),
        h('a', { class: 'button v-sky', href: location.pathname }, 'Set up another game'))),
  ] : [organizerCard(false)];
  return [present(true), h('div', { class: `v-hostpanel${game.phase === 'lobby' || game.phase === 'done' ? '' : ' is-game'}` }, below), deviceLink()];
}

function orderStrip(game) {
  return h('ol', { class: 'v-order' }, game.order.map((id, index) => h('li', {
    class: [id === game.current ? 'is-up' : '', game.phase === 'playing' && index < game.round && id !== game.current ? 'is-done' : ''].join(' ').trim(),
  }, h('span', { class: 'v-order-n' }, index + 1), nameOf(game, id))));
}

function logList(game, count) {
  const entries = game.log.filter((e) => e.t !== 'start').slice(-count).reverse();
  if (!entries.length) return null;
  return h('ul', { class: 'v-log' }, entries.map((entry) => h('li', {}, sentence(game, entry))));
}

// Who is acting on this device right now: this player on their turn, or the organizer when
// they have chosen to play for whoever is up.
function actingAs() {
  const { game, me, host } = S.view;
  if (game.current && game.current === me) return me;
  if (host && S.playingFor && game.current) return game.current;
  return null;
}

function turnBanner(game, me) {
  const up = game.current;
  const last = game.log[game.log.length - 1];
  const stolenFrom = last?.t === 'steal' && last.from === up;
  if (game.phase === 'finalSwap') {
    return up === me
      ? ['Your final swap', 'Swap your gift for any gift that isn’t locked, or keep what you have.']
      : [`${nameOf(game, up)}'s final swap`, `${nameOf(game, up)} went first, so they get one last swap.`];
  }
  // After the last steal a turn allows, whoever is up can only open.
  const mustOpen = R.outOfSteals(game);
  if (up === me) {
    if (!stolenFrom) return ['Your turn', 'Open a wrapped gift or steal one that is already open.'];
    const next = mustOpen ? 'That was the last steal this turn, so open a wrapped gift.'
      : game.rules.stealBack ? 'Open a wrapped gift, steal a different one, or steal it back.'
        : 'Open a wrapped gift or steal a different one.';
    return ['Your gift was stolen!', `${nameOf(game, last.by)} took it. ${next}`];
  }
  return stolenFrom
    ? [`${nameOf(game, up)} goes again`, `${last.by === me ? 'You' : nameOf(game, last.by)} stole their gift.${mustOpen ? ' That was the last steal this turn, so they open a wrapped one.' : ''}`]
    : [`${nameOf(game, up)}'s turn`, 'They are choosing a gift to open or steal.'];
}

// The question for whoever is up, on their own screen and on everyone else's.
function promptCard(game, me) {
  if (!game.prompt) return null;
  const mine = game.current === me;
  return h('div', { class: 'v-prompt' },
    h('span', { class: 'v-eyebrow' }, mine ? 'Your icebreaker' : `${nameOf(game, game.current)}'s icebreaker`),
    h('p', { class: 'v-prompt-q' }, game.prompt),
    h('p', { class: 'v-muted v-small' }, mine ? 'Say your answer on the call before you pick.' : 'They answer on the call before they pick.'),
    // The organizer can swap the question for another one if the group would rather not answer it.
    S.view.host ? h('button', { class: 'v-text-button v-prompt-next', type: 'button', onclick: (event) => working(event.currentTarget, () => act('question')) }, 'New question') : null);
}

// How many gifts go in each row so no row is left with a straggler: 6 in a space 5 wide is
// 3 and 3, 7 is 4 and 3, 21 is 5, 4, 4, 4, 4. Rows never differ by more than one.
function evenRows(count, cols) {
  if (count <= 0) return [];
  const rows = Math.ceil(count / Math.max(1, cols));
  const base = Math.floor(count / rows);
  const extra = count % rows;
  return Array.from({ length: rows }, (_, row) => base + (row < extra ? 1 : 0));
}

// Lays the wrapped gifts out in those rows at whatever width the pile has. Every row runs the
// full width, so its edges line up with the modules below: a row with fewer gifts has wider tiles.
const PILE_TILE = 104;
const PILE_GAP = 12;
function balancePile(el) {
  let laid = '';
  const lay = () => {
    const tiles = [...el.children];
    const width = el.clientWidth;
    if (!width || !tiles.length) return;
    const cols = Math.max(1, Math.floor((width + PILE_GAP) / (PILE_TILE + PILE_GAP)));
    const key = `${cols}:${tiles.length}`;
    if (key === laid) return;
    laid = key;
    let index = 0;
    for (const size of evenRows(tiles.length, cols)) {
      // A pixel under an exact share, so rounding can never push a tile to the next row; the
      // tiles then grow to fill the row.
      const basis = `calc((100% - ${(size - 1) * PILE_GAP}px) / ${size} - 1px)`;
      for (let place = 0; place < size; place += 1) {
        tiles[index].style.flex = `1 1 ${basis}`;
        index += 1;
      }
    }
  };
  // render() calls this as soon as the screen is in the page, so the first paint is already
  // even; the observer covers the window changing width afterwards.
  el.layPile = lay;
  if (typeof ResizeObserver === 'function') new ResizeObserver(lay).observe(el);
  return el;
}

window.addEventListener('resize', () => { for (const pile of document.querySelectorAll('.v-wrapped')) pile.layPile?.(); });

function giftBoard(game, options, actor, mineId) {
  const wrapped = game.gifts.filter((g) => !g.opened);
  const opened = game.gifts.filter((g) => g.opened);
  const send = (type, gift) => act('move', { type, gift, ...(actor && actor !== S.view.me ? { as: actor } : {}) });
  return [
    wrapped.length ? h('section', { class: 'v-board' },
      h('h2', {}, `Wrapped (${wrapped.length})`),
      balancePile(h('div', { class: 'v-wrapped' }, wrapped.map((g) => {
        const can = options.open.includes(g.id);
        return h(can ? 'button' : 'div', {
          class: `v-wrapped-gift${can ? ' is-open-able' : ''}`, type: can ? 'button' : null,
          'aria-label': can ? 'Open this gift' : null, onclick: can ? (event) => working(event.currentTarget, () => send('open', g.id)) : null,
        }, giftWrap(g), g.id === mineId ? h('span', { class: 'v-chip' }, 'Yours') : can ? h('span', { class: 'v-chip v-chip-ready' }, 'Open') : null);
      })))) : null,
    opened.length ? h('section', { class: 'v-board' },
      h('h2', {}, `Opened (${opened.length})`),
      h('div', { class: 'v-opened' }, opened.map((g) => {
        const locked = game.rules.maxSteals !== null && g.steals >= game.rules.maxSteals;
        const canSteal = options.steal.includes(g.id);
        const canSwap = options.swap.includes(g.id);
        return h('article', { class: `v-gift${locked ? ' is-locked' : ''}${g.holder === S.view.me ? ' is-mine' : ''}` },
          giftWrap(g),
          h('div', { class: 'v-gift-text' },
            h('b', {}, g.title),
            g.note ? h('span', { class: 'v-muted' }, g.note) : null,
            h('span', { class: 'v-holder' }, g.holder === S.view.me ? 'You have it' : `${nameOf(game, g.holder)} has it`),
            h('span', { class: 'v-row' },
              h('span', { class: `v-chip ${locked ? 'v-chip-locked' : ''}` }, stealLabel(game, g)),
              outLink(g.link, 'See it'))),
          canSteal ? h('button', { class: 'button small', type: 'button', onclick: (event) => working(event.currentTarget, () => send('steal', g.id)) }, 'Steal') : null,
          canSwap ? h('button', { class: 'button small v-plum', type: 'button', onclick: (event) => working(event.currentTarget, () => send('swap', g.id)) }, 'Swap for this') : null,
          !canSteal && !canSwap && actor && g.id === game.blocked ? h('span', { class: 'v-muted v-small' }, 'Just stolen, so not this one') : null);
      }))) : null,
  ];
}

function gameScreen() {
  const { game, me, host, mine } = S.view;
  const actor = actingAs();
  // Playing for someone else, this device doesn't know which wrapped gift is theirs; the server
  // says so if it's picked.
  const options = actor ? R.legal(game, actor, actor === me ? mine?.id : null) : { open: [], steal: [], swap: [], keep: false };
  const [headline, detail] = turnBanner(game, me);
  const up = game.current;
  const sendKeep = () => act('move', { type: 'keep', ...(actor !== me ? { as: actor } : {}) });
  return [
    h('section', { class: `v-turn${up === me ? ' is-me' : ''}` },
      h('p', { class: 'v-eyebrow' }, game.name),
      h('h1', {}, headline),
      h('p', { class: 'v-lede' }, detail),
      promptCard(game, me),
      actor && actor !== me ? h('p', { class: 'v-chip v-chip-wait' }, `You are playing for ${nameOf(game, actor)}`) : null,
      options.keep ? h('button', { class: 'button v-pine', type: 'button', onclick: (event) => working(event.currentTarget, sendKeep) }, actor === me ? 'Keep my gift' : 'Keep their gift') : null,
      outLink(game.rules.callLink, 'Join the call', 'v-link')),
    // One column at every width: the gifts, then the order, what happened and your gift.
    h('div', { class: 'v-columns v-columns-stack' },
      h('div', {}, giftBoard(game, options, actor, mine?.id)),
      h('aside', { class: 'v-side' },
        h('div', { class: 'v-card' }, h('h2', {}, 'Turn order'), orderStrip(game)),
        h('div', { class: 'v-card' }, h('h2', {}, 'What happened'), logList(game, 8) ?? h('p', { class: 'v-muted' }, 'Nothing yet.')),
        myGiftCard(mine && !game.gifts.find((g) => g.id === mine.id)?.opened ? mine : null, true),
        host ? organizerCard(true) : null)),
    me ? deviceLink() : h('div', { class: 'v-center' }, hostBackControl()),
  ];
}

function recapList(game) {
  const held = game.gifts.filter((g) => g.holder);
  return h('ul', { class: 'v-recap' }, held.map((g) => h('li', {},
    giftWrap(g),
    h('div', { class: 'v-gift-text' },
      h('b', {}, `${nameOf(game, g.holder)} got ${g.title}`),
      g.note ? h('span', { class: 'v-muted' }, g.note) : null,
      h('span', { class: 'v-muted' }, g.giver === g.holder ? 'Their own gift came back to them' : `From ${nameOf(game, g.giver)}`),
      outLink(g.link, 'See it')))));
}

// Copies the link to this page, which shows the recap to anyone who opens it.
async function shareRecap() {
  const url = gameLink(S.code);
  try { await navigator.clipboard.writeText(url); toast('Recap copied!', 'good'); } catch { toast(url); }
}

function recap() {
  const { game, me, host } = S.view;
  const mineNow = me ? game.gifts.find((g) => g.holder === me) : null;
  const iSend = me ? game.gifts.find((g) => g.giver === me && g.holder && g.holder !== me) : null;
  const unopened = game.gifts.filter((g) => !g.holder);
  return [
    hero("That's the game!", mineNow ? `You ended up with ${mineNow.title}${mineNow.giver === me ? ', your own gift' : ''}.` : `Here is who got what in ${game.name}.`, true),
    iSend ? h('div', { class: 'v-card v-narrow v-send' }, h('b', {}, `${nameOf(game, iSend.holder)} won the gift you brought.`), h('span', {}, `Arrange with ${nameOf(game, iSend.holder)} for sending.`)) : null,
    h('div', { class: 'v-card v-narrow' }, h('h2', {}, 'Who got what'), recapList(game),
      unopened.length ? h('p', { class: 'v-note' }, `${unopened.length} ${unopened.length === 1 ? 'gift was' : 'gifts were'} never opened.`) : null),
    h('div', { class: 'v-after' },
      host ? h('button', { class: 'v-text-button', type: 'button', onclick: () => act('undo') }, 'Undo the last move') : null,
      h('div', { class: 'v-after-row' },
        h('button', { class: 'button', type: 'button', onclick: shareRecap }, 'Share recap'),
        h('a', { class: 'button v-sky', href: location.pathname }, 'Set up another game'))),
  ];
}

// The big view's end screen: one card a player, large enough to read on a shared screen.
function resultCards(game) {
  return h('ul', { class: 'v-results' }, game.gifts.filter((g) => g.holder).map((g) => h('li', { class: 'v-result' },
    giftWrap(g),
    h('b', { class: 'v-result-name' }, nameOf(game, g.holder)),
    h('span', { class: 'v-result-gift' }, g.title),
    g.note ? h('span', { class: 'v-muted' }, g.note) : null,
    h('span', { class: 'v-chip' }, g.giver === g.holder ? 'Their own gift' : `From ${nameOf(game, g.giver)}`),
    outLink(g.link, 'See it'))));
}

// The view to share on the call. No buttons: it only shows.
function present(hosting = false) {
  const { game } = S.view;
  if (game.phase === 'lobby') {
    const drawn = game.order.length > 0;
    const dealing = drawn && Date.now() - S.dealtAt < 1500;
    const listed = drawn ? [...game.order.map((id) => game.players.find((p) => p.id === id)).filter(Boolean), ...game.players.filter((p) => !game.order.includes(p.id))] : game.players;
    return h('section', { class: 'v-present' },
      h('p', { class: 'v-eyebrow' }, 'Virtual white elephant'),
      h('h1', {}, game.name),
      h('p', { class: 'v-present-join' }, 'Join at ', h('b', {}, `${location.host}${location.pathname}`), ' with the code'),
      h('p', { class: 'v-code v-code-big' }, S.code),
      // The organizer's own copy lists the players in a card below, with the link to copy here.
      hosting ? h('div', { class: 'v-present-copy' }, h('button', { class: 'button small', type: 'button', onclick: copyGameLink }, 'Copy the link')) : null,
      hosting ? null : h('ul', { class: `v-present-players${dealing ? ' is-dealing' : ''}` }, listed.map((p, index) => h('li', { class: p.ready ? 'is-ready' : '', style: `--i:${index}` },
        drawn && game.order.includes(p.id) ? h('span', { class: 'v-order-n' }, index + 1) : null, p.name))),
      hosting ? null : h('p', { class: 'v-muted' }, drawn ? 'The turn order is set.' : `${game.players.filter((p) => p.ready).length} of ${game.players.length} have wrapped a gift`));
  }
  if (game.phase === 'done') {
    const unopened = game.gifts.filter((g) => !g.holder).length;
    return h('section', { class: 'v-present' },
      h('img', { class: 'v-mascot', src: '../assets/img/mascot.svg', alt: '', width: 150, height: 140 }),
      h('p', { class: 'v-eyebrow' }, game.name),
      h('h1', {}, "That's the game!"),
      h('p', { class: 'v-lede' }, 'Here is who got what.'),
      resultCards(game),
      unopened ? h('p', { class: 'v-muted v-results-note' }, `${unopened} ${unopened === 1 ? 'gift was' : 'gifts were'} never opened.`) : null);
  }
  const [headline, detail] = turnBanner(game, null);
  const none = { open: [], steal: [], swap: [], keep: false };
  // The organizer's copy can take the turn of whoever is up.
  const actor = hosting ? actingAs() : null;
  const options = actor ? R.legal(game, actor, null) : none;
  return h('section', { class: 'v-present' },
    h('p', { class: 'v-eyebrow' }, game.name),
    h('h1', {}, headline),
    h('p', { class: 'v-lede' }, detail),
    promptCard(game, null),
    actor ? h('div', { class: 'v-present-acting' },
      h('span', { class: 'v-chip v-chip-wait' }, `You are playing for ${nameOf(game, actor)}`),
      options.keep ? h('button', { class: 'button v-pine', type: 'button', onclick: (event) => working(event.currentTarget, () => act('move', { type: 'keep', as: actor })) }, 'Keep their gift') : null) : null,
    // One stacked column, like the players' screens.
    h('div', { class: 'v-columns v-columns-stack' },
      h('div', {}, giftBoard(game, options, actor, null)),
      h('aside', { class: 'v-side' },
        h('div', { class: 'v-card' }, h('h2', {}, 'Turn order'), orderStrip(game)),
        h('div', { class: 'v-card' }, h('h2', {}, 'What happened'), logList(game, 6) ?? h('p', { class: 'v-muted' }, 'Nothing yet.')))));
}

// ---------- start ----------

// A personal link (#k=…) moves a seat to this device. True when the address had one.
function takePersonalLink() {
  const handed = location.hash.match(/k=([a-f0-9]{20,})/)?.[1];
  if (!handed) return false;
  remember(S.code, handed);
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}

if (S.code) {
  takePersonalLink();
  // Pasting a personal link into a tab that already has the game open changes only the part
  // after the #, so the page isn't loaded again: take the seat from it here.
  window.addEventListener('hashchange', () => {
    if (S.present || !takePersonalLink()) return;
    S.token = recall(S.code);
    S.view = null;
    S.mounted = null;
    render();
    poll();
  });
  S.token = S.present ? null : recall(S.code);
  document.body.classList.toggle('v-presenting', S.present);
  const boot = S.token ? handedOver(S.code) : null;
  if (boot) take(boot); else render();
  poll();
} else {
  render();
  // Back and forward move between the choice and its two forms.
  window.addEventListener('popstate', () => { S.mounted = null; render(); });
}
