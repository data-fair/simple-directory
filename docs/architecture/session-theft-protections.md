# Session theft protections

What protects a session whose cookies were copied (malware on the device, a
backup of a browser profile, an XSS on an integrating service...). Required
reading before changing `setSessionCookies`, `keepalive`, `logout`, or the
`ServerSession` schema.

See also [`email-trust-and-site-isolation.md`](email-trust-and-site-isolation.md)
for how `adminMode` is granted in the first place.

## The two credentials

A session is carried by two tokens with very different lifetimes:

- **`id_token`** (+ `id_token_sign`, httpOnly) — the session token read by every
  service through `@data-fair/lib-express`. Short lived (`jwtDurations.idToken`,
  15 minutes), never verified against storage: services only check its signature.
- **`id_token_ex`** (httpOnly, path restricted to `/simple-directory/`) — the
  exchange token, the long lived credential (`jwtDurations.exchangeToken`,
  30 days, or `adminExchangeToken`, 12 hours, for `adminMode`). It is only ever
  sent to `POST /api/auth/keepalive`, which renews the `id_token`.

Stealing the exchange token is what gives durable access, so the protections
below are concentrated on the keepalive route. The `id_token` remains usable
until it expires: this is the accepted 15 minute window, narrowed for
superadmins by the IP binding below.

## What keepalive trusts

The renewal must work with an expired `id_token`, so on `POST /api/auth/keepalive`
the session middleware only **decodes** it (`onlyDecode`, `api/src/utils/session-only-decode.ts`):
its signature is not checked, and every claim in it may have been written by the
client. Its claims only say which session the client holds; nothing in the renewed
token is copied from them:

- the user, its memberships and `isAdmin` come from storage (`getTokenPayload`);
- `adminMode` is kept only when the stored user is a superadmin **and** the
  verified exchange token carries `adminMode`, and never in a switched session;
- an account switch (`POST /api/auth/asadmin`) is recorded in the exchange
  token (`asAdmin`, the id of the account switched to, `user` staying the
  superadmin): only that record makes a session a switched one, and the `id`
  of the `id_token` must match it. The names (`name`, `asAdmin.name`) are rebuilt
  from the stored users, `asAdminOrg` is kept only if the superadmin is a member
  of it. `DELETE /api/auth/asadmin` checks the same record, and gives the admin
  mode back only if the exchange token carries it;
- the organization of the renewed session (`id_token_org`, `id_token_dep`,
  `id_token_role`) must be one of the stored memberships;
- the log lines of the route carry no actor from the decoded token: the context
  keeps it apart as `claimedUserId`, and the success line names the verified
  actor (`unverifiedActorFields`, `sessionActorFields` in `api/src/utils/log-fields.ts`).

A new claim read at keepalive follows the same rule: from storage or from the
verified exchange token, never from the `id_token`. `tests/features/session-renewal.api.spec.ts`
forges the decoded claims; extend it with the claim.

## Server sessions

Each authentication creates a `ServerSession` (`user.sessions`, stored in mongo
for the three storages). Deleting it — from the user's session list, from the
admin UI, or by any of the mechanisms below — makes the next keepalive fail,
which is the only way to revoke a session before its token expires.

It records how the session was created (`deviceName`, `ip`, and the `country` /
`asn` / `asnOrg` enrichment headers of the reverse-proxy) and how it is used
(`lastKeepalive`, `lastIp`, `lastCountry`, `lastAsn`, `lastAsnOrg`), so that a
suspicious session can be recognized by its owner.

## The NHI access token

The `access_token` returned by `POST /api/auth/nhi-token` is a different kind of
credential: an `at+jwt` bearer, signed with the scoped key set. It is not tied to
a server session, so logging out does not revoke it, and it is not confined to a
cookie path or domain: whoever holds it can present it from anywhere. What limits
a stolen one is its short lifetime (the minimum of the assertion `exp` and
`jwtDurations.nhiToken`), the optional `boundIp` of the NHI, and the scoped key
set, which keeps it from being accepted as a cookie session (and session tokens
from being accepted as bearers). NHIs cannot convert it, nor their cookie, into
a renewable session: `token_callback` refuses them (403), and the keepalive lets
them through but stays inert (204, no new session), since an NHI session has no
exchange token to renew from.

