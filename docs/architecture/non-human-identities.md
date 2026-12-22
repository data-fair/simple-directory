# Non-human identities (NHI)

How simple-directory authenticates service accounts (AI agents, batch jobs,
k8s workloads) via external-JWT exchange, and how that exchange is confined
so it can never reach superadmin, cross-org, or the mail/password flows.
Required reading before changing the `nhi-token` exchange, `api/src/nhis/`,
or any NHI-related guard.

See also [`email-trust-and-site-isolation.md`](email-trust-and-site-isolation.md)
for the general site-isolation model this feature reuses.

## Why NHIs exist and how they're stored

Org admins can declare a non-human identity — an external system the org
trusts — that authenticates with a short-lived JWT issued by its own
provider (first target: Kubernetes projected service-account tokens) and
receives a normal simple-directory session scoped to that one organization.
There is no self-management and no mail-based workflow at any point of the
lifecycle (an NHI carries a synthetic, non-mailed email — see below).

NHIs are **stored as `User` documents** (so they work everywhere a `User`
does: member listing, token payloads, avatars, webhooks) but **managed
exclusively through org-scoped endpoints** (`api/src/nhis/router.ts`,
mounted at `/api/organizations/:organizationId/nhis`). A single `nhi`
sub-object on the user record is the discriminator:

```
nhi: {
  provider: { issuer: string, jwks?: object },  // inline jwks, or OIDC discovery on issuer
  subject: string
}
```

`email` stays required on the `User` schema: at creation an NHI is given a stored
synthetic email (`nhiSyntheticEmail`, see "Stored synthetic email" below), so the
user model is uniform with human accounts. Mongo storage only in v1 — LDAP/file
storages do not create NHIs.

## Trust model

The pattern is a pragmatic subset of the OAuth 2.0 JWT bearer grant
(RFC 7523): trust an external issuer, verify its JWT against its JWKS, map
the bound subject to a local identity, exchange for a local session.

- **`(issuer, subject)` is fixed at creation**, explicitly, by an org admin
  (`createNhi` / `PATCH` in `api/src/nhis/service.ts` and
  `api/src/nhis/router.ts`) — never learned from a first-seen token. There is
  no bootstrap-on-first-use.
- **The issuer is bound per NHI**, not global: two NHIs in different orgs can
  trust different providers, and a token from the right issuer/subject pair
  for *another* NHI's binding does not verify against this one.
- **Audience = the URL of the site the exchange is called on**
  (`reqSiteUrl(req)`, passed as `audience` into `verifyAssertion`). This
  matches the `audience` field customers set on a Kubernetes projected
  service-account token.

`api/src/nhis/service.ts`:

```ts
export const verifyAssertion = async (assertion, provider, subject, audience) => {
  const keyResolver = await getKeyResolver(provider)
  const { payload } = await jwtVerify(assertion, keyResolver, {
    issuer: provider.issuer, audience, subject, requiredClaims: ['exp', 'sub', 'iat']
  })
  return payload
}
```

Signature, `iss`, `sub`, `aud`, and `exp`/`nbf` are all checked by `jose`'s
`jwtVerify` in one call — there's no partial-check window.

## The exchange endpoint: `POST /api/auth/nhi-token`

The exchange itself (rate limiting, NHI lookup and site ownership,
`allowedIps`, assertion verification, `exp` cap, `updateLogged`) lives in
`api/src/nhis/exchange.ts` and is shared by two entry points: this endpoint,
whose purpose remains the **cookie session**, and the JWT bearer grant
(RFC 7523) of the OAuth token endpoint `POST /api/oauth/token`, which returns
the access token only (see
[`oauth-authorization-server.md`](oauth-authorization-server.md)). `/nhi-token`
is marked `deprecated` in the API docs for bearer use. The steps below describe
the exchange as `/nhi-token` runs it.

`api/src/auth/router.ts`. Body:
`{ client_id, assertion }`. `client_id` is the NHI's user id
(`nhi-<nanoid>`, prefixed for log legibility, opaque to services).

1. Gated behind `config.manageNhis` (default `false`) — a 404 when the
   feature isn't enabled for a deployment.
2. Rate-limited twice: once by caller IP, once by `client_id`, both through
   the shared auth limiter (`api/src/utils/limiter.ts`, Mongo-backed,
   `config.authRateLimit`). **Only failures count**: every call consumes a
   point up front, and a successful exchange gives both points back
   (`refundLimiter`). A success proves possession of the signing key, which
   is what the limiter guards, so counting it would only throttle QA suites
   and agent fleets sharing one egress IP. Consuming first rather than
   counting failures after the fact keeps concurrent in-flight attempts
   counted, so parallel requests cannot outrun the bucket. The refund only
   cancels the point its own request just consumed, so the shared bucket
   grants no extra password or 2FA attempts. It is a conditional decrement
   on a live window that never goes below 0, not `rate-limiter-flexible`'s
   `reward()`: on a window that expired in between, `reward()` would upsert
   a fresh negative counter, i.e. a credit of extra attempts. Residual
   limit: more than `attempts` *simultaneous* exchanges from one IP are
   still refused while in flight.
