// Local built-client checks only. Intercept every request, including auth.
// No server, production account, real identity or external network is involved.
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';

export const origin = 'http://127.0.0.1:5275';

export async function fixtures(context, root, initialDepth = 14671, host = origin) {
  const world = { id: 'earth', total_depth_meters: initialDepth, updated_at: new Date().toISOString() };
  const player = { publicPlayerId: 'pilot', displayName: 'Coal Canary', countryCode: null,
    totalMeters: 0, rerollCooldownSeconds: 0 };
  const state = { requests: [], errors: [], offline: false, missing: new Set(), world };
  const localId = 'offline-pilot';
  const seconds = Math.floor(Date.now() / 1000);
  const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url');
  const idToken = [encode({ alg: 'none', typ: 'JWT' }), encode({
    sub: localId, user_id: localId, auth_time: seconds, iat: seconds, exp: seconds + 3600,
    firebase: { sign_in_provider: 'anonymous' },
  }), ''].join('.');

  await context.route('**/*', route => {
    const request = route.request();
    const { origin: source, pathname } = new URL(request.url());
    state.requests.push(pathname);
    if (source === 'https://identitytoolkit.googleapis.com' ||
        (source === host && pathname.includes('/identitytoolkit.googleapis.com/'))) {
      const headers = {
        'access-control-allow-origin': host,
        'access-control-allow-methods': 'POST,GET,OPTIONS',
        'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? '*',
      };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (pathname.endsWith('accounts:signUp')) return route.fulfill({ headers, json: {
        localId, idToken, refreshToken: 'fixture', expiresIn: '3600',
      } });
      if (pathname.endsWith('accounts:lookup')) return route.fulfill({ headers, json: { users: [{
        localId, createdAt: String(Date.now()), lastLoginAt: String(Date.now()),
        providerUserInfo: [], emailVerified: false,
      }] } });
    }
    if (source === host) {
      if (pathname.startsWith('/api/') && state.offline) return route.abort('internetdisconnected');
      if (pathname === '/api/world') return route.fulfill({ json: world });
      if (pathname === '/api/profile') return route.fulfill({ json: { exists: true, profile: player } });
      if (pathname === '/api/community') return route.fulfill({ json: {
        leaderboard: [player], totalUniqueDiggers: 1, recentActivity: [],
        leaderboardUpdatedAt: world.updated_at, activityUpdatedAt: world.updated_at, stale: false,
      } });
      if (pathname === '/api/dig') return route.fulfill({ status: 503, json: { error: 'Offline' } });
      if (pathname.endsWith('.m4a') && (state.missing.has('*') || state.missing.has(pathname.split('/').pop())))
        return route.abort('internetdisconnected');
      const path = resolve(root, pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1)));
      if (path.startsWith(resolve(root) + sep) && existsSync(path)) return route.fulfill({ path });
    }
    state.errors.push(source + pathname);
    return route.abort();
  });
  return state;
}

export async function seed(context, patch = {}) {
  await context.addInitScript(({ overrides, host }) => {
    // Playwright also installs init scripts in the initial opaque document.
    if (location.origin !== host) return;
    if (localStorage.getItem('deeper:save:v2')) return;
    localStorage.setItem('deeper:ui:tutorial:v1', 'completed');
    localStorage.setItem('deeper:save:v2', JSON.stringify({
      version: 2, ore: 0, pendingRawPower: 0, totalContributedMeters: 0, confirmedGlobalDepthMeters: 0,
      drillLevel: 0, droneLevel: 0, capacitorLevel: 0, lastAccountedAt: Date.now(),
      unresolvedSubmission: null, playerUid: null, ...overrides,
    }));
  }, { overrides: patch, host: origin });
}
