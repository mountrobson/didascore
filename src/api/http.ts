// Tiny fetch cache: de-duplicates concurrent requests and serves fresh-enough data from memory.
const cache = new Map<string, { t: number; data: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

/* ESPN serves the same JSON from two hosts with different edge rules. When one refuses a browser
 * (Akamai "Access Denied" 403, sent without a CORS header, so it surfaces as a network error),
 * the other usually still answers. Try the host that worked last first, then the other one. */
const ESPN_HOSTS = ['site.api.espn.com', 'site.web.api.espn.com'];
const PREF_KEY = 'dida-espn-host';
let preferred = (() => {
  try {
    const h = localStorage.getItem(PREF_KEY);
    return h && ESPN_HOSTS.includes(h) ? h : ESPN_HOSTS[0];
  } catch {
    return ESPN_HOSTS[0];
  }
})();

function remember(host: string) {
  if (host === preferred) return;
  preferred = host;
  try {
    localStorage.setItem(PREF_KEY, host);
  } catch {
    /* private mode */
  }
}

async function fetchJSON(url: string): Promise<unknown> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Request failed (${r.status})`);
  return r.json();
}

async function fetchWithFallback(url: string): Promise<unknown> {
  const u = new URL(url);
  if (!ESPN_HOSTS.includes(u.hostname)) return fetchJSON(url);
  const order = [preferred, ...ESPN_HOSTS.filter((h) => h !== preferred)];
  let lastErr: unknown;
  for (const host of order) {
    u.hostname = host;
    try {
      const data = await fetchJSON(u.toString());
      remember(host);
      return data;
    } catch (e) {
      lastErr = e;
      // 404 means the resource doesn't exist; the other host won't have it either.
      if (e instanceof Error && /\(404\)/.test(e.message)) break;
    }
  }
  throw lastErr;
}

export async function getJSON<T>(url: string, ttlMs = 15_000): Promise<T> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < ttlMs) return hit.data as T;
  const pending = inflight.get(url);
  if (pending) return pending as Promise<T>;
  const p = fetchWithFallback(url)
    .then((data) => {
      cache.set(url, { t: Date.now(), data });
      return data;
    })
    .finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p as Promise<T>;
}

/** Last cached copy regardless of age, for instant paint while refetching. */
export function peekJSON<T>(url: string): T | undefined {
  return cache.get(url)?.data as T | undefined;
}