## IP binding of superadmin sessions

When a session gets `adminMode` and `config.adminSessionIpBinding` is enabled
(default), the IP it was created from is written in both tokens: `ip` in the
exchange token, `boundIp` in the `id_token`. Requests coming from another
address are rejected:

- by `Session.req()` in `@data-fair/lib-express`, so **every** service refuses
  the `id_token`, not only simple-directory;
- by `keepalive`, which checks the exchange token even when the `id_token`
  already expired.

The binding is decided once, at session creation: renewals (keepalive, `asAdmin`
switches) copy the original IP instead of re-reading the request, otherwise a
stolen session would simply re-bind itself to the thief. This mirrors the hard
expiry of `adminMode` sessions, decided the same way.

The client IP is the first entry of `X-Forwarded-For`, which our reverse-proxy
overwrites — it cannot be spoofed by the client, but this **requires** a
correctly configured proxy chain.

Only superadmins are bound among human sessions: normal users move between
networks (mobile handovers, dual-stack IPv4/IPv6, proxy farms) often enough that
binding them would mostly produce spurious logouts.

The same `boundIp` claim, with the same `Session.req()` enforcement, is also
available to non-human identities as a per-NHI opt-in — an org admin decides,
because only they know whether that service account calls from a stable address.
Only the `id_token` half applies there: an NHI has no exchange token and cannot
renew, so the `keepalive` check below is irrelevant to it. See
[`non-human-identities.md`](non-human-identities.md).

## Single use exchange tokens

Every exchange token issued carries a `jti` recorded on the server session.
Presenting a `jti` that is not the current one means two copies of the cookie
are in circulation: the session is destroyed (`sd.auth.keepalive.reuse` alert)
and its legitimate owner has to authenticate again — losing a session is the
intended outcome, it is how the thief is locked out.

The catch is that a browser can legitimately present an outdated token: several
tabs may fire a keepalive at the same time (they coordinate through
localStorage, but not across a session restore). The previous `jti` is therefore
still accepted during `exchangeTokenGrace` (one minute), and such a request
returns the current token as is instead of rotating again, so racing tabs
converge.

This tolerance must stay bounded by time. Accepting the previous `jti` hands out
the current token, so without a time limit a thief who used a copied token first
and the owner still holding the previous one would both keep converging on each
new token, and the replay would never be detected. With the window, the owner's
next keepalive (every ten minutes in the SPA) comes too late and destroys the
session. The price is that a client which missed a rotation (aborted request,
lost response) and stays idle past the window is logged out. That is rare, since
a keepalive is fast and an active client usually sends the next one within the
window.

