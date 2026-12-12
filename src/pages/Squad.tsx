import { useEffect, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { findEspnClub, getSquad, squadHref, type SquadPlayer } from '../api/squad';
import { getLeagues, leagueFromIndex } from '../api/espn';
import { Avatar } from '../components/Avatar';
import { Crest } from '../components/Crest';
import { ErrorBox, Loading } from '../components/States';
import { playerHref } from '../lib/links';
import { club } from '../lib/store';
import { usePoll } from '../lib/usePoll';

function Row({ p, league, crest, color }: { p: SquadPlayer; league: string; crest?: string; color?: string }) {
  const gk = p.pos === 'G';
  return (
    <Link to={playerHref(p.id, league)} className="sq-row">
      <span className="sq-num">{p.jersey ?? ''}</span>
      <Avatar id={p.id} name={p.name} birthYear={p.birthYear} crest={crest} color={color} size={36} />
      <span className="sq-who">
        <span className="sq-name">{p.name}{p.injured && <span className="sq-inj" title={p.injured}>+</span>}</span>
        <span className="sq-sub">
          {p.flag && <img src={p.flag} alt="" className="sq-flag" loading="lazy" />}
          {[p.nationality, p.age != null ? `${p.age} yrs` : undefined].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="sq-stat" title={p.subIns ? `${p.subIns} off the bench` : undefined}>{p.apps || '–'}</span>
      <span className="sq-stat">{gk ? (p.apps ? p.conceded : '–') : p.goals || '–'}</span>
      <span className="sq-stat">{gk ? (p.apps ? p.saves : '–') : p.assists || '–'}</span>
    </Link>
  );
}

export function ClubSquadPage() {
  const { team } = club.use();
  return <SquadPage sport={team.sport} league={team.league} id={team.id} />;
}

export function SquadPage(props: { sport?: string; league?: string; id?: string }) {
  const p = useParams();
  const sport = props.sport ?? p.sport ?? 'soccer';
  const league = props.league ?? p.league ?? 'esp.1';
  const id = props.id ?? p.id ?? '';
  const [, setLeaguesReady] = useState(false);
  useEffect(() => { getLeagues(sport).then(() => setLeaguesReady(true)).catch(() => undefined); }, [sport]);
  const { data, error, loading, refresh } = usePoll(() => getSquad(sport, league, id), [sport, league, id], () => 0);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} onRetry={refresh} title="Couldn't load the squad" />;
  if (!data) return null;

  const t = data.team;
  const color = t.color && t.color !== '#ffffff' ? t.color : undefined;
  const all = data.groups.flatMap((g) => g.players);
  const ages = all.map((x) => x.age).filter((a): a is number => a != null);
  const avgAge = ages.length ? (ages.reduce((a, b) => a + b, 0) / ages.length).toFixed(1) : undefined;
  const lg = leagueFromIndex(league)?.short ?? data.season ?? league;

  return (
    <div>
      <div className="page-head team-head">
        <Crest src={t.logo} name={t.name} size={48} />
        <div className="page-title">
          <h1>{t.name}</h1>
          <span className="muted">Squad · {all.length} players{avgAge ? ` · avg age ${avgAge}` : ''}</span>
        </div>
      </div>
      <div className="chips pad-b">
        <Link to={`/team/${sport}/${league}/${id}`} className="chip">Fixtures &amp; results</Link>
        <Link to={`/league/${sport}/${league}`} className="chip">Table</Link>
      </div>

      {data.groups.map((g) => {
        const gk = g.key === 'G';
        return (
          <section key={g.key} className="group sq-group">
            <div className="sq-row sq-head">
              <span className="sq-title">{g.label} <i>{g.players.length}</i></span>
              <span className="sq-stat" title={`Appearances, ${lg}`}>MP</span>
              <span className="sq-stat" title={gk ? 'Goals conceded' : 'Goals'}>{gk ? 'GA' : 'G'}</span>
              <span className="sq-stat" title={gk ? 'Saves' : 'Assists'}>{gk ? 'SV' : 'A'}</span>
            </div>
            {g.players.map((pl) => <Row key={pl.id} p={pl} league={league} crest={t.logo} color={color} />)}
          </section>
        );
      })}
      <p className="footnote muted">Stats are {lg} matches this season{data.season ? ` (${data.season})` : ''}, from ESPN. Tap a player for their full stats.</p>
    </div>
  );
}

/** /squad-find?name=…&league=… : finds a club on ESPN by name, then opens its squad. */
export function SquadFind() {
  const [q] = useSearchParams();
  const name = q.get('name') ?? '';
  const league = q.get('league') ?? undefined;
  const alt = q.get('alt') ?? undefined;
  const { team: myClub } = club.use();
  const { data, error, loading, refresh } = usePoll(() => findEspnClub(name, league, alt), [name, league, alt], () => 0);
  if (!name) return <Navigate to="/" replace />;
  if (data) return <Navigate to={data.id === myClub.id ? '/club/squad' : squadHref('soccer', data.league, data.id)} replace />;
  if (loading) return <Loading />;
  return <ErrorBox error={error ?? new Error('Not found')} onRetry={refresh} title={`Couldn't find ${name}`} />;
}
