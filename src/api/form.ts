/* "Top Form": the best average DiDa rating over each player's last N league matches, top 7 leagues.
 * Pass 1 rates every player from the match summaries (box score, one request per match).
 * Pass 2 re-rates the 60 best with the full DiDa rating (ESPN per-player detail), then ranks the top 20. */
import { getLeagueMatchDays, getMatchLineupsQuick, getPlayerMatchLine, leagueFromIndex, getLeagues } from './espn';
import type { Match, Team } from './types';

export interface FormGame { id: string; date: string; league: string; opponent: Team; rating: number; goals: number; assists: number; result?: 'W' | 'D' | 'L' }
export interface FormResult { rows: FormRow[]; missing: number; total: number }
export interface FormRow { id: string; name: string; position?: string; team: Team; league: string; leagueName: string; avg: number; games: FormGame[]; goals: number; assists: number }

export const FORM_LEAGUES = ['esp.1', 'eng.1', 'ita.1', 'ger.1', 'fra.1', 'por.1', 'ned.1'];
export const FORM_TOP = 20;

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

const avg = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;

const memo = new Map<string, { at: number; res: FormResult }>();
const TTL = 30 * 60_000;

const formKey = (n: number, leagues: string[]) => `dida.form2.${n}.${FORM_TOP}.${leagues.join(',')}`;

export function peekInForm(n: number, leagues = FORM_LEAGUES): FormResult | undefined {
  const key = formKey(n, leagues);
  const m = memo.get(key);
  if (m && Date.now() - m.at < TTL) return m.res;
  try {
    const c = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (c?.res && Date.now() - c.at < TTL) { memo.set(key, c); return c.res; }
  } catch { /* ignore */ }
  return undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** ESPN throttles bursts of summary requests (429, which the browser reports as a CORS error). Retry with backoff. */
async function retry<T>(fn: () => Promise<T>, tries = 3): Promise<T | undefined> {
  for (let k = 0; k < tries; k++) {
    try { return await fn(); } catch { if (k < tries - 1) await sleep(800 * 2 ** k + Math.random() * 400); }
  }
  return undefined;
}

export async function getInForm(n = 3, leagues = FORM_LEAGUES, onProgress?: (done: number, total: number) => void): Promise<FormResult> {
  const key = formKey(n, leagues);
  const cached = peekInForm(n, leagues);
  if (cached) return cached;
  await getLeagues('soccer').catch(() => undefined);

  // Each team's last n finished league matches.
  const matches: Match[] = [];
  const windows = new Map<string, string[]>(); // team id -> ids of its last n league matches
  for (const slug of leagues) {
    const ms = (await getLeagueMatchDays('soccer', slug, 'prev', n * 4 + 2, 600_000).catch(() => [] as Match[])).filter((m) => m.state === 'post');
    const byTeam = new Map<string, Match[]>();
    for (const m of ms.sort((a, b) => b.date.localeCompare(a.date))) {
      for (const t of [m.home.team.id, m.away.team.id]) {
        const l = byTeam.get(t) ?? [];
        if (l.length < n) l.push(m);
        byTeam.set(t, l);
      }
    }
    const ids = new Set<string>();
    for (const [t, l] of byTeam) windows.set(t, l.map((m) => m.id));
    for (const l of byTeam.values()) for (const m of l) if (!ids.has(m.id)) { ids.add(m.id); matches.push({ ...m, leagueSlug: slug }); }
  }

  // Pass 1: quick ratings for everyone.
  let done = 0;
  const total = matches.length;
  onProgress?.(0, total);
  const quick = await pool(matches, 5, async (m) => {
    const r = await retry(() => getMatchLineupsQuick('soccer', m.leagueSlug, m.id));
    onProgress?.(++done, total);
    return r;
  });

  interface Acc { id: string; name: string; position?: string; team: Team; league: string; games: (FormGame & { teamId: string })[] }
  const players = new Map<string, Acc>();
  quick.forEach((q, i) => {
    if (!q) return;
    const m = matches[i];
    for (const l of q.lineups) {
      const opp = l.side === 'home' ? q.match.away.team : q.match.home.team;
      const mine = Number(l.side === 'home' ? q.match.home.score : q.match.away.score);
      const theirs = Number(l.side === 'home' ? q.match.away.score : q.match.home.score);
      for (const p of l.players) {
        if (p.rating == null) continue;
        const a = players.get(p.id) ?? { id: p.id, name: p.name, position: p.position, team: l.team, league: m.leagueSlug, games: [] };
        if (p.starter) a.position = p.position;
        a.games.push({
          id: m.id, date: q.match.date, league: m.leagueSlug, opponent: opp, rating: p.rating, teamId: l.team.id,
          goals: p.goals, assists: p.stats.goalAssists ?? 0, result: mine > theirs ? 'W' : mine < theirs ? 'L' : 'D',
        });
        players.set(p.id, a);
      }
    }
  });

  // A player must have played every one of their team's last n matches. If ESPN still failed to load
  // some of them, judge on the ones that did load (at least n - 1), rather than dropping the whole team.
  const loaded = new Set(matches.filter((_, i) => quick[i]).map((m) => m.id));
  const missing = matches.length - loaded.size;
  const need = (teamId: string) => (windows.get(teamId) ?? []).filter((id) => loaded.has(id));
  const cands = [...players.values()]
    .map((a) => {
      const games = a.games.sort((x, y) => y.date.localeCompare(x.date));
      const teamId = games.find((g) => windows.has(g.teamId))?.teamId;
      const win = teamId ? windows.get(teamId)! : undefined;
      if (!win) return { ...a, ok: games.length >= n, games: games.slice(0, n) };
      const mine = games.filter((g) => win.includes(g.id));
      const due = need(teamId!).length;
      return { ...a, ok: win.length === n && due >= Math.max(1, n - 1) && mine.length === due, games: mine };
    })
    .filter((a) => a.ok)
    .sort((x, y) => avg(y.games.map((g) => g.rating)) - avg(x.games.map((g) => g.rating)))
    .slice(0, FORM_TOP * 3);

  // Pass 2: full DiDa ratings for the candidates.
  const refined = await pool(cands, 6, async (c) => {
    const games = await Promise.all(c.games.map(async (g) => {
      const line = await retry(() => getPlayerMatchLine('soccer', g.league, g.id, c.id), 2);
      return line?.player.rating != null ? { ...g, rating: line.player.rating } : g;
    }));
    return { ...c, games };
  });

  const rows: FormRow[] = refined
    .map((c) => ({
      id: c.id, name: c.name, position: c.position, team: c.team, league: c.league,
      leagueName: leagueFromIndex(c.league)?.short ?? c.league,
      avg: Math.round(avg(c.games.map((g) => g.rating)) * 100) / 100,
      games: c.games.map(({ teamId: _t, ...g }) => g),
      goals: c.games.reduce((t, g) => t + g.goals, 0),
      assists: c.games.reduce((t, g) => t + g.assists, 0),
    }))
    .sort((a, b) => b.avg - a.avg)
    .slice(0, FORM_TOP);
  const res: FormResult = { rows, missing, total: matches.length };
  // Don't keep an incomplete list for 30 minutes: cache it only briefly so the next visit tries again.
  const entry = { at: missing ? Date.now() - TTL + 2 * 60_000 : Date.now(), res };
  memo.set(key, entry);
  try { localStorage.setItem(key, JSON.stringify(entry)); } catch { /* ignore */ }
  return res;
}
