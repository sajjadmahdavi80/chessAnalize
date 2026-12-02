const api = 'https://api.chess.com';
const monthFormat = /^\d{4}-(0[1-9]|1[0-2])$/;
export const recentArchiveCount = 12;

function importError(code) {
  return Object.assign(new Error(code), { code });
}

function gameKey(value) {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`); }
  catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || !['chess.com', 'www.chess.com', 'm.chess.com'].includes(url.host) || url.username || url.password) return null;
  const path = url.pathname.replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/)/i, '').replace(/^\/analysis(?=\/)/, '');
  const match = path.match(/^\/(?:game\/(live|daily)|(live|daily)\/game)\/(\d{1,20})\/?$/i);
  return match ? { type: (match[1] || match[2]).toLowerCase(), id: match[3] } : null;
}

export function parseChesscomGameUrl(input) {
  const game = gameKey(input);
  if (!game) throw importError('invalid-link');
  return game;
}

async function readArchive(url, fetchArchive, signal) {
  let response;
  try {
    const timeout = AbortSignal.timeout(12000);
    response = await fetchArchive(url, {
      credentials: 'omit', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw importError('unavailable');
  }
  if (response.status === 404 || response.status === 410) return null;
  if (response.status === 429) throw importError('rate-limit');
  if (!response.ok) throw importError('unavailable');
  try { return await response.json(); }
  catch (error) {
    if (signal?.aborted) throw error;
    throw importError('unavailable');
  }
}

function officialAccuracy(accuracies) {
  const score = value => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
  const w = score(accuracies?.white);
  const b = score(accuracies?.black);
  return w == null && b == null ? null : { w, b };
}

export async function findChesscomGame(game, username, { month, signal, onProgress, fetchArchive = fetch } = {}) {
  const player = username.trim().toLowerCase();
  if (!/^[a-z0-9_-]{1,25}$/.test(player)) throw importError('invalid-user');
  if (month && !monthFormat.test(month)) throw importError('invalid-month');
  const root = `${api}/pub/player/${player}/games`;
  let archives;
  if (month) {
    archives = [`${root}/${month.replace('-', '/')}`];
  } else {
    const listing = await readArchive(`${root}/archives`, fetchArchive, signal);
    if (!listing) throw importError('unknown-user');
    if (!Array.isArray(listing.archives)) throw importError('unavailable');
    const prefix = `${root}/`;
    archives = [...new Set(listing.archives.filter(url => typeof url === 'string' && url.startsWith(prefix) && monthFormat.test(url.slice(prefix.length).replace('/', '-'))))]
      .sort().reverse().slice(0, recentArchiveCount);
  }

  for (const [index, url] of archives.entries()) {
    signal?.throwIfAborted();
    onProgress?.(index + 1, archives.length);
    const data = await readArchive(url, fetchArchive, signal);
    if (!data) continue;
    if (!Array.isArray(data.games)) throw importError('unavailable');
    for (const record of data.games) {
      const key = gameKey(record?.url);
      if (!key || key.id !== game.id || key.type !== game.type) continue;
      if (record.rules && record.rules !== 'chess') throw importError('unsupported');
      if (typeof record.pgn !== 'string' || !record.pgn.trim()) throw importError('missing-pgn');
      return { pgn: record.pgn, accuracy: officialAccuracy(record.accuracies) };
    }
  }
  throw importError('not-found');
}
