import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../../virtual/rules.js';
import { createService, memoryStore } from '../service.js';

const inOrder = (list) => [...list];

// A started game: Ana (organizer), Ben, Cy and Di, each with a gift, playing in that order.
function table(rules = {}, names = ['Ana', 'Ben', 'Cy', 'Di']) {
  let state = R.newGame({ name: 'Team swap', hostName: names[0], rules });
  for (const name of names.slice(1)) state = R.addPlayer(state, name).state;
  for (const p of state.players) state = R.setGift(state, p.id, { title: `${p.name}'s gift`, wrap: 'sky-box' });
  state = R.start(state, inOrder);
  const [a, b, c, d] = state.players.map((p) => p.id);
  const giftOf = (id) => R.giftFrom(state, id).id;
  return { state, a, b, c, d, ga: giftOf(a), gb: giftOf(b), gc: giftOf(c), gd: d ? giftOf(d) : null };
}

test('a game needs three players with a gift', () => {
  let state = R.newGame({ name: 'Swap', hostName: 'Ana' });
  state = R.addPlayer(state, 'Ben').state;
  state = R.addPlayer(state, 'Cy').state;
  state = R.setGift(state, 'p1', { title: 'Mug' });
  state = R.setGift(state, 'p2', { title: 'Socks' });
  assert.throws(() => R.start(state), /at least 3/);
  state = R.setGift(state, 'p3', { title: 'Candle' });
  assert.equal(R.start(state, inOrder).current, 'p1');
});

test('opening passes the turn down the order', () => {
  const t = table();
  let s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  assert.equal(s.current, t.b);
  assert.equal(R.giftHeldBy(s, t.a).id, t.gb);
});

test("you can't open the gift you brought while another is wrapped", () => {
  const t = table();
  assert.ok(!R.legal(t.state, t.a).open.includes(t.ga));
  assert.throws(() => R.move(t.state, t.a, { type: 'open', gift: t.ga }), /brought. Pick another/);
});

test('your own gift is on offer when it is the last one wrapped', () => {
  const t = table({}, ['Ana', 'Ben', 'Cy']);
  let s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  s = R.move(s, t.b, { type: 'open', gift: t.ga });
  assert.deepEqual(R.legal(s, t.c).open, [t.gc]);
});

