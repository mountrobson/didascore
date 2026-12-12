// Opta Power Rankings (The Analyst). The Analyst has no public API and sends no
// CORS header, so a build step (scripts/fetch-opta.mjs, run daily by the deploy
// workflow) saves the top 50 men's clubs into the site as a static JSON file.
import { getJSON } from './http';

export interface OptaTeam {
  rank: number;
  /** Global rank a week earlier, when Opta publishes it. */
  prev?: number;
  id?: string;
  name: string;
  short?: string;
  /** 0–100 Opta power rating. */
  rating: number;
  league?: string;
  country?: string;
}

export interface OptaRankings {
  updated: string;
  source: string;
  sourceUrl: string;
  total?: number;
  teams: OptaTeam[];
  /** Barcelona's row when it is outside the top 50. */
  extra?: OptaTeam[];
}

const URL_ = `${import.meta.env.BASE_URL}data/opta-power-rankings.json`;

export async function getPowerRankings(): Promise<OptaRankings> {
  try {
    const d = await getJSON<OptaRankings>(URL_, 600_000);
    if (!d?.teams?.length) throw new Error('empty');
    return d;
  } catch {
    throw new Error('Opta Power Rankings are not available right now. They refresh once a day.');
  }
}

/** Opta's own badge for a club (served by Opta's image CDN). */
export function optaBadge(id?: string, px = 64) {
  return id ? `https://omo.akamai.opta.net/image.php?secure=true&h=omo.akamai.opta.net&sport=football&entity=team&description=badges&dimensions=${px >= 100 ? 150 : 65}&id=${id}` : undefined;
}

const norm = (s = '') =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(fc|cf|afc|sc|ac|ssc|cd|ud|rc|club|de|futbol|football)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Find an ESPN club (by display name) in the Opta list. */
export function findClub(list: OptaTeam[], ...names: (string | undefined)[]) {
  const want = names.map(norm).filter(Boolean);
  return list.find((t) => want.includes(norm(t.name)) || want.includes(norm(t.short)));
}
