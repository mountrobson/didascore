import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getPlayer, type PlayerProfile } from '../api/players';
import type { LineupPlayer, Match, Team } from '../api/types';
import { playerHref } from '../lib/links';
import { ratingBand, role } from '../lib/rating';
import { Avatar } from './Avatar';
import { Crest } from './Crest';

/*
 * SofaScore-style player card for one match: opens as a bottom sheet over the match page.
 * Match stats come from the lineup (box score + ESPN's detailed per-player feed when it answered),
 * the season snapshot from the athlete overview, loaded when the sheet opens.
 */

type D = Record<string, number | undefined>;
type Row = [label: string, value: (d: D) => string | null | undefined];

const has = (...v: (number | undefined)[]) => v.some((x) => x != null);
const n = (v?: number) => (v == null ? null : Number.isInteger(v) ? String(v) : v.toFixed(2));
const frac = (ok?: number, tot?: number) => {
  if (tot == null || tot === 0) return ok ? String(ok) : tot === 0 ? '0' : null;
  return `${ok ?? 0}/${tot} (${Math.round(((ok ?? 0) / tot) * 100)}%)`;
};
/** Shows the value only when it is non-zero (for "rare" stats like woodwork or errors). */
const nz = (v?: number) => (v ? n(v) : null);

const GROUPS: { title: string; gk?: boolean; rows: Row[] }[] = [
  {
    title: 'Goalkeeping',
    gk: true,
    rows: [
      ['Saves', (d) => n(d.saves)],
      ['Goals conceded', (d) => n(d.goalsConceded)],
      ['Goals prevented', (d) => (d.goalsPrevented != null ? `${d.goalsPrevented >= 0 ? '+' : ''}${d.goalsPrevented.toFixed(2)}` : null)],
      ['Saves inside the box', (d) => nz(d.savesInsideBox ?? d.shotsFacedInsideBox)],
      ['Punches', (d) => nz(d.punches)],
      ['Claims', (d) => nz(d.highClaims ?? d.claims)],
      ['Penalties saved', (d) => nz(d.penaltyKicksSaved)],
    ],
  },
  {
    title: 'Attack',
    rows: [
      ['Goals', (d) => n(d.totalGoals)],
      ['Expected goals (xG)', (d) => (d.expectedGoals != null ? d.expectedGoals.toFixed(2) : null)],
      ['Shots on target', (d) => (has(d.totalShots) ? `${d.shotsOnTarget ?? 0}/${d.totalShots}` : n(d.shotsOnTarget))],
      ['Big chances missed', (d) => nz(d.bigChanceMissed)],
      ['Hit woodwork', (d) => nz(d.shotsOnPost)],
      ['Penalties missed', (d) => nz(d.penaltyKicksMissed)],
      ['Touches in the box', (d) => nz(d.touchesInOppBox)],
      ['Offsides', (d) => nz(d.offsides)],
    ],
  },
  {
    title: 'Passing',
    rows: [
      ['Assists', (d) => n(d.goalAssists)],
      ['Expected assists (xA)', (d) => (d.expectedAssists != null ? d.expectedAssists.toFixed(2) : null)],
      ['Accurate passes', (d) => frac(d.accuratePasses, d.totalPasses)],
      ['Key passes', (d) => n(d.shotAssists)],
      ['Big chances created', (d) => nz(d.bigChanceCreated)],
      ['Passes in final third', (d) => nz(d.successfulFinalThirdPasses)],
      ['Accurate long balls', (d) => (d.totalLongBalls ? frac(d.accurateLongBalls, d.totalLongBalls) : null)],
      ['Accurate crosses', (d) => (d.totalCrosses ? frac(d.accurateCrosses, d.totalCrosses) : null)],
      ['Through balls', (d) => (d.totalThroughBalls ? frac(d.accurateThroughBalls, d.totalThroughBalls) : null)],
    ],
  },
  {
    title: 'Duels & possession',
    rows: [
      ['Touches', (d) => n(d.touches)],
      ['Dribbles', (d) => (d.totalContest ? frac(d.wonContest, d.totalContest) : null)],
      ['Duels won', (d) => (has(d.duelsWon, d.duelsLost) ? frac(d.duelsWon, d.duels ?? (d.duelsWon ?? 0) + (d.duelsLost ?? 0)) : null)],
      ['Aerial duels won', (d) => (d.aerialDuels || d.aerialsWon || d.aerialsLost ? frac(d.aerialsWon ?? d.aerialDuelsWon, d.aerialDuels ?? (d.aerialsWon ?? 0) + (d.aerialsLost ?? 0)) : null)],
      ['Progressive carries', (d) => nz(d.progressiveCarries)],
      ['Possession lost', (d) => n(d.turnover ?? d.possessionLost)],
      ['Fouls committed', (d) => n(d.foulsCommitted)],
      ['Was fouled', (d) => n(d.foulsSuffered)],
    ],
  },
  {
    title: 'Defending',
    rows: [
      ['Tackles won', (d) => (d.totalTackles ? frac(d.effectiveTackles, d.totalTackles) : n(d.effectiveTackles))],
      ['Interceptions', (d) => n(d.interceptions)],
      ['Clearances', (d) => n(d.effectiveClearance ?? d.totalClearance)],
      ['Blocked shots', (d) => nz(d.outfielderBlock ?? d.blockedShots)],
      ['Recoveries', (d) => n(d.ballRecovery ?? d.recoveries)],
      ['Errors leading to a shot', (d) => nz(d.errorLeadToShot)],
      ['Penalties conceded', (d) => nz(d.penaltyKickConceded)],
      ['Own goals', (d) => nz(d.ownGoals)],
    ],
  },
];

