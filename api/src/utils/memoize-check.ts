// a health check whose result (success or failure) is reused for ttlMs: the ping is public, a burst
// of anonymous calls must not become a burst of connections to a dependency (a customer's LDAP)
export const memoizeCheck = (fn: () => Promise<void>, ttlMs = 10000) => {
  let memo: { at: number, promise: Promise<void> } | undefined
  return () => {
    if (!memo || Date.now() - memo.at > ttlMs) memo = { at: Date.now(), promise: fn() }
    return memo.promise
  }
}