3. Every failure path — unknown `client_id`, non-NHI user, wrong site, bad
   assertion — returns the **same** `401 invalid credentials` through a
   single `reject()` helper that also sleeps a random 0–1000ms and logs
   `sd.auth.nhi.fail` with the real reason server-side. This avoids a status/
   body oracle on *which* check failed. (The 0–1000ms jitter bounds casual
   timing probing; it does not defeat a patient, high-precision attacker —
   see "known accepted surfaces" below.)
4. **Site scoping (project-owner decision).** The exchange only succeeds on
   the main site or on a site *owned by the NHI's own organization*:

   ```ts
   // api/src/auth/router.ts, /nhi-token route
   const userOrg = user.organizations[0]
   const site = await reqSite(req)
   if (site && !(site.owner.type === 'organization' && site.owner.id === userOrg.id &&
       (!userOrg.department || !site.owner.department || userOrg.department === site.owner.department))) {
     throw await reject('site not owned by nhi org ' + user.id)
   }
   ```

   The department comparison is deliberately department-tolerant — same
   shape as `getDefaultUserOrg` (`api/src/tokens/service.ts`): a
   department-less binding is accepted on any department site of the org,
   and vice versa, but two *different* non-empty departments never match.
   This means an org-owned secondary site cannot be used to mint a session
   for an NHI belonging to an unrelated org, and a compromised or
   misconfigured site config is confined to the org that actually owns it.
5. Key resolution and assertion verification (`getKeyResolver` /
   `verifyAssertion`, see SSRF section below).
6. **Session issuance is capped and non-refreshable by construction:**

   ```ts
   const exp = Math.min(assertionPayload.exp as number, nowSec + jwtDurations.nhiToken)
   const payload = getTokenPayload(user, site)
   const token = await setSessionCookies(req, res, reqSitePath(req), payload,
     'nhi-session', userOrg, { skipExchangeToken: true, exp })
   ```

   `jwtDurations.nhiToken` defaults to `30m` (`api/config/default.cjs`). The
   session lives at most `min(assertion exp, 30m from now)` — a long-lived
   assertion cannot buy a longer session, and a short-lived assertion caps it
   further. `skipExchangeToken: true` means `setSessionCookies` never sets
   `id_token_ex` (clearing any stale one from an earlier human session on the
   same browser instead) and no server session document is created. There is
   no code path that could refresh an NHI session even by accident; it is
   structurally, not just policy, non-refreshable. The only way to get a new
   session is a new exchange with a fresh assertion.

   **`keepalive` is inert for an NHI, not destructive** (`keepalive`,
   `api/src/tokens/service.ts`): it returns early on `sessionState.user.nhi`,
   logging `sd.auth.keepalive.nhi`. This guard is load-bearing, not cosmetic.
   The generic missing-`id_token_ex` branch below it calls `logout()`, which
   *clears the session cookies* — and every SPA in the stack keepalives on
   page load. Without the guard an NHI would be logged out by the first page
   it visited: the session destroyed by the act of using it, while pure HTTP
   callers (which never keepalive) kept working — an asymmetry that presents
   as "the API works but the browser doesn't" and is painful to diagnose.
   The guard changes nothing about renewal: it still cannot happen. It only
   makes the attempt harmless.
7. The session is issued directly in the NHI's single org membership
   (`userOrg`, passed as the `getDefaultUserOrg`-equivalent argument to
   `setSessionCookies`) — there is no account choice at login and no
   switching afterwards (see "fail-closed audit" below).
8. The response body also returns `{ access_token, token_type: 'Bearer',
   expires_in }` (plus `scope` when the session is restricted). The
   `access_token` is **not** the session token: it is an RFC 9068 `at+jwt`
   signed with the scoped key set (see "Scopes"), usable only as
   `Authorization: Bearer`. Callers that used to replay it as an `id_token`
   cookie must switch to the bearer header (or use the cookies set by the
   response). It carries the same claims and the same `exp` (and `boundIp`)
   as the cookie session. The access token also carries the OAuth claims
   `iss`, `aud` (the site URL), `sub` and `client_id` (the NHI id) and a
   `jti`, so a service can verify it with the same audience check as the
   tokens of the token endpoint. `iss` is `<site url>/simple-directory` on
   every site: a legacy alias, not the OAuth issuer. Only issuer sites (see
   [`oauth-authorization-server.md`](oauth-authorization-server.md)) serve
   discovery there, and on the main site it can differ from
   `config.publicUrl`, the issuer of the token endpoint. Because
   `setSessionCookies` still sets the browser cookies, and Playwright's
   `APIRequestContext` shares its cookie jar with the browser context,
   calling this endpoint from `context.request.post(...)` leaves the browser
   authenticated too -- useful for e2e automation of NHI-driven flows.
9. `updateLogged` and `log.info(…, { code: 'sd.auth.nhi.ok' })` on success for
   observability; the HTML login form is untouched by any of this.