export interface SheetPlayer {
  p: LineupPlayer;
  team: Team;
  opponent: Team;
}

function useSeason(id: string) {
  const [s, setS] = useState<PlayerProfile | null>();
  useEffect(() => {
    let alive = true;
    setS(undefined);
    getPlayer(id).then((x) => alive && setS(x)).catch(() => alive && setS(null));
    return () => { alive = false; };
  }, [id]);
  return s;
}

function Season({ id, league, leagueName }: { id: string; league: string; leagueName: string }) {
  const prof = useSeason(id);
  if (prof === undefined) return <div className="ms-season loading muted">Loading season stats…</div>;
  if (!prof) return null;
  const split = prof.splits.find((s) => s.league === league) ?? prof.splits.find((s) => s.league === prof.mainLeague);
  const bio = [prof.nationality, prof.age ? `${prof.age} yrs` : undefined, prof.height].filter(Boolean).join(' · ');
  return (
    <section className="ms-group">
      <h3 className="psheet-h">{split ? `Season · ${split.league === league ? leagueName : split.name.replace(/^\d{4}(-\d{2})?\s+/, '')}` : 'Profile'}</h3>
      {bio && <p className="ms-bio muted">{prof.flag && <img src={prof.flag} alt="" className="p-flag" />}{bio}</p>}
      {split && (
        <div className="ms-kpis">
          <div><b>{split.stats.appearances ?? split.stats.starts ?? 0}</b><span>{split.stats.appearances != null ? 'Apps' : 'Starts'}</span></div>
          <div><b>{split.stats.totalGoals ?? 0}</b><span>Goals</span></div>
          <div><b>{split.stats.goalAssists ?? 0}</b><span>Assists</span></div>
          <div><b>{split.stats.totalShots ?? 0}</b><span>Shots</span></div>
        </div>
      )}
    </section>
  );
}

