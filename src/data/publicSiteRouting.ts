// Fixed production hosts only. Never infer trusted origins from query parameters,
// suffix matches, forwarded headers or a user-provided redirect URL.
export const BALY_APP_ORIGIN = 'https://balywellness.com';
export const BALY_LANDING_ORIGIN = 'https://home.balywellness.com';

export function isBalyLandingLocation(href: string) {
  try { return new URL(href).origin === BALY_LANDING_ORIGIN; } catch { return false; }
}

export function bootstrapApiBase(configured: string, href: string) {
  // The landing host serves its own read-only bootstrap and identifies itself
  // as a landing page. Cross-origin bootstrap would be blocked by connect-src self.
  return isBalyLandingLocation(href) ? '' : configured;
}

export function canonicalAppEntry(href: string): string | null {
  if (!isBalyLandingLocation(href)) return null;
  const url = new URL(href);
  const appIntent = url.searchParams.get('surface') === 'app'
    || ['screen', 'workspace', 'plan', 'contact', 'rivhit', 'paymentReference'].some(key => url.searchParams.has(key))
    || /^#(?:trainee-session-workout=|group-workout-display=|personal-workout-display=|club-workout-display$)/.test(url.hash)
    || !['/', '/landing', '/landing/'].includes(url.pathname);
  if (!appIntent) return null;
  const target = new URL(BALY_APP_ORIGIN);
  target.pathname = url.pathname;
  target.search = url.search;
  target.hash = url.hash;
  return target.href;
}