## Grants available per NHI kind

| NHI key binding | JWT bearer (`/api/oauth/token`, `/api/auth/nhi-token`) | `client_credentials` (`private_key_jwt`) |
| --- | --- | --- |
| inline `jwks` | yes | yes |
| issuer discovery | yes | no |

`client_credentials` needs inline JWKS because the OAuth provider authenticates
the client against the key set stored on the NHI; an NHI that relies on issuer
discovery (a Kubernetes cluster, typically) has no key set to give it and uses
the JWT bearer grant, where the assertion is verified by `verifyAssertion`.
Both grants apply the same org, site, `allowedIps`, scope and `exp` rules.

## Scopes

An NHI may store scopes (`nhi.scopes`, names `resource:class` or a bare `resource`
umbrella), validated at create/patch time against the platform list served by
`GET /api/scopes` (`api/src/scopes/service.ts`; the list comes from `PLATFORM_SCOPES_URL`, a
soft dependency). simple-directory's own vocabulary (`api/src/scopes/vocabulary.ts`, built with
`defineScopes` from lib-common-types like the other services) always adds the global tier scopes
`all:read`, `all:write`, `all:admin`, so they are known even when the platform list is not.
The exchange accepts `scope` (space-delimited); each requested scope must be
covered by the maximum (`maxCovers` in `api/src/nhis/scopes.ts`): exactly, through the umbrella,
or through a global tier scope at or above its tier (`all:write` covers `all:read`,
`datasets:write`, `datasets:read`, never the bare `datasets` umbrella), never by prefix. A request without `scope` grants the
maximum. They are the scopes of the NHI, also for the OAuth grants bound to it (the consent
shows them, it offers no subselection); a token request may still ask for less. An NHI without
scopes is unrestricted unless it asks for less: this keeps NHIs created before scopes working
unchanged. Its token has no `scope` claim, which is more than `all:admin` (accepted by services
that are not scope-aware, and on routes the scope gate does not mark), so the organization page
shows it as "unrestricted access", not as `all:admin`.

The granted scopes become the `scope` claim of both the cookie session and the returned
`access_token` (and `scope` in the response when restricted). The access token alone has the JWT
header `typ: at+jwt`, the only kind of token the services accept as `Authorization: Bearer`
(lib-express). A session token or the exchange token presented as bearer authenticates nothing:
since lib-express 1.34.1 any bearer that does not declare `typ: at+jwt` leaves the request
anonymous (cookies are still not read), while an at+jwt that fails verification is a 401.

Tokens carrying a scope and every at+jwt are signed with a separate key set (kid prefix
`scoped-`) published only at `/.well-known/scoped-jwks.json`, so services on libs that predate
scopes refuse them instead of ignoring the scope. simple-directory refuses to start with a
configured kid starting with `scoped-` (`api/src/tokens/keys-manager.ts`).

Enforcement is deny by default per route (lib-express `markScopeChecked` / `assertReqScope`: a
scoped session reading the session on an unmarked route gets 403). Services enforce scopes only
once they declare themselves scope-aware (`session.init(..., { scopeAware: true })`).
simple-directory is scope-aware: `api/src/utils/scope-gate.ts` is an explicit list of rules
matched on the lowercased path, anchored. It lists the session machinery (`POST
/api/auth/keepalive`, `DELETE /api/auth` with or without trailing slash, `GET /api/auth/me`,
`GET /api/auth/my-session`, `POST /api/auth/nhi-token`), public resources (`/.well-known/`, the
UI shell, avatars, `GET /api/sites` of the session's own account, `GET /api/scopes`: the agents
service reads both as an agent, the second to tell it the scopes its identity lacks) and the rules for reading
organizations, their roles and members, which accept `acceptedScopes('organizations', 'read')`
(`organizations:read`, `organizations`, `all:read`, `all:write`, `all:admin`). Everything else is unmarked and
refused to scoped sessions, whatever the role of the NHI. Adding a rule is a security decision.
The OpenAPI contract declares the `oauth2` client credentials scheme and the scopes on
`GET /api/organizations`.

### NHIs cannot mint sessions elsewhere

An NHI session carries restrictions (scopes, short `exp`, `boundIp`, no refresh) that would be
shed by any other endpoint that signs a fresh session. `GET /api/auth/token_callback` refuses an
NHI user or session with 403 (`api/src/auth/router.ts`). `POST /api/auth/pseudo` is the one
exception, reserved to an internal service holding the pseudo-session secret: it issues an NHI
session that is GET-only (lib-express), never renewed (keepalive is a POST, refused on a
GET-only session, and there is no exchange token to renew it with), without the token's scopes
or IP binding (`boundIp` / `allowedIps`), with the NHI's organization as active account, and
capped at the required `exp` (seconds) the caller passes, at most `jwtDurations.idToken` from
now. It is issued like the exchange, `skipExchangeToken` and `exp`, so no server session is
stored. The scope gate does not list these routes for scoped sessions.

