/* Club squads ("Kader") from ESPN's team roster feed, which is CORS-open and carries
 * each player's league stats for the season. ESPN's /teams/{id} itself has no CORS header. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { getJSON } from './http';
import { getLeagueTeams, mapTeam } from './espn';
import { sportByKey } from '../sports';
import type { Team } from './types';

export type PosKey = 'G' | 'D' | 'M' | 'F';

export interface SquadPlayer {
  id: string;
  name: string;
  jersey?: string;
  age?: number;
  birthYear?: number;
  nationality?: string;
  flag?: string;
  pos: PosKey;
  injured?: string;
  apps: number;
  subIns: number;
  goals: number;
  assists: number;
  yellow: number;
  red: number;
  saves: number;
  conceded: number;
}

export interface Squad {
  team: Team;
  standingSummary?: string;
  season?: string;
  groups: { key: PosKey; label: string; players: SquadPlayer[] }[];
}

const GROUPS: { key: PosKey; label: string }[] = [
  { key: 'G', label: 'Goalkeepers' },
  { key: 'D', label: 'Defenders' },
  { key: 'M', label: 'Midfielders' },
  { key: 'F', label: 'Forwards' },
];

function posKey(p: any): PosKey {
  const a = String(p?.abbreviation ?? '').toUpperCase();
  const n = String(p?.name ?? '').toLowerCase();
  if (a.startsWith('G') || n.includes('goal')) return 'G';
  if (a.startsWith('D') || n.includes('defen') || n.includes('back')) return 'D';
  if (a.startsWith('F') || n.includes('forward') || n.includes('striker') || n.includes('wing')) return 'F';
  return 'M';
}

function statMap(a: any): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of a?.statistics?.splits?.categories ?? []) for (const s of c.stats ?? []) if (typeof s.value === 'number') out[s.name] = s.value;
  return out;
}

export function mapSquad(raw: any): Squad {
  const players: SquadPlayer[] = (raw?.athletes ?? []).map((a: any) => {
    const s = statMap(a);
    const birthYear = a.dateOfBirth ? Number(String(a.dateOfBirth).slice(0, 4)) || undefined : undefined;
    const inj = a.injuries?.[0];
    return {
      id: String(a.id),
      name: a.displayName || a.fullName || a.shortName || '',
      jersey: a.jersey || undefined,
      age: a.age,
      birthYear,
      nationality: a.citizenship || a.citizenshipCountry?.abbreviation,
      flag: a.flag?.href,
      pos: posKey(a.position),
      injured: inj ? inj.status || inj.type?.description || 'Injured' : undefined,
      apps: s.appearances ?? 0,
      subIns: s.subIns ?? 0,
      goals: s.totalGoals ?? 0,
      assists: s.goalAssists ?? 0,
      yellow: s.yellowCards ?? 0,
      red: s.redCards ?? 0,
      saves: s.saves ?? 0,
      conceded: s.goalsConceded ?? 0,
    };
  });
  const byJersey = (x: SquadPlayer, y: SquadPlayer) => (Number(x.jersey) || 999) - (Number(y.jersey) || 999) || x.name.localeCompare(y.name);
  return {
    team: mapTeam(raw?.team ?? {}),
    standingSummary: raw?.team?.standingSummary,
    season: raw?.season?.displayName,
    groups: GROUPS.map((g) => ({ ...g, players: players.filter((p) => p.pos === g.key).sort(byJersey) })).filter((g) => g.players.length),
  };
}

export async function getSquad(sport: string, league: string, teamId: string): Promise<Squad> {
  const raw = await getJSON<any>(`https://site.api.espn.com/apis/site/v2/sports/${sportByKey(sport).espn}/${league}/teams/${teamId}/roster`, 600_000);
  const sq = mapSquad(raw);
  if (!sq.groups.length) throw new Error('ESPN has no squad listed for this club right now.');
  return sq;
}

// ---------- find an ESPN club by name (for lists from other sources, like Opta) ----------

/** Opta league names → ESPN league slugs, to prefer the right club when names clash. */
const OPTA_LEAGUES: Record<string, string> = {
  'Spanish La Liga': 'esp.1',
  'English Premier League': 'eng.1',
  'English Championship': 'eng.2',
  'German Bundesliga': 'ger.1',
  'Italian Serie A': 'ita.1',
  'French Ligue 1': 'fra.1',
  'Portuguese Primeira Liga': 'por.1',
  'Dutch Eredivisie': 'ned.1',
  'Belgian Jupiler Pro League': 'bel.1',
  'Brazilian Serie A': 'bra.1',
  'Liga Profesional Argentina': 'arg.1',
  'Turkish Super Lig': 'tur.1',
  'Norwegian Eliteserien': 'nor.1',
  'Czech First League': 'cze.1',
  'Scottish Premiership': 'sco.1',
};

