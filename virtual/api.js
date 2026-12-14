// Talks to the game's server. On the live site, changes go to the server function and the
// every-few-seconds "anything new?" check goes straight to the database, which answers it more
// cheaply. On this computer's test server everything goes to /api instead (add &live=1 to a
// local address to use the real server from a local page).

const SUPABASE_URL = 'https://ysezwxeqrfqstteyjxit.supabase.co';
// A publishable key: it is meant to be in a web page. On its own it can only call the two
// things below.
const SUPABASE_KEY = 'sb_publishable_l9_OAqVn35tIFy-56ugPkQ_yDPQ9zlB';

const onThisComputer = ['localhost', '127.0.0.1'].includes(location.hostname);
const local = onThisComputer && !new URLSearchParams(location.search).has('live');

export const ready = local || Boolean(SUPABASE_URL && SUPABASE_KEY);

async function post(url, body, headers = {}) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Couldn't reach the game. Check your connection and try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.error) throw new Error(data?.error ?? "Something went wrong. Try that again.");
  return data;
}

// The key goes in `apikey` only: it isn't a sign-in token, so it must not go in Authorization.
const keys = () => ({ apikey: SUPABASE_KEY });

// Any change: create, join, gift, rules, kick, start, move, undo, end.
export function send(action, body = {}) {
  if (local) return post('/api', { action, ...body });
  return post(`${SUPABASE_URL}/functions/v1/virtual`, { action, ...body }, keys());
}

// The current game, or just `{ v }` when nothing has changed since version `known`.
export function view(code, token, known) {
  if (local) return post('/api', { action: 'view', code, token, known });
  return post(`${SUPABASE_URL}/rest/v1/rpc/virtual_view`, { p_code: code, p_token: token ?? '', p_known: known ?? 0 }, keys());
}