## Session payload

`getTokenPayload` (`api/src/tokens/service.ts`) adds `nhi: 1` (int-truthy,
consistent with the existing `ipa`/`os`/`idp` flags) when `user.nhi` is set,
the single org membership, and `ipa: 1` (personal account ignored). `isAdmin`
is never set for an NHI — see the invariant below. Downstream services are
expected to read the `nhi` flag to suppress mail-based actions and
account-switching UI.

### Stored synthetic email, excluded from email auth

An NHI carries a **deterministic synthetic email**, `<nhi-id>@nhi.<publicUrl-host>`
(`nhiSyntheticEmail`), derived once at creation from `config.publicUrl`'s host and
**stored on the user document** like any other user's email. This keeps the user
model uniform — `email` stays required and the users unique index stays a plain
unique index (no partial filter, no migration) — and it is load-bearing downstream:

- Every consumer in the data-fair stack was written under the invariant that
  `session.user.email` is a non-empty string. An **absent** email would break it
  silently: the mongo driver runs with `ignoreUndefined: true`, so a permission
  filter like `{ 'access.email': session.user.email }` with an undefined email
  **drops the key**, leaving `{ 'access.type': 'user' }` — matching *every*
  individual-user permission (privilege escalation). A real stored string keeps
  those filters correct without every consumer needing a guard, and lets an NHI be
  targeted by per-resource permissions by id or by this stable email.

The one thing a stored, matchable email must not do is become an **authentication
path** — an NHI must only ever authenticate via the token exchange, never via SSO
linking or a password/passwordless login that resolves it by email. That invariant
is kept by construction with a single guard: **`getUserByEmail` excludes `nhi`
records** (`api/src/storages/mongo.ts`). Every email-based auth flow goes through
that chokepoint (SSO in `auth/service.ts`, password/passwordless/2FA, invitations,
change-host), so none of them can ever resolve an NHI, regardless of the stored
address.

- **Mail** never targets an NHI: the `/api/mails` user branch skips `nhi` records
  (`api/src/mails/router.ts`), and member listings exclude them by default. The
  address is a `nhi.<host>` subdomain the operator controls — keep it non-routable
  (no catch-all MX) so any stray send bounces rather than being delivered; even if
  delivered it lands on the operator's own infrastructure, not a third party.
- `nhi: 1` remains the semantic signal; the synthetic email is a compatibility
  value, not an identity claim.

## Optional address controls

Two opt-in, per-NHI controls narrow *where* a service account can authenticate
from and *where* the session it gets can be used. Both live on the `nhi`
sub-object, are set by the same org admins who manage the rest of the record,
and are **absent by default** — an NHI that declares neither behaves exactly as
before:

```
nhi: {
  provider, subject,
  allowedIps?: string[],   // addresses or CIDR subnets, either family
  ipBinding?: boolean      // stored only when true
}
```

They address different halves of the exposure and are independent of each other.

### `allowedIps` — an allowlist on the exchange

Checked in the `/nhi-token` route, after the site-ownership check and **before
`verifyAssertion`**, so an assertion arriving from a disallowed network is
refused before it is even verified. Matching is `ipAllowed`
(`api/src/nhis/ips.ts`), built on `node:net`'s `BlockList` — the same tool as
the SSRF guard in `keys.ts` but with the opposite polarity, and with the same
free handling of IPv4-mapped IPv6 client addresses (`::ffff:10.0.0.1` matches an
ipv4 rule), which is what a dual-stack reverse-proxy commonly reports.

The rejection goes through the endpoint's existing `reject()` helper, so it is
the **same uniform 401 plus jitter** as every other failure: an attacker learns
nothing about whether the `client_id` exists, let alone that it carries address
controls. This is asserted directly by comparing the failure to another
failure's status and message (`tests/features/nhis.api.spec.ts`) rather than by
matching a literal body.

This is the one control that dents the "no replay protection on the assertion"
surface below: a captured, still-valid Kubernetes service-account token replayed
from outside the declared ranges no longer buys a session.

Entries are validated **fail-fast at create/patch time** (`checkAllowedIps`),
giving a descriptive 400 on the admin-only management surface — the same split
as `checkProvider`, with the exchange keeping its deliberately oracle-free 401.
An empty array is refused (`allowedIps` must be absent, not empty) so that a
stored empty list can never be misread as "everything is allowed"; `ipAllowed`
independently returns false for an empty list and for entries it cannot parse,
so the fail-closed reading holds even for a record edited out of band.

### `ipBinding` — binding the issued session

When set, the exchange stamps `payload.boundIp = clientIp` on the `id_token`.
That is the **same claim, with the same enforcement**, as the IP binding of
superadmin sessions (see
[`session-theft-protections.md`](session-theft-protections.md)): every service
reading the token through `@data-fair/lib-express`'s `Session.req()` refuses it
from another address, so nothing downstream had to change. The exchange route
sets the claim itself; `setSessionCookies` only stamps `boundIp` for `adminMode`
sessions, which an NHI never has, so the two paths cannot collide.

