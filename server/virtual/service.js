// Everything the virtual game's server does, apart from where the data is kept. The Supabase
// function and the local test server both run this file; each hands in its own `store`.
//
// store.insert({ code, state, pub, seat })                      -> false when the code is taken
// store.load(code)                                              -> { version, state, history, seats } or null
// store.save(code, version, { state, pub, history, addSeat, dropSeat }) -> false when someone else saved first
// store.mayCreate()  (optional)                                 -> false when this visitor has made too many games

const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const UNDO_DEPTH = 20;
// How many devices can hold one player's seat before a new link retires the old ones.
const MAX_SEATS = 4;

export function createService({ rules: R, store, now = Date.now }) {
  const fail = (message) => { throw new R.RuleError(message); };

  function randomCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return [...bytes].map((b) => CODE_LETTERS[b % CODE_LETTERS.length]).join('');
  }

  function randomToken() {
    return [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function hash(token) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(token ?? '')));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  const cleanCode = (code) => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);

  function view(version, state, me) {
    return {
      v: version,
      game: R.publicView(state),
      me,
      host: Boolean(me) && me === state.host,
      mine: me ? R.giftFrom(state, me) : null,
    };
  }

  async function seatFor(row, token) {
    if (!token) return null;
    const tokenHash = await hash(token);
    return row.seats.find((s) => s.hash === tokenHash)?.player ?? null;
  }

  // Load, change, save. If two people act in the same instant the second save is refused, and
  // the change is tried again on top of the first.
  async function change(code, token, apply) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const row = await store.load(cleanCode(code)) ?? fail("That game doesn't exist. Check the link or code.");
      const me = await seatFor(row, token);
      const out = await apply(row.state, me, row);
      const saved = await store.save(cleanCode(code), row.version, {
        state: out.state,
        pub: R.publicView(out.state),
        history: (out.history ?? row.history).slice(-UNDO_DEPTH),
        addSeat: out.addSeat ?? null,
        dropSeat: out.dropSeat ?? null,
      });
      if (saved) return { ...view(row.version + 1, out.state, out.me ?? me), ...(out.extra ?? {}) };
    }
    return fail('Too much happening at once. Try that again.');
  }

  const needSeat = (me) => me ?? fail("This device isn't in the game. Join with your name first.");
  const needHost = (state, me) => (needSeat(me) === state.host ? me : fail('Only the organizer can do that.'));
  // The organizer can act for another player, for someone who stepped away from the call.
  const actor = (state, me, as) => (as && as !== me ? (needHost(state, me), as) : needSeat(me));

  const actions = {
    async create(body) {
      const state = R.newGame({ name: body.name, hostName: body.hostName, rules: body.rules });
      // Asked only once the form is right, so a typo doesn't use up one of a visitor's games.
      if (store.mayCreate && !(await store.mayCreate())) fail('Too many new games from your network. Try again in an hour.');
      const token = randomToken();
      const seat = { player: state.host, hash: await hash(token) };
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const code = randomCode();
        if (await store.insert({ code, state, pub: R.publicView(state), seat })) {
          return { ...view(1, state, state.host), code, token };
        }
      }
      return fail("Couldn't set up the game. Try again.");
    },

    async view(body) {
      const row = await store.load(cleanCode(body.code)) ?? fail("That game doesn't exist. Check the link or code.");
      if (Number(body.known) === row.version) return { v: row.version };
      return view(row.version, row.state, await seatFor(row, body.token));
    },

    async join(body) {
      const token = randomToken();
      const tokenHash = await hash(token);
      return change(body.code, null, (state) => {
        const { state: next, id } = R.addPlayer(state, body.name);
        return { state: next, me: id, addSeat: { player: id, hash: tokenHash }, extra: { token } };
      });
    },

    rename: (body) => change(body.code, body.token, (state, me) => ({ state: R.renamePlayer(state, needSeat(me), body.name) })),

    gift: (body) => change(body.code, body.token, (state, me) => ({ state: R.setGift(state, actor(state, me, body.as), body.gift) })),

    rules: (body) => change(body.code, body.token, (state, me) => {
      needHost(state, me);
      return { state: R.setRules(state, body.rules) };
    }),

    // The organizer says whether they are playing or only hosting.
    role: (body) => change(body.code, body.token, (state, me) => {
      needHost(state, me);
      return { state: R.setHostRole(state, Boolean(body.playing)) };
    }),

    // The organizer hands the game to another player. One who was only hosting has no place in
    // the game afterwards, so their seat goes too and they are a visitor again.
    handover: (body) => change(body.code, body.token, (state, me) => {
      needHost(state, me);
      const next = R.handOver(state, body.player);
      return R.player(state, me) ? { state: next } : { state: next, dropSeat: me, extra: { me: null, host: false, mine: null } };
    }),

    // The organizer gets a new personal link for a player whose browser has forgotten them, to
    // send to that player. Devices already in that seat keep it, up to MAX_SEATS; past that the
    // new link replaces them.
    async seat(body) {
      const token = randomToken();
      const tokenHash = await hash(token);
      return change(body.code, body.token, (state, me, row) => {
        needHost(state, me);
        const who = R.player(state, body.player) ?? fail("That player isn't in this game.");
        if (who.id === me) fail('That is you. Copy your own personal link instead.');
        const held = row.seats.filter((s) => s.player === who.id).length;
        return {
          state,
          dropSeat: held >= MAX_SEATS ? who.id : null,
          addSeat: { player: who.id, hash: tokenHash },
          extra: { seat: { player: who.id, token } },
        };
      });
    },

    // The organizer's own way back in, from a device with no seat: ask, wait while any device
    // that still has the organizer's seat answers `here`, then take the seat if none did. The
    // asker holds a one-time claim so that only they can finish what they started.
    async hostcall(body) {
      const claim = randomToken();
      const claimHash = await hash(claim);
      return change(body.code, body.token, (state, me) => {
        if (me && me === state.host) fail('This device is already the organizer.');
        return { state: R.callHost(state, claimHash, now()), extra: { claim, wait: R.HOST_CHECK_MS } };
      });
    },

    here: (body) => change(body.code, body.token, (state, me) => {
      needHost(state, me);
      return { state: R.answerHostCall(state) };
    }),

    async hostseat(body) {
      const claimHash = await hash(body.claim);
      const token = randomToken();
      const tokenHash = await hash(token);
      return change(body.code, null, (state, me, row) => {
        const next = R.claimHost(state, claimHash, now());
        const held = row.seats.filter((s) => s.player === state.host).length;
        return {
          state: next,
          me: state.host,
          dropSeat: held >= MAX_SEATS ? state.host : null,
          addSeat: { player: state.host, hash: tokenHash },
          extra: { token },
        };
      });
    },

    kick: (body) => change(body.code, body.token, (state, me) => {
      needHost(state, me);
      return { state: R.removePlayer(state, body.player), dropSeat: body.player };
    }),

    shuffle: (body) => change(body.code, body.token, (state, me) => {
      needHost(state, me);
      return { state: R.drawOrder(state) };
    }),

    start: (body) => change(body.code, body.token, (state, me) => {
      needHost(state, me);
      return { state: R.start(state), history: [] };
    }),

    // The organizer swaps the icebreaker question in play for another one.
    question: (body) => change(body.code, body.token, (state, me) => {
      needHost(state, me);
      return { state: R.nextQuestion(state) };
    }),

    move: (body) => change(body.code, body.token, (state, me, row) => ({
      state: R.move(state, actor(state, me, body.as), { type: body.type, gift: body.gift }),
      history: [...row.history, R.snapshot(state)],
    })),

    end: (body) => change(body.code, body.token, (state, me, row) => {
      needHost(state, me);
      return { state: R.end(state), history: [...row.history, R.snapshot(state)] };
    }),

    undo: (body) => change(body.code, body.token, (state, me, row) => {
      needHost(state, me);
      if (!row.history.length) fail("There's nothing to undo.");
      return { state: R.restore(state, row.history[row.history.length - 1]), history: row.history.slice(0, -1) };
    }),
  };

  return {
    // Returns { status, body }. A broken rule is a 400 with a sentence a player can read.
    async handle(body) {
      const action = actions[body?.action];
      if (!action) return { status: 400, body: { error: "That isn't something this server does." } };
      try {
        return { status: 200, body: await action(body) };
      } catch (error) {
        if (error?.name === 'RuleError') return { status: 400, body: { error: error.message } };
        throw error;
      }
    },
  };
}

// A store that lives in memory, for the local test server and the tests.
export function memoryStore() {
  const games = new Map();
  return {
    games,
    async insert({ code, state, pub, seat }) {
      if (games.has(code)) return false;
      games.set(code, { version: 1, state, pub, history: [], seats: [seat] });
      return true;
    },
    async load(code) {
      const row = games.get(code);
      return row ? JSON.parse(JSON.stringify(row)) : null;
    },
    async save(code, version, { state, pub, history, addSeat, dropSeat }) {
      const row = games.get(code);
      if (!row || row.version !== version) return false;
      let seats = row.seats;
      if (dropSeat) seats = seats.filter((s) => s.player !== dropSeat);
      if (addSeat) seats = [...seats, addSeat];
      games.set(code, { version: version + 1, state, pub, history, seats });
      return true;
    },
  };
}
