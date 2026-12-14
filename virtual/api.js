// Talks to the game's server. On this computer (the local test server) everything goes to /api.
// On the live site, changes go to the server function and the every-few-seconds "anything new?"
// check goes straight to the database, which answers it more cheaply.

const SUPABASE_URL = '';
const SUPABASE_KEY = '';

const local = ['localhost', '127.0.0.1'].includes(location.hostname);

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

const keys = () => ({ apikey: SUPABASE_KEY, authorization: `Bearer ${SUPABASE_KEY}` });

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