Only the `id_token` half of the superadmin mechanism applies here. The other
half — the `ip` recorded in the exchange token and re-checked at `keepalive` —
is meaningless for an NHI, which has no exchange token and cannot renew
(invariant #3). For an NHI the `id_token` *is* the `access_token`, so that half
is also the half that matters: it is what confines a token leaked through a
client log, an environment dump or CI output, where an NHI credential is far
more likely to end up than a browser cookie.

**Why it is off by default, and the sharp edge to warn admins about.** Binding
assumes a stable client address, which the reverse-proxy chain must report
identically at exchange time *and* on every later request:

- A NAT gateway with an address pool (AWS NAT GW with several EIPs, GCP Cloud
  NAT) can source consecutive connections from different addresses for the same
  pod; dual-stack can flip family. The session then dies mid-use. This is
  survivable — an NHI client can simply exchange again on a 401, unlike a human
  — but it is silent.
- Worse, and undetectable from here: if the token is *used* over a network path
  where `X-Forwarded-For` differs from the exchange path (an in-cluster call to
  a downstream service over an internal URL, behind a different proxy), the
  binding fails for reasons that look nothing like IP binding. simple-directory
  cannot see this and cannot warn about it.

Both are deployment properties only the org admin knows, which is why this is a
per-NHI opt-in rather than a deployment-wide default, and why the form carries
an explicit warning.

### Where the client address comes from

`reqIp(req)` — the first `X-Forwarded-For` entry, which our reverse-proxy
overwrites, so a client cannot spoof it; a correctly configured proxy chain is a
prerequisite, exactly as for the superadmin binding.

`reqIp` **throws** when there is no usable header. In the `/nhi-token` route
that happens at the very top, in the rate-limiter call, *before* the NHI is
looked up — so a broken proxy chain rejects every caller identically and cannot
become an oracle for which `client_id`s exist or carry address controls. It also
means the address controls can never run without a client address: there is no
code path where a proxy misconfiguration silently disables them.

## Superadmin exclusion (defense in depth)

An NHI's synthetic email is never one of `config.admins`, so the email-based
admin path can't grant it admin. That is incidental, though — the exclusion is
enforced affirmatively at every layer, so it holds regardless of the stored
email:

- **`cleanUser` force** (`api/src/storages/mongo.ts`):
  ```ts
  resource.isAdmin = !resource.host && (config.admins.includes(resource.email?.toLowerCase()) || resource.id === '_superadmin')
  if (resource.nhi) resource.isAdmin = false
  ```
  This runs after the normal `isAdmin` computation, so it wins regardless of
  what the email/host logic produced.
- **`getTokenPayload` guard** (`api/src/tokens/service.ts`): the `isAdmin`
  assignment is gated on `!user.nhi` up front, covering both the plain
  `config.admins` branch and the `config.adminModeOnSites` branch (itself
  email-based and thus already unreachable for an NHI — the guard is
  redundant-on-purpose defense in depth, matching the layering style used
  for site isolation).
- **`asAdmin` impersonation target refusal** (`api/src/auth/router.ts`,
  `POST /asadmin`): `if (user.nhi) throw httpError(403, ...)` — an NHI can
  never be impersonated, on top of never being able to *initiate* an
  adminMode session itself (no `isAdmin` ⇒ no adminMode offer).

## Fail-closed audit of user-facing flows

Most email/password flows are unreachable for an NHI by construction: it has no
password, and `getUserByEmail` excludes `nhi` records, so every flow that resolves
a user by email (SSO linking, password/passwordless login, invitations, 2FA,
change-host) treats the NHI's stored synthetic address as an unknown user:

- **Password login** — unreachable (no password set, and the email resolves to no
  user).
- **Mail-action tokens, password reset, passwordless login** — the lookup never
  returns the NHI, so no token is ever issued for it.
- **Invitations** — NHI creation is direct (`createNhi`), never invitation-
  based; there is no invitation code path that touches an NHI record.
- **`keepalive` (session refresh)** — cannot renew (no exchange token exists,
  by construction), and returns early without touching the session rather than
  logging it out. See the exchange-endpoint section above for why the
  distinction matters.

Where a flow *is* reachable by an authenticated NHI session (it holds valid
cookies, so it can call any endpoint an authenticated human could), it is
explicitly rejected via `assertNotNhiSession(req)`
(`api/src/nhis/service.ts`, throws `403 forbidden for non-human identities`
when `reqSession(req).user.nhi` is truthy). As implemented, the guard sits
on:

- `POST /api/users` (self-service user creation) —
  `api/src/users/router.ts:69`
- `PATCH /api/users/:userId` (self-edit) — `api/src/users/router.ts:263`
- `DELETE /api/users/:userId/plannedDeletion` (cancel planned deletion) —
  `api/src/users/router.ts:313`
- `DELETE /api/users/:userId` (self-delete) — `api/src/users/router.ts:331`
- `POST /api/invitations` — `api/src/invitations/router.ts:23`
- `POST /api/organizations` (org creation) —
  `api/src/organizations/router.ts:128`
- `PATCH /api/organizations/:organizationId/members/:userId` (role change) —
  `api/src/organizations/router.ts:333`
- `DELETE /api/organizations/:organizationId` and
  `DELETE /api/organizations/:organizationId/members/:userId` (organization
  deletion, member exclusion) — `api/src/organizations/router.ts`
- `POST` and `DELETE /api/organizations/:organizationId/partners*`
  (partnerships; `_create` is already superadmin-only) —
  `api/src/organizations/router.ts`
- `PATCH /api/organizations/:organizationId` when it sets `2FA`, the other
  settings stay open to an admin NHI — `api/src/organizations/router.ts`
- every write under `/api/organizations/:organizationId/nhis`: an admin NHI
  issued without scopes cannot change its own restrictions nor manage other
  NHIs — `api/src/nhis/router.ts`
- `POST /api/2fa` (2FA enrollment) — `api/src/2fa/router.ts:18`

**Members PATCH also has a structural 404 gate** independent of the guard
above: it resolves the target member through `storage.findMembers(...)`,
which defaults its new `types` filter to human users only
(`api/src/storages/mongo.ts`: `if (!types.includes('nhi')) filter.nhi = {
$exists: false }`). An NHI id passed as `:userId` 404s before the
`assertNotNhiSession` guard is even relevant — the guard covers the case of
an NHI *session* acting on someone else, the 404 gate covers an NHI as
*target*. `GET /api/organizations/:id/members` uses the same default, so
existing consumers (invitation UIs, other services) see no
behavior change unless they opt in with `?types=nhi` or
`?types=user,nhi`.

**NHIs do count in the members quota.** Unlike `findMembers`,
`getNbMembers` (`api/src/limits/service.ts`), which feeds the
`store_nb_members` quota, counts every membership in the `users` collection,
NHIs included: a service account holds an org membership and acts with its
role, so it consumes a member slot like a human does. NHI creation
(`POST /api/organizations/:organizationId/nhis`) is refused with a 429 when the
org is full, and both creation and deletion recompute the counter. The
consequence is that `store_nb_members.consumption` can exceed the `count` of
the default (human only) member listing.

**Cleanup jobs exclude NHIs.** `storage.findInactiveUsers` /
`findUsersToDelete` (`api/src/storages/mongo.ts`) filter NHIs out, so
`api/src/users/worker.ts`'s planned-deletion and hard-delete cron never
touches one — lifecycle stays an explicit org-admin action (`DELETE
/api/organizations/:id/nhis/:nhiId`), and the worker code can assume
`user.email` is defined without an extra null check (see the comment at
`api/src/users/worker.ts:23`).

## SSRF posture of issuer discovery

`api/src/nhis/keys.ts`. Discovery (used when an NHI binding has no inline
`jwks`) fetches `<issuer>/.well-known/openid-configuration` and then the
`jwks_uri` it returns, both through `assertSafeIssuer`. The discovery
document's own `issuer` field, when present, must match the configured
issuer (trailing-slash tolerant) — the standard OIDC discovery consistency
rule.

The provider configuration is additionally validated **fail-fast at NHI
create/patch time** (`checkProvider` in `keys.ts`, called from the CRUD
routes): the issuer passes `assertSafeIssuer`, an inline `jwks` must parse
as a JWKS (`createLocalJWKSet`), and a discovery-based issuer must actually
serve a discovery document and a parseable JWKS. Failures return a
descriptive 400 on this admin-only management surface — deliberately unlike
the exchange endpoint's uniform 401, which stays authoritative and
oracle-free. Admin feedback at configuration time; enforcement at exchange
time:

- **https-only.** Plain `http://` issuers are rejected outright (dev/test
  escape hatch below).
- **Private/loopback/link-local hosts blocked** via a `node:net` `BlockList`
  populated with the standard non-routable IPv4 ranges (loopback, RFC1918,
  link-local, CGN `100.64.0.0/10`) and IPv6 ranges (`::1`, ULA `fc00::/7`,
  link-local `fe80::/10`), plus an explicit `localhost`/`*.localhost`
  string check that isn't an IP literal at all.
- **IPv4-mapped IPv6 handled without manual extraction** — `BlockList`
  natively understands `::ffff:127.0.0.1` (and its canonical hex form
  `::ffff:7f00:1`) against the IPv4 subnets, per the comment in
  `keys.ts`.
- **Alternate IPv4 encodings are covered for free**: WHATWG `URL` parsing
  (used to obtain `url.hostname`) canonicalizes hex/octal/decimal IPv4
  forms (e.g. `0x7f.0.0.1`) into dotted-decimal before `assertSafeIssuer`
  ever inspects the hostname, so no bespoke decoder is needed — this is
  asserted directly by a unit test (`tests/features/nhi-assertion.unit.spec.ts`,
  "alternate ipv4 encoding is rejected").
- **Known low-severity residual**: the deprecated IPv4-compatible IPv6 form
  (`::a.b.c.d`, distinct from the IPv4-*mapped* form above) is not covered
  by the `BlockList` subnets or the canonicalization step. It's obsolete
  (deprecated by RFC 4291 / RFC 5156) and essentially unsupported by modern
  resolvers and HTTP clients, so the practical exposure is low; it is
  documented rather than fixed pending real-world evidence it's reachable
  through Node's actual DNS/socket stack for this code path.
- **Connection-time check on the resolved address.** The discovery document
  and the JWKS fetched by `checkProvider` go through the public axios
  instance of `@data-fair/lib-node`, whose agents refuse any non public
  address when the connection is created, after DNS resolution and again on
  each redirect. This covers the DNS rebinding that the hostname-level
  `assertSafeIssuer` cannot see. It does not cover the exchange-time JWKS
  fetch: `jose`'s `createRemoteJWKSet` uses its own `fetch`, so DNS rebinding
  of a `jwks_uri` host stays out of scope there. Operators can declare
  intranet issuers public with `SSRF_PUBLIC_IPS` (comma separated IPs / CIDR
  ranges), which the agents honor and `assertSafeIssuer` does not.
- **`config.nhisAllowInsecureIssuers`** (default `false`) bypasses both the
  https and private-host checks entirely, and switches the discovery fetches
  to lib-node's private axios instance — for dev/test only, where issuers
  are commonly `http://localhost:...` mock OIDC servers. It must never be
  enabled in a production config; nothing in the code enforces that beyond
  the default and operator discipline, consistent with other dev-only
  escape hatches in this codebase (e.g. `ENABLE_TEST_API`).
- **Inline JWKS is the private-cluster answer.** An NHI binding can carry
  `nhi.provider.jwks` directly; when present, `getKeyResolver` returns a
  `createLocalJWKSet` and skips discovery/SSRF-checking entirely — this is
  the documented path for issuers on a private network the SD server can't
  (and shouldn't) reach.
- **Discovery result caching, ~10 minutes.** `getJwksUri` is memoized with
  `maxAge: 10 * 60 * 1000`. Key rotation on the issuer side (new `kid`) is
  picked up automatically without waiting out that cache: `jose`'s
  `createRemoteJWKSet` (used for the resolved `jwks_uri`, cached separately
  per URI in `remoteJwks`) refetches the JWKS itself when it sees an unknown
  `kid`, subject to its own internal cooldown. The 10-minute cache is only
  on the discovery *document* → `jwks_uri` mapping, which changes far less
  often than keys. **Inline JWKS rotation is a manual admin task** — there is
  no refetch mechanism for a `jwks` object stored directly on the user
  record; rotating those keys means an org admin `PATCH`-ing the binding.

## Unique email index unchanged

Because every NHI carries a distinct stored synthetic email, the users `email_1`
unique index stays a plain unique index — no `partialFilterExpression`, no sparse
handling, no migration. This is the main reason the synthetic email is stored
rather than left absent: an email-less NHI record would collide with others on a
`(null, host)` slot and force a partial/sparse index and its rebuild. Storing a
unique-per-NHI address sidesteps that entirely and keeps the user model uniform
with human accounts.

## Known accepted low-severity surfaces

Documented rather than fixed — each is either inherent to the design or a
narrow, low-value target:

- **An NHI can revoke its own session record**: `DELETE
  /api/users/:userId/sessions/:sessionId` has no `assertNotNhiSession` guard.
  Impact is self-limited to the NHI's own session bookkeeping.
- **An NHI can set its own avatar**: the avatar endpoints have no NHI guard
  either. Cosmetic only. In the other direction, the avatar write guard
  (`api/src/avatars/router.ts`) explicitly lets the admins of an NHI's single
  organization set its avatar — parity with the rest of the NHI record, and
  strictly NHI-only: a human member's avatar remains their own (no org-admin
  override, and no `siteAdmin`-fallback parity with `isOrgAdmin` either).
- **Timing side-channel on `client_id` existence beyond the jitter**: the
  0–1000ms random delay in the `/nhi-token` `reject()` path bounds casual
  probing but is not a constant-time guarantee; a patient, high-precision
  attacker could in principle attempt statistical timing analysis. Given
  `client_id` is a `nhi-<nanoid>` (not a guessable value in the first
  place), this is judged impractical to exploit for enumeration.
- **No replay protection on the assertion** beyond its own `exp`/`nbf`: this
  is inherent to RFC 7523 bearer-assertion exchange (there's no server-side
  nonce/jti tracking). A captured, still-valid assertion can be replayed
  until it expires (assertion `exp`, further capped by `nhiToken`, so at
  most 30 minutes of exposure by default). Standard bearer-token trust
  model, not a defect specific to this feature. An NHI that declares
  `allowedIps` narrows this considerably: the replay must also originate from a
  declared range.
- **Per-`client_id` lockout**: anyone who knows a `client_id` can fill its
  bucket with failures and block the legitimate NHI for the window. Keying
  the bucket on `client_id` + IP would close this; not done yet.

## Out of scope / follow-ups

- Companion PR to `@data-fair/lib-express`: add `nhi?: 1` to
  `SessionState['user']` and make `email` optional there, to remove the
  `as any` casts currently in `api/src/tokens/service.ts` and
  `api/src/nhis/service.ts`.
- Downstream services (data-fair, portals, …) need to honor the `nhi: 1`
  claim to hide mail-based actions and account switching in their own UIs.
  This is presentational only now that `keepalive` is inert for NHIs — before
  that guard existed, an unmodified SPA actively destroyed the session it had
  just been given, which made this item a blocker for browser automation
  rather than a polish task.
- Discovery-path integration testing against a real OIDC mock — the unit
  tests cover inline JWKS and the SSRF guard directly; discovery itself is
  exercised in dev/staging, not CI.
- LDAP/file storages and cross-org or personal NHIs are explicitly out of
  scope for v1. The standard OAuth token endpoint (`grant_type`, OAuth error
  codes) now exists, see `oauth-authorization-server.md`.

## Invariants

1. `(issuer, subject)` for an NHI is set only by an org admin at creation
   time, never inferred from an incoming token.
2. `/api/auth/nhi-token` only issues a session on the main site or a site
   owned by the NHI's own organization (department-tolerant comparison).
3. An NHI session's `exp` never exceeds `min(assertion.exp, now +
   config.jwtDurations.nhiToken)`, and the session is non-refreshable by
   construction (`skipExchangeToken`, no server session, no code path that
   extends it). `keepalive` on an NHI session is a no-op: it neither renews
   nor logs out.
4. `user.nhi` implies `isAdmin` is never set, at both the storage layer
   (`cleanUser`) and the token layer (`getTokenPayload`), and an NHI record
   can never be an `asAdmin` impersonation target.
5. An NHI session is rejected on every user-mutation and auth-action
   endpoint that isn't the exchange itself or its own session-list/avatar
   (`assertNotNhiSession`), and cleanup cron jobs never touch NHI records.
6. Issuer discovery is https-only and blocks private/loopback/link-local
   hosts unless `config.nhisAllowInsecureIssuers` is explicitly set (dev/
   test only); inline JWKS bypasses discovery entirely for private
   clusters.
7. The address controls are opt-in and fail closed: a declared `allowedIps`
   is checked before the assertion is verified and rejects through the same
   uniform 401 as every other failure, an empty list is never a valid stored
   value, and neither control can run without a client address (`reqIp`
   throws first, before any NHI lookup).
8. A scoped session only reaches routes listed in `scope-gate.ts` (or marked
   by the route itself), the `access_token` is the only bearer-accepted
   token, and scoped tokens are signed only by the scoped key set.
9. No endpoint other than the exchange issues a session that an NHI holds.
   `/pseudo` may issue one to an internal service holding the pseudo-session
   secret: GET-only (lib-express), never renewed (keepalive is a POST, refused on
   a GET-only session, and there is no exchange token), without the token's
   scopes or IP binding, and capped at the `exp` the
   caller passes, the expiry of the NHI token it acts for. `token_callback`
   refuses an NHI. The OAuth token endpoint issues access tokens only, through
   the same exchange (`nhis/exchange.ts`), never cookies.

Violations of #2 or #4 would let a compromised site config or an NHI's own
session escalate beyond its owning org — the same category of failure this
document's sibling, `email-trust-and-site-isolation.md`, guards against for
human SSO.

## NHIs without key binding

`nhi.provider` and `nhi.subject` are optional, both or neither (enforced in code by the POST and
PATCH routes, not by the schema). An admin creates such an NHI on the organization page for the
OAuth clients they will bind to it: it is reachable only through OAuth grants.
`loadExchangeNhi` / `verifyExchangeAssertion` refuse it with the uniform exchange error (401 on
`/nhi-token`, `invalid_grant` on the jwt-bearer grant), and `findNhiClient` yields no client for
it (`invalid_client`). A patch may add a binding to such an NHI only whole.

### Grants per NHI and client

A dynamic OAuth client (an MCP agent) never acts as the person who authorized
it: its grant is bound to an NHI chosen by an organization admin at the
consent screen among those managed on the organization page (with `ipBinding`,
each token is bound to the IP of its code exchange or refresh). The consent rules,
grant records and re-checks are in
[`oauth-authorization-server.md`](oauth-authorization-server.md); what they add
to the confinement above:

- each consent is one grant per NHI and client, with a lifetime chosen by the
  admin, listed and revocable by org admins on the NHI page
  (`/api/organizations/:orgId/nhis/:nhiId/oauth-grants`) and revoked with the
  NHI;
- every issuance re-checks the NHI as the exchange does (single organization,
  `allowedIps`, `nhiMayTarget`, its **current** maximum scopes) and that the
  admin who authorized it is still an admin of the organization;
- an NHI subject never receives identity claims, and an NHI session cannot
  consent nor manage user grants.
