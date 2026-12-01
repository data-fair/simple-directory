// a health check whose result (success or failure) is reused for ttlMs: the ping is public, a burst
// of anonymous calls must not become a burst of connections to a dependency (a customer's LDAP)
export const memoizeCheck = <T>(fn: () => Promise<T>, ttlMs = 10000) => {
  let memo: { at: number, promise: Promise<T> } | undefined
  return () => {
    if (!memo || Date.now() - memo.at > ttlMs) memo = { at: Date.now(), promise: fn() }
    return memo.promise
  }
}

// a side dependency (mails): its failure is a warning, the service still works without it
export const warningOnFailure = (label: string, fn: () => Promise<void>) => async (): Promise<void | { warning: string }> => {
  try {
    await fn()
  } catch (err) {
    return { warning: `${label}: ${err instanceof Error ? err.message : String(err)}` }
  }
}