export function PlayerMatchSheet({ sp, match, league, leagueName, onClose }: { sp: SheetPlayer; match: Match; league: string; leagueName: string; onClose: () => void }) {
  const { p, team, opponent } = sp;
  const panel = useRef<HTMLDivElement>(null);
  const [showParts, setShowParts] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  useEffect(() => { panel.current?.scrollTo(0, 0); setShowParts(false); }, [p.id]);

  const d: D = { ...p.stats, ...p.detail };
  const played = p.starter || p.subbedIn;
  const isGk = role(p.position) === 'gk';
  const minutes = p.detail?.minutes;
  const groups = GROUPS.filter((g) => !g.gk || isGk)
    .map((g) => ({ ...g, rows: g.rows.map(([l, f]) => [l, f(d)] as const).filter(([, v]) => v != null && v !== '') }))
    .filter((g) => g.rows.length > 0);
  const pos = p.position && p.position !== 'SUB' ? p.position : undefined;

  return (
    <div className="ms-backdrop" onClick={onClose}>
      <div
        className="ms-panel"
        role="dialog"
        aria-modal="true"
        aria-label={`${p.name}: match stats`}
        tabIndex={-1}
        ref={panel}
        onClick={(e) => e.stopPropagation()}
        style={team.color ? { ['--team' as string]: team.color } : undefined}
      >
        <div className="ms-grip" aria-hidden />
        <button className="ms-close iconbtn" onClick={onClose} aria-label="Close">✕</button>

        <header className="ms-head">
          <Avatar id={p.id} name={p.name} crest={team.logo} color={team.color} size={56} />
          <div className="ms-who">
            <h2>{p.name}</h2>
            <span className="muted">
              {p.jersey && `#${p.jersey}`}{pos && ` · ${pos}`} · <Crest src={team.logo} name={team.name} size={14} /> {team.short}
            </span>
            <span className="ms-vs muted">vs {opponent.short} · {leagueName}</span>
          </div>
          {p.rating != null
            ? <span className={`rating xl ${ratingBand(p.rating)}`} title="DiDa rating">{p.rating.toFixed(1)}</span>
            : <span className="rating xl none">–</span>}
        </header>

        <div className="ms-kpis">
          <div><b>{minutes != null ? `${minutes}′` : played ? '–' : '0′'}</b><span>Minutes</span></div>
          <div><b>{d.totalGoals ?? 0}</b><span>Goals</span></div>
          <div><b>{d.goalAssists ?? 0}</b><span>Assists</span></div>
          <div>
            <b className="ms-cards">
              {p.red ? <span className="card red" /> : p.yellow ? <span className="card yellow" /> : <span className="muted">–</span>}
            </b>
            <span>Cards</span>
          </div>
        </div>

        {(p.subbedIn || p.subbedOut || (!played && match.state !== 'pre')) && (
          <p className="ms-note muted">
            {!played ? 'Unused substitute.' : p.subbedIn && p.subbedOut ? 'Came on and was later substituted.' : p.subbedIn ? 'Came on as a substitute.' : 'Substituted.'}
          </p>
        )}

        {played && match.state === 'pre' && <p className="ms-note muted">Match stats appear once the game kicks off.</p>}

        {played && match.state !== 'pre' && groups.map((g) => (
          <section className="ms-group" key={g.title}>
            <h3 className="psheet-h">{g.title}</h3>
            <dl className="ms-rows">
              {g.rows.map(([label, v]) => <div key={label}><dt>{label}</dt><dd>{v}</dd></div>)}
            </dl>
          </section>
        ))}

        {played && !p.detail && match.state !== 'pre' && (
          <p className="ms-note muted">ESPN only has the basic box score for this competition, so the detailed stats are missing.</p>
        )}

        {p.ratingParts && p.ratingParts.length > 0 && (
          <section className="ms-group">
            <button className="ms-toggle" onClick={() => setShowParts((x) => !x)} aria-expanded={showParts}>
              <span className="psheet-h">How the {p.rating?.toFixed(1)} adds up</span>
              <span className="muted">{showParts ? '▴' : '▾'}</span>
            </button>
            {showParts && (
              <div className="psheet-parts">
                <div className="part muted"><span>Starting point</span><b>{p.detail ? '6.00' : '6.50'}</b></div>
                {p.ratingParts.map((x) => (
                  <div key={x.label} className="part"><span>{x.label}</span><b className={x.value >= 0 ? 'up' : 'down'}>{x.value >= 0 ? '+' : ''}{x.value.toFixed(2)}</b></div>
                ))}
              </div>
            )}
          </section>
        )}

        <Season id={p.id} league={league} leagueName={leagueName} />

        <Link to={playerHref(p.id, league)} className="ms-profile">Full profile, season stats and recent form →</Link>
        <p className="footnote muted">Stats from ESPN. DiDa rating is our own score from those stats.</p>
      </div>
    </div>
  );
}