export interface FoundClub { id: string; name: string; league: string; logo?: string }

const ALIAS: Record<string, string> = { munchen: 'munich', praha: 'prague', koln: 'cologne', internazionale: 'inter' };
const STOP = new Set(['fc', 'cf', 'afc', 'sc', 'ac', 'as', 'ssc', 'cd', 'ud', 'rc', 'club', 'de', 'the', 'sk', 'fk', 'sv', 'vfb', 'vfl', 'tsg', 'ss', 'sl']);
const normName = (s = '') =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ø/g, 'o').replace(/[^a-z0-9]+/g, ' ')
    .split(' ').filter((w) => w && !STOP.has(w)).map((w) => ALIAS[w] ?? w).join(' ');

/** How well two club names match: 100 same, 80 one inside the other, 50–80 most words shared, 0 otherwise. */
export function nameScore(x?: string, y?: string) {
  const a = normName(x), b = normName(y);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `)) return 80;
  const A = new Set(a.split(' ')), B = new Set(b.split(' '));
  const j = [...A].filter((w) => B.has(w)).length / new Set([...A, ...B]).size;
  return j >= 0.5 ? Math.round(60 * j) + 20 : 0;
}

/** Look a club up on ESPN by name. `leagueName` is a hint (Opta's league name or an ESPN slug).
 * First the league's table (reliable ids), then ESPN's search as a fallback. */
export async function findEspnClub(name: string, leagueName?: string, alt?: string): Promise<FoundClub> {
  const names = [name, alt].filter(Boolean) as string[];
  const best = <T,>(list: T[], label: (t: T) => (string | undefined)[]) => {
    let hit: T | undefined, top = 0;
    for (const t of list) for (const l of label(t)) for (const n of names) { const s = nameScore(n, l); if (s > top) { top = s; hit = t; } }
    return top >= 60 ? hit : undefined;
  };
  const slug = leagueName ? OPTA_LEAGUES[leagueName] ?? (/^[a-z]+\.[a-z0-9_]+$/.test(leagueName) ? leagueName : undefined) : undefined;
  if (slug) {
    const teams = await getLeagueTeams('soccer', slug).catch(() => []);
    const t = best(teams, (x) => [x.name, x.short]);
    if (t) return { id: t.id, name: t.name, league: slug, logo: t.logo };
  }
  for (const q of [...new Set(names.flatMap((n) => [n, normName(n)]))]) {
    const raw = await getJSON<any>(`https://site.web.api.espn.com/apis/search/v2?query=${encodeURIComponent(q)}&limit=10&type=team`, 6 * 3600_000).catch(() => undefined);
    const teams: any[] = (raw?.results ?? []).filter((r: any) => r.type === 'team').flatMap((r: any) => r.contents ?? [])
      .filter((t: any) => t.sport === 'soccer' && /~t:\d+/.test(t.uid ?? '') && t.defaultLeagueSlug)
      .filter((t: any) => !/women|femen|fémin|frauen|\bU\d\d\b|youth|\bII\b/i.test(`${t.subtitle ?? ''} ${t.displayName ?? ''} ${t.defaultLeagueSlug}`));
    const pref = teams.filter((t) => t.defaultLeagueSlug === slug);
    const hit = best(pref, (t) => [t.displayName]) ?? best(teams, (t) => [t.displayName]);
    if (hit) return { id: String(hit.uid.match(/~t:(\d+)/)[1]), name: hit.displayName, league: hit.defaultLeagueSlug, logo: hit.image?.default };
  }
  throw new Error(`ESPN has no club called ${name}.`);
}

export const squadHref = (sport: string, league: string, id: string) => `/squad/${sport}/${league}/${id}`;
/** Link to a club's squad when only its name is known (resolved on ESPN when tapped). */
export const squadFindHref = (name: string, league?: string, alt?: string) => `/squad-find?${new URLSearchParams({ name, ...(league ? { league } : {}), ...(alt && alt !== name ? { alt } : {}) })}`;
