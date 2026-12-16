// The `virtual` server function (Supabase Edge Function), deployed with verify_jwt off: there are
// no accounts, and each device proves its seat with its own secret, which service.js checks.
//
// It is the same server logic the local test server runs (service.js over rules.js); the only
// thing of its own is where games are kept: the virtual_games table from schema.sql.
// Deploy it with copies of ../service.js, ../../../virtual/rules.js and ../../../virtual/prompts.js
// beside it.

import { createClient } from 'npm:@supabase/supabase-js@2';
import * as rules from './rules.js';
import { createService } from './service.js';

const TABLE = 'virtual_games';
const MAX_BODY = 16 * 1024;
const ORIGINS = ['https://yoinkparty.com', 'https://www.yoinkparty.com'];

// The project's secret key, which only this function has. Newer projects list their keys by name
// in SUPABASE_SECRET_KEYS; older ones have the single service key.
function secretKey(): string {
  try {
    const named = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    if (typeof named?.default === 'string' && named.default) return named.default;
  } catch { /* fall through to the older key */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
}

const db = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Who is asking, for the limit on new games only: a scramble of their network address, made with
// the secret key so it can't be turned back into the address. A home's IPv6 addresses share their
// first four groups, so those stand for all of them. Empty when there is no address to go on, and
// then only the limit for everyone together applies.
async function visitor(req: Request): Promise<string> {
  const address = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? '').trim();
  if (!address) return '';
  const network = address.includes(':') && !address.includes('.') ? address.split('::')[0].split(':').slice(0, 4).join(':') : address;
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', text.encode(secretKey()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signed = await crypto.subtle.sign('HMAC', key, text.encode(`new games ${network}`));
  return [...new Uint8Array(signed)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

// One per request. It remembers the row it just loaded, so saving can work out the new list of
// seats without asking the database again.
function makeStore(req: Request) {
  let loaded: { code: string; version: number; seats: { player: string; hash: string }[] } | null = null;
  return {
    // The limits themselves are in virtual_may_create() in schema.sql. If the check itself breaks,
    // the game is let through: a broken counter shouldn't stop a party.
    async mayCreate() {
      const { data, error } = await db.rpc('virtual_may_create', { p_who: await visitor(req) });
      if (error) console.error('virtual_may_create', error);
      return error ? true : data !== false;
    },

    async insert({ code, state, pub, seat }) {
      const { error } = await db.from(TABLE).insert({ code, state, pub, seats: [seat] });
      if (!error) return true;
      if (error.code === '23505') return false; // that code is taken
      throw error;
    },

    async load(code) {
      const { data, error } = await db.from(TABLE).select('version,state,history,seats').eq('code', code).maybeSingle();
      if (error) throw error;
      loaded = data ? { code, version: data.version, seats: data.seats } : null;
      return data;
    },

    // Saves only if nobody else has saved since `version` was loaded.
    async save(code, version, { state, pub, history, addSeat, dropSeat }) {
      if (!loaded || loaded.code !== code || loaded.version !== version) return false;
      let seats = loaded.seats;
      if (dropSeat) seats = seats.filter((s) => s.player !== dropSeat);
      if (addSeat) seats = [...seats, addSeat];
      const { data, error } = await db.from(TABLE)
        .update({ version: version + 1, state, pub, history, seats, updated_at: new Date().toISOString() })
        .eq('code', code)
        .eq('version', version)
        .select('code');
      if (error) throw error;
      return data.length === 1;
    },
  };
}

function cors(req: Request) {
  const origin = req.headers.get('origin') ?? '';
  const allowed = ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'access-control-allow-origin': allowed ? origin : ORIGINS[0],
    'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
    vary: 'origin',
  };
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'content-type': 'application/json', 'cache-control': 'no-store' };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply(405, { error: 'Send a POST.' });

  const raw = await req.text();
  if (raw.length > MAX_BODY) return reply(413, { error: "That's too much text." });

  let body;
  try { body = JSON.parse(raw || '{}'); } catch { return reply(400, { error: "That request didn't make sense." }); }

  try {
    const out = await createService({ rules, store: makeStore(req) }).handle(body);
    return reply(out.status, out.body);
  } catch (error) {
    console.error(error);
    return reply(500, { error: 'Something went wrong on our side. Try that again.' });
  }
});
