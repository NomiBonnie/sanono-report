// Return a browser-history URL only for routes supported by the old HashRouter.
// Ordinary article anchors (including #note) must stay untouched.
export function legacyHashDestination(location: Pick<Location, 'hash' | 'search' | 'origin'>, basename: string) {
  const route = location.hash.slice(1)
  if (!/^\/(?:(?:reading|report)(?:\/[^/?#]+(?:\/(?:en|easy))?)?\/?|about\/?)?(?:[?#].*)?$/.test(route)) return null
  const destination = new URL(`${basename.replace(/\/$/, '')}${route}`, location.origin)
  if (!destination.search) destination.search = location.search
  return destination.pathname + destination.search + destination.hash
}