test('whoever is stolen from goes next and cannot take it straight back', () => {
  const t = table();
  let s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  s = R.move(s, t.b, { type: 'steal', gift: t.gb });
  assert.equal(s.current, t.a);
  assert.ok(!R.legal(s, t.a).steal.includes(t.gb));
  assert.throws(() => R.move(s, t.a, { type: 'steal', gift: t.gb }), /can't be stolen/);
  // Ana opens another, and the turn goes on to the third player, not back to Ben.
  s = R.move(s, t.a, { type: 'open', gift: t.gc });
  assert.equal(s.current, t.c);
});

test('a gift locks after the set number of steals', () => {
  const t = table({ maxSteals: 1 });
  let s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  s = R.move(s, t.b, { type: 'steal', gift: t.gb });
  s = R.move(s, t.a, { type: 'open', gift: t.gc });
  assert.ok(R.isLocked(s, R.gift(s, t.gb)));
  assert.ok(!R.legal(s, t.c).steal.includes(t.gb));
  assert.ok(R.legal(s, t.c).steal.includes(t.gc));
});

test('unlimited steals never lock', () => {
  const t = table({ maxSteals: null });
  let s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  for (let i = 0; i < 6; i += 1) {
    s = R.move(s, s.current, { type: 'steal', gift: t.gb === s.blocked ? null : t.gb });
    s = R.move(s, s.current, { type: 'open', gift: R.legal(s, s.current).open[0] });
    if (s.phase !== 'playing') break;
  }
  assert.ok(!R.isLocked(s, R.gift(s, t.gb)));
});

test("it isn't your move when it isn't your turn", () => {
  const t = table();
  assert.throws(() => R.move(t.state, t.b, { type: 'open', gift: t.ga }), /turn/);
  assert.deepEqual(R.legal(t.state, t.b), { open: [], steal: [], swap: [], keep: false });
});

function playOut(t) {
  let s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  s = R.move(s, t.b, { type: 'open', gift: t.gc });
  s = R.move(s, t.c, { type: 'open', gift: t.gd });
  return R.move(s, t.d, { type: 'open', gift: t.ga });
}

test('the first player gets a final swap', () => {
  const t = table();
  let s = playOut(t);
  assert.equal(s.phase, 'finalSwap');
  assert.equal(s.current, t.a);
  s = R.move(s, t.a, { type: 'swap', gift: t.gd });
  assert.equal(s.phase, 'done');
  assert.equal(R.gift(s, t.gd).holder, t.a);
  assert.equal(R.gift(s, t.gb).holder, t.c);
  // Everyone still holds exactly one gift.
  assert.deepEqual(s.gifts.map((g) => g.holder).sort(), [t.a, t.b, t.c, t.d].sort());
});

test('the first player can keep what they have', () => {
  const t = table();
  const s = R.move(playOut(t), t.a, { type: 'keep' });
  assert.equal(s.phase, 'done');
  assert.equal(R.gift(s, t.gb).holder, t.a);
});

test('with the final swap off, the game ends on the last gift', () => {
  const t = table({ finalSwap: false });
  assert.equal(playOut(t).phase, 'done');
});

test('someone who joins late takes the last turn', () => {
  const t = table();
  let s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  const joined = R.addPlayer(s, 'Eve');
  s = joined.state;
  assert.ok(!s.order.includes(joined.id));
  s = R.setGift(s, joined.id, { title: 'Late gift', wrap: 'pine-bag' });
  assert.equal(s.order.at(-1), joined.id);
  s = R.move(s, t.b, { type: 'open', gift: t.gc });
  s = R.move(s, t.c, { type: 'open', gift: t.gd });
  s = R.move(s, t.d, { type: 'open', gift: R.giftFrom(s, joined.id).id });
  assert.equal(s.current, joined.id);
  s = R.move(s, joined.id, { type: 'open', gift: t.ga });
  assert.equal(s.phase, 'finalSwap');
});

test('nobody joins once the gifts are all open', () => {
  const t = table();
  assert.throws(() => R.addPlayer(playOut(t), 'Eve'), /finished taking players/);
});

test('undo puts the last move back and keeps a late joiner', () => {
  const t = table();
  const before = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  const snap = R.snapshot(before);
  let s = R.move(before, t.b, { type: 'steal', gift: t.gb });
  const joined = R.addPlayer(s, 'Eve');
  s = R.setGift(joined.state, joined.id, { title: 'Late gift' });
  s = R.restore(s, snap);
  assert.equal(s.current, t.b);
  assert.equal(R.gift(s, t.gb).holder, t.a);
  assert.equal(R.gift(s, t.gb).steals, 0);
  assert.ok(R.player(s, joined.id));
  assert.equal(s.order.at(-1), joined.id);
  assert.deepEqual(s.log.map((e) => e.t), ['start', 'open', 'join']);
});

test('a wrapped gift tells browsers nothing but its wrapping and size', () => {
  const t = table();
  const s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  const view = R.publicView(s);
  const wrapped = view.gifts.find((g) => g.id === t.gc);
  assert.deepEqual(Object.keys(wrapped).sort(), ['holder', 'id', 'opened', 'size', 'steals', 'wrap']);
  const open = view.gifts.find((g) => g.id === t.gb);
  assert.equal(open.title, "Ben's gift");
  assert.equal(open.giver, undefined);
  // The same rules run on that copy in the browser.
  assert.deepEqual(R.legal(view, t.b, t.gb), R.legal(s, t.b));
});

test('who brought what comes out when the game is over', () => {
  const t = table({ finalSwap: false });
  assert.ok(R.publicView(playOut(t)).gifts.every((g) => g.giver));
});

test('gift details are checked', () => {
  let state = R.newGame({ name: 'Swap', hostName: 'Ana' });
  assert.throws(() => R.setGift(state, 'p1', { title: '  ' }), /can't be empty/);
  assert.throws(() => R.setGift(state, 'p1', { title: 'Mug', link: 'javascript:alert(1)' }), /web address/);
  state = R.setGift(state, 'p1', { title: 'Mug', link: 'example.com/mug', wrap: 'nope' });
  assert.equal(R.giftFrom(state, 'p1').link, 'https://example.com/mug');
  assert.equal(R.giftFrom(state, 'p1').wrap, R.WRAPS[0]);
});

// The server around the rules.

async function served() {
  const store = memoryStore();
  const service = createService({ rules: R, store });
  const call = async (body) => {
    const out = await service.handle(body);
    return { status: out.status, ...out.body };
  };
  const made = await call({ action: 'create', name: 'Team swap', hostName: 'Ana' });
  const ben = await call({ action: 'join', code: made.code, name: 'Ben' });
  const cy = await call({ action: 'join', code: made.code, name: 'Cy' });
  const seats = { ana: made.token, ben: ben.token, cy: cy.token };
  for (const [name, token] of Object.entries(seats)) {
    await call({ action: 'gift', code: made.code, token, gift: { title: `${name} gift` } });
  }
  return { call, code: made.code, seats, store };
}

test('server: a seat is tied to the device that joined', async () => {
  const { call, code, seats } = await served();
  const mine = await call({ action: 'view', code, token: seats.ben });
  assert.equal(mine.me, 'p2');
  assert.equal(mine.host, false);
  assert.equal(mine.mine.title, 'ben gift');
  const stranger = await call({ action: 'view', code, token: 'made-up' });
  assert.equal(stranger.me, null);
  assert.equal(stranger.mine, null);
  const lower = await call({ action: 'view', code: code.toLowerCase(), token: seats.ana });
  assert.equal(lower.host, true);
});

test('server: only the organizer starts, and may move for someone', async () => {
  const { call, code, seats } = await served();
  assert.match((await call({ action: 'start', code, token: seats.ben })).error, /organizer/);
  const started = await call({ action: 'start', code, token: seats.ana });
  assert.equal(started.game.phase, 'playing');
  const current = started.game.current;
  const tokenOf = { p1: seats.ana, p2: seats.ben, p3: seats.cy };
  const notCurrent = Object.keys(tokenOf).find((id) => id !== current && id !== 'p1') ?? 'p2';
  const wrapped = started.game.gifts.map((g) => g.id);
  // A player who isn't up can't move, for themselves or by claiming to be someone else.
  const cheat = await call({ action: 'move', code, token: tokenOf[notCurrent], type: 'open', gift: wrapped[0], as: current });
  assert.equal(cheat.status, 400);
  // The organizer can.
  const view = await call({ action: 'view', code, token: tokenOf[current] });
  const pick = R.legal(view.game, current, view.mine.id).open[0];
  const moved = await call({ action: 'move', code, token: seats.ana, type: 'open', gift: pick, as: current });
  assert.equal(moved.status, 200);
  assert.equal(moved.game.gifts.find((g) => g.id === pick).holder, current);
});

test('server: undo, and an unchanged view costs nothing', async () => {
  const { call, code, seats } = await served();
  const started = await call({ action: 'start', code, token: seats.ana });
  const current = started.game.current;
  const tokenOf = { p1: seats.ana, p2: seats.ben, p3: seats.cy };
  const view = await call({ action: 'view', code, token: tokenOf[current] });
  const pick = R.legal(view.game, current, view.mine.id).open[0];
  const moved = await call({ action: 'move', code, token: tokenOf[current], type: 'open', gift: pick });
  assert.deepEqual(await call({ action: 'view', code, token: seats.ana, known: moved.v }), { status: 200, v: moved.v });
  assert.match((await call({ action: 'undo', code, token: seats.ben })).error, /organizer/);
  const undone = await call({ action: 'undo', code, token: seats.ana });
  assert.equal(undone.game.current, current);
  assert.ok(undone.game.gifts.every((g) => !g.opened));
  assert.match((await call({ action: 'undo', code, token: seats.ana })).error, /nothing to undo/);
});

test('server: two joins at the same instant both land', async () => {
  const { call, code } = await served();
  const [d, e] = await Promise.all([
    call({ action: 'join', code, name: 'Di' }),
    call({ action: 'join', code, name: 'Eve' }),
  ]);
  assert.notEqual(d.me, e.me);
  const view = await call({ action: 'view', code });
  assert.deepEqual(view.game.players.map((p) => p.name), ['Ana', 'Ben', 'Cy', 'Di', 'Eve'].sort((x, y) => view.game.players.findIndex((p) => p.name === x) - view.game.players.findIndex((p) => p.name === y)));
  assert.equal(view.game.players.length, 5);
});

test('server: a removed player loses their seat', async () => {
  const { call, code, seats } = await served();
  await call({ action: 'kick', code, token: seats.ana, player: 'p3' });
  const gone = await call({ action: 'view', code, token: seats.cy });
  assert.equal(gone.me, null);
  assert.equal(gone.game.players.length, 2);
});

// ---------- house rules ----------

test('with steal-backs on, you can take your gift straight back', () => {
  const t = table({ stealBack: true });
  let s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  s = R.move(s, t.b, { type: 'steal', gift: t.gb });
  assert.ok(R.legal(s, t.a).steal.includes(t.gb));
  s = R.move(s, t.a, { type: 'steal', gift: t.gb });
  assert.equal(s.current, t.b);
  assert.equal(R.gift(s, t.gb).steals, 2);
});

test('after the set number of steals in a row, the next player has to open', () => {
  const t = table({ maxChain: 2 });
  let s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  s = R.move(s, t.b, { type: 'open', gift: t.ga });
  s = R.move(s, t.c, { type: 'steal', gift: t.gb });   // Cy takes Ana's
  assert.ok(R.legal(s, t.a).steal.length > 0);
  s = R.move(s, t.a, { type: 'steal', gift: t.ga });   // Ana takes Ben's: two in a row
  assert.equal(s.current, t.b);
  assert.ok(R.outOfSteals(s));
  assert.deepEqual(R.legal(s, t.b).steal, []);
  assert.throws(() => R.move(s, t.b, { type: 'steal', gift: t.gb }), /can't be stolen/);
  assert.ok(R.legal(s, t.b).open.length > 0);
  // Opening ends the run, so the next player may steal again.
  s = R.move(s, t.b, { type: 'open', gift: t.gd });
  assert.equal(s.current, t.d);
  assert.ok(!R.outOfSteals(s));
  assert.ok(R.legal(s, t.d).steal.length > 0);
});

test('undo puts the run of steals back too', () => {
  const t = table({ maxChain: 1 });
  let s = R.move(t.state, t.a, { type: 'open', gift: t.gb });
  const before = R.snapshot(s);
  s = R.move(s, t.b, { type: 'steal', gift: t.gb });
  assert.ok(R.outOfSteals(s));
  s = R.restore(s, before);
  assert.ok(!R.outOfSteals(s));
  assert.ok(R.legal(s, t.b).steal.includes(t.gb));
});

test('the limit on steals in a row is checked', () => {
  assert.throws(() => R.cleanRules({ maxChain: 9 }), /Steals in a row/);
  assert.equal(R.cleanRules({ maxChain: '3' }).maxChain, 3);
  assert.equal(R.cleanRules({}).maxChain, null);
  assert.equal(R.cleanRules({}).stealBack, false);
});

// ---------- icebreakers ----------

test('icebreaker choices are tidied', () => {
  const rules = R.cleanRules({ icebreakers: { packs: ['work', 'made-up', 'gifts'], own: 'One?\n\n  Two?  \nOne?' } });
  assert.deepEqual(rules.icebreakers, { packs: ['gifts', 'work'], own: ['One?', 'Two?'] });
  assert.deepEqual(R.cleanRules({}).icebreakers, { packs: [], own: [] });
  assert.throws(() => R.cleanRules({ icebreakers: { own: Array.from({ length: 31 }, (_, i) => `Question ${i}?`) } }), /at most/);
  assert.throws(() => R.cleanRules({ icebreakers: { own: ['x'.repeat(141)] } }), /too long/);
});

test('every pack has questions, with no repeats anywhere', () => {
  const all = R.PACKS.flatMap((pack) => pack.prompts);
  assert.ok(R.PACKS.every((pack) => pack.id && pack.name && pack.prompts.length >= 10));
  assert.equal(new Set(all).size, all.length);
  assert.ok(all.every((q) => q.length <= R.LIMITS.prompt && !/[–—]/.test(q)));
});

test('each player in the order gets one question, and the rest stay hidden', () => {
  const t = table({ icebreakers: { own: ['One?', 'Two?'] } });
  let s = t.state;
  assert.equal(R.publicView(s).prompt, 'One?');
  assert.equal(R.publicView(s).deck, undefined);
  s = R.move(s, t.a, { type: 'open', gift: t.gb });
  assert.equal(R.publicView(s).prompt, 'Two?');
  // Ben steals, so Ana picks again: she has answered hers, and gets no new one.
  s = R.move(s, t.b, { type: 'steal', gift: t.gb });
  assert.equal(R.publicView(s).prompt, null);
  // More players than questions: it goes round again.
  s = R.move(s, t.a, { type: 'open', gift: t.gc });
  assert.equal(s.current, t.c);
  assert.equal(R.publicView(s).prompt, 'One?');
});

test('a pack deals its own questions, and no icebreakers means no question', () => {
  const t = table({ icebreakers: { packs: ['gifts'] } });
  assert.equal(R.publicView(t.state).prompt, R.PACKS.find((pack) => pack.id === 'gifts').prompts[0]);
  assert.equal(R.publicView(table().state).prompt, null);
});

test('rules can change in the lobby and not after', () => {
  let state = R.newGame({ name: 'Swap', hostName: 'Ana' });
  state = R.setRules(state, { stealBack: true, maxChain: 3, icebreakers: { packs: ['takes'] } });
  assert.equal(state.rules.stealBack, true);
  assert.equal(state.rules.maxChain, 3);
  assert.equal(state.rules.maxSteals, 3);
  assert.deepEqual(state.rules.icebreakers.packs, ['takes']);
  assert.throws(() => R.setRules(table().state, { stealBack: true }), /once the game starts/);
});

test('a game made before these rules existed still plays', () => {
  const t = table();
  const old = JSON.parse(JSON.stringify(t.state));
  delete old.chain; delete old.deck;
  delete old.rules.maxChain; delete old.rules.stealBack; delete old.rules.icebreakers;
  let s = R.move(old, t.a, { type: 'open', gift: t.gb });
  s = R.move(s, t.b, { type: 'steal', gift: t.gb });
  assert.ok(!R.legal(s, t.a).steal.includes(t.gb));
  assert.equal(R.publicView(s).prompt, null);
  assert.equal(R.restore(s, { phase: 'playing', round: 1, current: t.b, blocked: null, log: 2, gifts: [] }).chain, 0);
});

test('server: the organizer changes the rules, a player cannot', async () => {
  const { call } = await served();
  const made = await call({ action: 'create', name: 'Swap', hostName: 'Ana' });
  const ben = await call({ action: 'join', code: made.code, name: 'Ben' });
  const refused = await call({ action: 'rules', code: made.code, token: ben.token, rules: { stealBack: true } });
  assert.match(refused.error, /Only the organizer/);
  const changed = await call({ action: 'rules', code: made.code, token: made.token, rules: { stealBack: true, icebreakers: { own: 'Best gift?' } } });
  assert.equal(changed.game.rules.stealBack, true);
  assert.deepEqual(changed.game.rules.icebreakers.own, ['Best gift?']);
});

test('a gift has a box size, medium unless chosen', () => {
  let state = R.newGame({ name: 'Swap', hostName: 'Ana' });
  state = R.setGift(state, 'p1', { title: 'Mug' });
  assert.equal(R.giftFrom(state, 'p1').size, 'medium');
  state = R.setGift(state, 'p1', { title: 'Mug', size: 'large' });
  assert.equal(R.giftFrom(state, 'p1').size, 'large');
  assert.equal(R.publicView(state).gifts[0].size, 'large');
  state = R.setGift(state, 'p1', { title: 'Mug', size: 'enormous' });
  assert.equal(R.giftFrom(state, 'p1').size, 'medium');
  // A gift saved before sizes existed shows as medium.
  delete state.gifts[0].size;
  assert.equal(R.publicView(state).gifts[0].size, 'medium');
});

test('the organizer can draw the turn order in the lobby, and starting keeps it', () => {
  let state = R.newGame({ name: 'Swap', hostName: 'Ana' });
  for (const name of ['Ben', 'Cy']) state = R.addPlayer(state, name).state;
  const [a, b, c] = state.players.map((p) => p.id);
  state = R.setGift(state, a, { title: 'One' });
  state = R.setGift(state, b, { title: 'Two' });
  // Not until everyone has wrapped a gift.
  assert.throws(() => R.drawOrder(state), /at least 3 players/);
  state = R.setGift(state, c, { title: 'Three' });
  assert.equal(R.orderDrawn(state), false);
  const reversed = (list) => [...list].reverse();
  state = R.drawOrder(state, reversed);
  assert.deepEqual(state.order, [c, b, a]);
  assert.equal(R.orderDrawn(state), true);
  assert.deepEqual(R.publicView(state).order, [c, b, a]);
  // Changing a gift that is already in keeps the order; starting keeps it too.
  state = R.setGift(state, a, { title: 'One, better' });
  assert.deepEqual(state.order, [c, b, a]);
  const started = R.start(state, inOrder);
  assert.deepEqual(started.order, [c, b, a]);
  assert.equal(started.current, c);
  assert.throws(() => R.drawOrder(started), /once the game starts/);
});

test('a drawn order is dropped when the players with a gift change', () => {
  let state = R.newGame({ name: 'Swap', hostName: 'Ana' });
  for (const name of ['Ben', 'Cy', 'Di']) state = R.addPlayer(state, name).state;
  const [a, b, c, d] = state.players.map((p) => p.id);
  for (const id of [a, b, c]) state = R.setGift(state, id, { title: `Gift ${id}` });
  // Di has joined but not wrapped a gift yet.
  assert.throws(() => R.drawOrder(state), /everyone has wrapped/);
  state = R.setGift(state, d, { title: 'Late gift' });
  state = R.drawOrder(state, inOrder);
  assert.equal(state.order.length, 4);
  // Someone new wraps a gift: the order was drawn without them.
  const joined = R.addPlayer(state, 'Eli');
  assert.equal(joined.state.order.length, 4);
  assert.deepEqual(R.setGift(joined.state, joined.id, { title: 'New' }).order, []);
  // Someone is removed.
  assert.deepEqual(R.removePlayer(state, d).order, []);
  // With no order drawn, starting draws one.
  assert.equal(R.start(R.removePlayer(state, d), inOrder).order.length, 3);
});

test('the server lets only the organizer shuffle', async () => {
  const service = createService({ rules: R, store: memoryStore() });
  const made = (await service.handle({ action: 'create', name: 'Swap', hostName: 'Ana' })).body;
  const tokens = [made.token];
  for (const name of ['Ben', 'Cy']) tokens.push((await service.handle({ action: 'join', code: made.code, name })).body.token);
  for (const token of tokens) await service.handle({ action: 'gift', code: made.code, token, gift: { title: 'A gift' } });
  const refused = await service.handle({ action: 'shuffle', code: made.code, token: tokens[1] });
  assert.equal(refused.status, 400);
  const drawn = await service.handle({ action: 'shuffle', code: made.code, token: tokens[0] });
  assert.equal(drawn.status, 200);
  assert.equal(drawn.body.game.order.length, 3);
  const started = await service.handle({ action: 'start', code: made.code, token: tokens[0] });
  assert.deepEqual(started.body.game.order, drawn.body.game.order);
});

test('an organizer who only hosts brings no gift and takes no turn', () => {
  let state = R.newGame({ name: 'Swap', hostName: 'Amy' });
  const host = state.host;
  assert.equal(state.hostPlays, null);
  assert.equal(R.publicView(state).hostPlays, null);
  assert.equal(R.publicView(state).hostName, 'Amy');
  state = R.setGift(state, host, { title: 'Changed my mind' });
  for (const name of ['Ben', 'Cy', 'Di']) state = R.addPlayer(state, name).state;
  state = R.setHostRole(state, false);
  assert.equal(state.hostPlays, false);
  assert.deepEqual(state.players.map((p) => p.name), ['Ben', 'Cy', 'Di']);
  assert.equal(state.gifts.length, 0);
  assert.equal(state.host, host);
  assert.equal(R.publicView(state).hostName, 'Amy');
  // They can't add a gift while only hosting.
  assert.throws(() => R.setGift(state, host, { title: 'Sneaky' }), /isn't in this game/);
  for (const p of state.players) state = R.setGift(state, p.id, { title: `${p.name}'s gift` });
  // Everyone playing has wrapped a gift, so the order can be drawn without the host.
  state = R.drawOrder(state, inOrder);
  assert.equal(state.order.length, 3);
  assert.ok(!state.order.includes(host));
  const started = R.start(state, inOrder);
  assert.ok(!started.order.includes(host));
  assert.deepEqual(R.legal(started, host), { open: [], steal: [], swap: [], keep: false });
  assert.throws(() => R.setHostRole(started, true), /before the game starts/);
});

test('an organizer who was only hosting can decide to play', () => {
  let state = R.newGame({ name: 'Swap', hostName: 'Amy' });
  const host = state.host;
  state = R.addPlayer(state, 'Ben').state;
  state = R.setHostRole(state, false);
  state = R.setHostRole(state, true);
  assert.equal(state.hostPlays, true);
  assert.deepEqual(state.players.map((p) => p.name), ['Amy', 'Ben']);
  assert.equal(state.players[0].id, host);
  state = R.setGift(state, host, { title: 'A gift after all' });
  assert.equal(R.giftFrom(state, host).title, 'A gift after all');
  // A game made before this choice existed has neither field: its host is a player.
  const old = R.newGame({ name: 'Old', hostName: 'Ana' });
  delete old.hostName;
  delete old.hostPlays;
  assert.equal(R.publicView(old).hostPlays, true);
  assert.equal(R.publicView(old).hostName, 'Ana');
});

test('the server keeps a hosting-only organizer in charge', async () => {
  const service = createService({ rules: R, store: memoryStore() });
  const made = (await service.handle({ action: 'create', name: 'Swap', hostName: 'Amy' })).body;
  const tokens = [];
  for (const name of ['Ben', 'Cy', 'Di']) tokens.push((await service.handle({ action: 'join', code: made.code, name })).body.token);
  assert.equal((await service.handle({ action: 'role', code: made.code, token: tokens[0], playing: false })).status, 400);
  const hosting = (await service.handle({ action: 'role', code: made.code, token: made.token, playing: false })).body;
  assert.equal(hosting.host, true);
  assert.equal(hosting.mine, null);
  assert.equal(hosting.game.hostPlays, false);
  assert.equal(hosting.game.players.length, 3);
  for (const token of tokens) await service.handle({ action: 'gift', code: made.code, token, gift: { title: 'A gift' } });
  const started = (await service.handle({ action: 'start', code: made.code, token: made.token })).body;
  assert.equal(started.game.phase, 'playing');
  // The organizer plays a turn for whoever is up, then undoes it and ends the game.
  const up = started.game.current;
  const gift = started.game.gifts[0].id;
  const moved = await service.handle({ action: 'move', code: made.code, token: made.token, as: up, type: 'open', gift });
  assert.ok(moved.status === 200 || /brought/.test(moved.body.error));
  assert.equal((await service.handle({ action: 'end', code: made.code, token: made.token })).body.game.phase, 'done');
  const seen = (await service.handle({ action: 'view', code: made.code, token: made.token })).body;
  assert.equal(seen.host, true);
});

test('the organizer hands hosting to another player', async () => {
  let state = R.newGame({ name: 'Swap', hostName: 'Amy' });
  const amy = state.host;
  const ben = R.addPlayer(state, 'Ben');
  state = ben.state;
  assert.throws(() => R.handOver(state, amy), /already the organizer/);
  assert.throws(() => R.handOver(state, 'p99'), /isn't in this game/);
  state = R.handOver(state, ben.id);
  assert.equal(state.host, ben.id);
  assert.equal(state.hostPlays, true);
  assert.equal(R.publicView(state).hostName, 'Ben');
  // Amy was playing, so she stays a player; Ben can't be removed now, and Amy can.
  assert.deepEqual(state.players.map((p) => p.name), ['Amy', 'Ben']);
  assert.throws(() => R.removePlayer(state, ben.id), /organizer can't be removed/);
  assert.equal(R.removePlayer(state, amy).players.length, 1);

  const service = createService({ rules: R, store: memoryStore() });
  const made = (await service.handle({ action: 'create', name: 'Swap', hostName: 'Amy' })).body;
  const joined = [];
  for (const name of ['Ben', 'Cy', 'Di']) joined.push((await service.handle({ action: 'join', code: made.code, name })).body);
  assert.equal((await service.handle({ action: 'handover', code: made.code, token: joined[0].token, player: joined[1].me })).status, 400);
  const handed = (await service.handle({ action: 'handover', code: made.code, token: made.token, player: joined[0].me })).body;
  assert.equal(handed.host, false);
  assert.equal(handed.me, made.me);
  assert.equal(handed.game.host, joined[0].me);
  assert.equal((await service.handle({ action: 'view', code: made.code, token: joined[0].token })).body.host, true);
  // The old organizer has no organizer controls any more; the new one does, mid-game too.
  assert.equal((await service.handle({ action: 'shuffle', code: made.code, token: made.token })).status, 400);
  for (const j of joined) await service.handle({ action: 'gift', code: made.code, token: j.token, gift: { title: 'A gift' } });
  await service.handle({ action: 'gift', code: made.code, token: made.token, gift: { title: 'A gift' } });
  assert.equal((await service.handle({ action: 'start', code: made.code, token: joined[0].token })).body.game.phase, 'playing');
  const back = (await service.handle({ action: 'handover', code: made.code, token: joined[0].token, player: made.me })).body;
  assert.equal(back.game.host, made.me);
});

test('an organizer who was only hosting becomes a visitor after handing over', async () => {
  const service = createService({ rules: R, store: memoryStore() });
  const made = (await service.handle({ action: 'create', name: 'Swap', hostName: 'Amy' })).body;
  const ben = (await service.handle({ action: 'join', code: made.code, name: 'Ben' })).body;
  await service.handle({ action: 'role', code: made.code, token: made.token, playing: false });
  const handed = (await service.handle({ action: 'handover', code: made.code, token: made.token, player: ben.me })).body;
  assert.equal(handed.me, null);
  assert.equal(handed.host, false);
  assert.equal(handed.game.hostName, 'Ben');
  assert.equal(handed.game.hostPlays, true);
  const seen = (await service.handle({ action: 'view', code: made.code, token: made.token })).body;
  assert.equal(seen.me, null);
  assert.equal((await service.handle({ action: 'view', code: made.code, token: ben.token })).body.host, true);
});

test('the organizer gets a new personal link for a player who lost their seat', async () => {
  const service = createService({ rules: R, store: memoryStore() });
  const send = async (body) => (await service.handle(body)).body;
  const made = await send({ action: 'create', name: 'Swap', hostName: 'Amy' });
  const code = made.code;
  const ben = await send({ action: 'join', code, name: 'Ben' });
  const cy = await send({ action: 'join', code, name: 'Cy' });
  await send({ action: 'gift', code, token: ben.token, gift: { title: 'A mug' } });

  assert.match((await send({ action: 'seat', code, token: cy.token, player: ben.me })).error, /Only the organizer/);
  assert.match((await send({ action: 'seat', code, token: made.token, player: 'p99' })).error, /isn't in this game/);
  assert.match((await send({ action: 'seat', code, token: made.token, player: made.me })).error, /That is you/);

  const out = await send({ action: 'seat', code, token: made.token, player: ben.me });
  assert.equal(out.seat.player, ben.me);
  assert.notEqual(out.seat.token, ben.token);
  assert.equal(out.me, made.me);
  // The new link is Ben's seat, gift and all, and his first device still has it too.
  const fresh = await send({ action: 'view', code, token: out.seat.token });
  assert.equal(fresh.me, ben.me);
  assert.equal(fresh.mine.title, 'A mug');
  assert.equal((await send({ action: 'view', code, token: ben.token })).me, ben.me);
  assert.equal(fresh.game.players.length, 3);

  // Past a handful of devices, a new link retires the old ones.
  const links = [out.seat.token];
  for (let i = 0; i < 3; i += 1) links.push((await send({ action: 'seat', code, token: made.token, player: ben.me })).seat.token);
  assert.equal((await send({ action: 'view', code, token: ben.token })).me, null);
  assert.equal((await send({ action: 'view', code, token: links[0] })).me, null);
  assert.equal((await send({ action: 'view', code, token: links[3] })).me, ben.me);
  assert.equal((await send({ action: 'view', code, token: made.token })).host, true);
});

test('an organizer who lost their seat gets it back when no organizer device answers', async () => {
  let clock = 1000000;
  const service = createService({ rules: R, store: memoryStore(), now: () => clock });
  const send = async (body) => (await service.handle(body)).body;
  const made = await send({ action: 'create', name: 'Swap', hostName: 'Amy' });
  const code = made.code;
  const ben = await send({ action: 'join', code, name: 'Ben' });

  // A device that has the organizer's seat has nothing to ask for.
  assert.match((await send({ action: 'hostcall', code, token: made.token })).error, /already the organizer/);
  // Only an organizer device can answer.
  assert.match((await send({ action: 'here', code, token: ben.token })).error, /Only the organizer/);

  // Someone asks while the organizer's device is still there: it answers, and they are refused.
  const tried = await send({ action: 'hostcall', code });
  assert.equal(tried.game.hostCall, true);
  assert.equal(tried.me, null);
  assert.equal((await send({ action: 'view', code, token: made.token })).game.hostCall, true);
  assert.equal((await send({ action: 'here', code, token: made.token })).game.hostCall, false);
  clock += R.HOST_CHECK_MS + 1000;
  assert.match((await send({ action: 'hostseat', code, claim: tried.claim })).error, /still in the game on another device/);

  // No answer: too soon is refused, a wrong claim is refused, then the seat is theirs.
  const asked = await send({ action: 'hostcall', code });
  assert.equal(asked.wait, R.HOST_CHECK_MS);
  clock += R.HOST_CHECK_MS - 1000;
  assert.match((await send({ action: 'hostseat', code, claim: asked.claim })).error, /Still checking/);
  clock += 2000;
  assert.match((await send({ action: 'hostseat', code, claim: tried.claim })).error, /run out/);
  assert.match((await send({ action: 'hostseat', code })).error, /run out/);
  const back = await send({ action: 'hostseat', code, claim: asked.claim });
  assert.equal(back.host, true);
  assert.equal(back.me, made.me);
  assert.equal(back.game.hostCall, false);
  assert.notEqual(back.token, made.token);
  assert.equal((await send({ action: 'view', code, token: back.token })).host, true);
  // The first device keeps the seat too, and a claim works once.
  assert.equal((await send({ action: 'view', code, token: made.token })).host, true);
  assert.match((await send({ action: 'hostseat', code, claim: asked.claim })).error, /run out/);
  assert.equal((await send({ action: 'shuffle', code, token: ben.token })).error, 'Only the organizer can do that.');

  // A check left unfinished runs out.
  const late = await send({ action: 'hostcall', code });
  clock += 10 * 60 * 1000;
  assert.match((await send({ action: 'hostseat', code, claim: late.claim })).error, /run out/);

  // An organizer who is only hosting gets back in the same way, and a finished game takes no one.
  const solo = await send({ action: 'create', name: 'Swap', hostName: 'Jo' });
  await send({ action: 'role', code: solo.code, token: solo.token, playing: false });
  const call = await send({ action: 'hostcall', code: solo.code });
  clock += R.HOST_CHECK_MS + 1;
  const jo = await send({ action: 'hostseat', code: solo.code, claim: call.claim });
  assert.equal(jo.host, true);
  assert.equal(jo.game.players.length, 0);
  assert.throws(() => R.callHost({ ...R.newGame({ name: 'Swap', hostName: 'Amy' }), phase: 'done' }, 'x', 1), /over/);
});


test('the organizer switches the question in play for another one', async () => {
  const own = ['One?', 'Two?', 'Three?', 'Four?', 'Five?'];
  let { state, a, b, c, d } = table({ icebreakers: { own } });
  const giftOf = (id) => R.giftFrom(state, id).id;
  assert.equal(R.promptNow(state), 'One?');
  // The one passed on goes to the back; the players after get the ones after it.
  state = R.nextQuestion(state);
  assert.equal(R.promptNow(state), 'Two?');
  state = R.move(state, a, { type: 'open', gift: giftOf(b) });
  assert.equal(R.promptNow(state), 'Three?');
  // No question shows to someone picking again after a steal, so there is nothing to switch.
  state = R.move(state, b, { type: 'steal', gift: giftOf(b) });
  assert.throws(() => R.nextQuestion(state), /no question to change/);
  state = R.move(state, a, { type: 'open', gift: giftOf(c) });
  assert.equal(R.promptNow(state), 'Four?');
  state = R.move(state, c, { type: 'open', gift: giftOf(d) });
  assert.equal(R.promptNow(state), 'Five?');

  // On the last question in the deck it goes round to the earlier ones, one after another.

  let last = table({ icebreakers: { own: ['One?', 'Two?', 'Three?'] } }).state;
  last.round = 2; last.current = last.order[2];
  const seen = [R.promptNow(last)];
  for (let i = 0; i < 3; i += 1) { last = R.nextQuestion(last); seen.push(R.promptNow(last)); }
  assert.deepEqual(seen, ['Three?', 'One?', 'Two?', 'Three?']);

  assert.throws(() => R.nextQuestion(table({ icebreakers: { own: ['Only one?'] } }).state), /no other questions/);
  assert.throws(() => R.nextQuestion(table().state), /no question to change/);

  const service = createService({ rules: R, store: memoryStore() });
  const send = async (body) => (await service.handle(body)).body;
  const made = await send({ action: 'create', name: 'Swap', hostName: 'Amy', rules: { icebreakers: { own } } });
  const code = made.code;
  const ben = await send({ action: 'join', code, name: 'Ben' });
  const cy = await send({ action: 'join', code, name: 'Cy' });
  for (const j of [made, ben, cy]) await send({ action: 'gift', code, token: j.token, gift: { title: 'A gift' } });
  assert.match((await send({ action: 'question', code, token: made.token })).error, /no question to change/);
  const started = await send({ action: 'start', code, token: made.token });
  assert.match((await send({ action: 'question', code, token: ben.token })).error, /Only the organizer/);
  const next = await send({ action: 'question', code, token: made.token });
  assert.ok(own.includes(next.game.prompt));
  assert.notEqual(next.game.prompt, started.game.prompt);
  assert.equal(next.game.current, started.game.current);
});

test('a visitor who has made too many games is refused, and a bad form is not counted', async () => {
  let asked = 0;
  const store = { ...memoryStore(), mayCreate: async () => { asked += 1; return asked <= 2; } };
  const service = createService({ rules: R, store });
  const create = (name) => service.handle({ action: 'create', name, hostName: 'Amy' });
  assert.equal((await create('')).status, 400);
  assert.equal(asked, 0);
  assert.equal((await create('One')).status, 200);
  const two = await create('Two');
  assert.equal(two.status, 200);
  const three = await create('Three');
  assert.equal(three.status, 400);
  assert.match(three.body.error, /Too many new games/);
  assert.equal(store.games.size, 2);
  // Only new games are limited: joining one that exists never asks.
  assert.equal((await service.handle({ action: 'join', code: two.body.code, name: 'Ben' })).status, 200);
  assert.equal(asked, 3);
});