Concurrent keepalives need a second guarantee: several tabs restored at once all
start from the same token, and minting one successor each would leave the
browser holding a token the server did not keep — a replay at the next
keepalive, whatever the grace window. This is the likely cause of superadmins
being logged out repeatedly (they rotate most often, through `/asadmin` and
`/adminmode`). The rotation write is therefore a compare-and-swap on the token
being superseded (`updateSessionById`'s `expectedJti`). Losing the swap proves
the winner already committed, so the loser reads the winning token back and
serves it unchanged.

Consequences to keep in mind when changing this code:

- any flow issuing an exchange token must record its `jti` on the server session
  (this is why the write lives in `setSessionCookies`), otherwise the next
  keepalive destroys the session;
- the rotation write must stay a compare-and-swap: a blind `$set` lets two
  concurrent keepalives record different successors, and the next keepalive
  reports the loser's token as a theft;
- sessions created before this mechanism have no `jti`, they are tolerated and
  get one at their next keepalive.

## Callback tokens

Redirect logins (SSO, password, redirect to a secondary site, invitation) end on `GET /api/auth/token_callback`
with a short lived `temporary` token signed with the session key, possibly on another domain.

- `token_callback` accepts only tokens with `temporary: true` and no `action`. Session `id_token`s and emailed
  action tokens (`changePassword`, `changeHost`) are signed with the same key and must not start a session.
- The tokens of redirect flows carry a single use `cbJti` (`prepareCallbackUrl`). `token_callback` records it
  in `used-callback-tokens` (TTL index on the token's own expiry) and never creates a second session from it.
  A URL leaked through history, logs or a referrer is dead once the legitimate browser used it. The second
  presentation is not an error page, because some corporate security proxies fetch the URL once more around
  the browser's own request: with a verified session of the same user (the cookies the first one set) it
  redirects to the target (`sd.auth.callback.reuse-same-session`), otherwise to the login form with the
  email filled in (`sd.auth.callback.reuse`).
- Emailed links (passwordless login, account confirmation, unconfirmed account resend) carry no `cbJti`:
  mail scanners prefetch links, a single use token would be burnt before the user clicks. They stay valid
  until expiry.
- Not covered: login CSRF through this hop (an attacker's own valid URL opened in a victim's browser), by
  design since the token must travel across domains. See [`oidc-client.md`](oidc-client.md).

## Identity provider session (`idp`)

For an OIDC provider with `rpInitiatedLogout`, the server session records `idp: { providerId, idToken, site? }`
so that `DELETE /api/auth` can build the provider's end session URL. The `idToken` is a bearer-ish credential
at the provider (it is the `id_token_hint`), hence:

- it never travels in a callback URL: it waits on the OAuth relay state and `token_callback` moves it (atomic
  find and unset) to the session, so a replayed callback finds nothing;
- `site` is the site that recorded it (absent for a root provider), so the provider is resolved at the level
  the login happened at;
- it is stripped from the API output (`sessions` of the user in `api/src/users/router.ts`), and it is used
  only by `logout` when `endSession` is asked;
- it disappears with the server session.

## OAuth tokens are not cookie credentials

The OAuth authorization server (see
[`oauth-authorization-server.md`](oauth-authorization-server.md)) issues
bearer access tokens and refresh tokens to clients. They are a different
credential family from the two cookies above, and none of the cookie
protections is weakened by them:

- OAuth **never sets an SD cookie session** and never creates a server session.
  A client holding a token cannot turn it into an `id_token` / exchange token
  pair, and the bearer `at+jwt` is checked against its audience (the request
  site) by the lib.
- No OAuth token carries `isAdmin`, `adminMode` or `asAdmin`, so the IP
  binding and the hard expiry of superadmin sessions are never needed for, nor
  reachable through, a token. A superadmin or an impersonation (`asAdmin`)
  session never consents in the name of the impersonated user; a superadmin
  consents as the plain user.
- The consent routes read the cookie session but a scoped (NHI) session cannot
  consent, and a decision is accepted only from the user who opened the
  interaction, once. A consent also needs the exchange token of a live server
  session: a stolen `id_token` alone cannot authorize a client. A user's grant
  records that session: revoking it or detecting an exchange token reuse
  revokes the grants consented from it, revoking all the sessions of a user
  revokes all their grants. An NHI grant authorized by an admin does not depend
  on the admin's sessions (it is revoked on the NHI page). A password change
  keeps the grants, as it keeps the sessions.
- A user access token is short lived (15 minutes, `jwtDurations.idToken`) like
  the `id_token`; the long lived credential is the refresh token, bound to a
  revocable grant that the user lists and revokes from their account page.

**Refresh reuse detection** is the OAuth counterpart of the single use
exchange tokens. A refresh token is rotated on every use, and presenting one
that was already used means two copies are in circulation. There is no grace
window, unlike `exchangeTokenGrace`: the whole grant is destroyed
(`sd.oauth.grant.reused`, warn level, with the client, subject and account), the
newest token is then `invalid_grant` too, and the person authorizes the
application again. Reuse is checked before the other re-checks of the grant, so
it is detected even when the subject no longer qualifies. The price is that a
client which loses a refresh response must authorize again, which is the
intended outcome for a copied token. The access tokens already issued live out
their lifetime (revocation of JWT access tokens is unsupported).
