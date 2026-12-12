import { Link } from 'react-router-dom';
import { squadFindHref } from '../api/squad';
import { getPowerRankings, findClub, optaBadge, type OptaTeam } from '../api/opta';
import { Crest } from '../components/Crest';
import { ErrorBox, Loading } from '../components/States';
import { club } from '../lib/store';
import { usePoll } from '../lib/usePoll';

function Move({ t }: { t: OptaTeam }) {
  if (t.prev == null) return <span className="pr-move muted">–</span>;
  const d = t.prev - t.rank;
  if (!d) return <span className="pr-move muted" title="No change on last week">–</span>;
  return (
    <span className={`pr-move ${d > 0 ? 'up' : 'down'}`} title={`${d > 0 ? 'Up' : 'Down'} ${Math.abs(d)} on last week`}>
      {d > 0 ? '▲' : '▼'}{Math.abs(d)}
    </span>
  );
}

function Badge({ t, logo, size }: { t: OptaTeam; logo?: string; size: number }) {
  return <Crest src={logo ?? optaBadge(t.id, size * 2)} name={t.short || t.name} size={size} />;
}

function fmtUpdated(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function PowerRankings() {
  const { team: myClub } = club.use();
  const { data, error, loading, refresh } = usePoll(getPowerRankings, [], () => 0);
  const all = data ? [...data.teams, ...(data.extra ?? [])] : [];
  const mine = data ? findClub(all, myClub.name) : undefined;
  // Bars span this list's own range, so small gaps near the top stay visible.
  const top = data?.teams[0]?.rating ?? 100;
  const low = data?.teams[data.teams.length - 1]?.rating ?? 0;

  return (
    <div>
      <div className="page-head">
        <div className="page-title">
          <h1>Power Rankings</h1>
          <span className="muted">Opta's top 50 clubs in the world, rated 0–100 on every match they play. Tap a club for its squad.</span>
        </div>
      </div>

      {loading && !data && <Loading />}
      {error && !data && <ErrorBox error={error} onRetry={refresh} title="Couldn't load the rankings" />}

      {data && mine && (
        <Link to="/club/squad" className="pr-hero" aria-label={`${myClub.name} squad`}>
          <Badge t={mine} logo={myClub.logo} size={44} />
          <div className="pr-hero-txt">
            <span className="muted">{myClub.name} in the world</span>
            <span className="pr-hero-rank">#{mine.rank}</span>
          </div>
          <div className="pr-hero-side">
            <span className="pr-hero-rating">{mine.rating.toFixed(1)}</span>
            <Move t={mine} />
          </div>
        </Link>
      )}

      {data && (
        <div className="list-card pr-list" role="table" aria-label="Opta Power Rankings top 50">
          <div className="pr-row pr-head" role="row">
            <span role="columnheader">#</span>
            <span role="columnheader">Club</span>
            <span role="columnheader" className="pr-num">Rating</span>
            <span role="columnheader" className="pr-num" title="Change on last week">+/-</span>
          </div>
          {data.teams.map((t) => {
            const me = t === mine;
            return (
              <Link key={t.id ?? t.name} to={me ? '/club/squad' : squadFindHref(t.name, t.league, t.short)} className={`pr-row pr-link ${me ? 'hl' : ''}`} role="row" title={`${t.name} squad`}>
                <span className="pr-rank" role="cell">{t.rank}</span>
                <span className="pr-club" role="cell">
                  <Badge t={t} logo={me ? myClub.logo : undefined} size={28} />
                  <span className="pr-club-txt">
                    <span className="pr-name">{t.name}</span>
                    {t.league && <span className="pr-sub">{t.league}</span>}
                  </span>
                </span>
                <span className="pr-num pr-rating" role="cell">
                  <b>{t.rating.toFixed(1)}</b>
                  <i className="pr-bar" style={{ width: `${top > low ? 12 + (88 * (t.rating - low)) / (top - low) : 100}%` }} aria-hidden />
                </span>
                <span className="pr-num" role="cell"><Move t={t} /></span>
              </Link>
            );
          })}
        </div>
      )}

      {data && (
        <p className="footnote muted">
          Source: <a href={data.sourceUrl} target="_blank" rel="noreferrer">Opta Power Rankings, The Analyst</a>. Updated {fmtUpdated(data.updated)}
          {data.total ? `, ${data.total.toLocaleString()} clubs rated` : ''}. +/- is the move on last week.
        </p>
      )}
    </div>
  );
}
