import type { ServerSession, SessionInfoPayload, Site, User } from '#types'
import type { Request, Response } from 'express'
import type { OrganizationMembership, SessionState, User as SessionUser } from '@data-fair/lib-express'
import { reqSession, reqSiteUrl, session, reqSitePath, reqSessionAuthenticated, reqIp, httpError } from '@data-fair/lib-express'
import log from '@data-fair/lib-node/log.js'
import config, { jwtDurations } from '#config'
import jwt, { type SignOptions, type JwtPayload } from 'jsonwebtoken'
import type { StringValue } from 'ms'
import Cookies from 'cookies'
import { nanoid } from 'nanoid'
import storages from '#storages'
import { getSignatureKeys } from './keys-manager.ts'
import { getDefaultLoginRedirect, getRedirectSite, reqSite, getSiteBaseUrl, initOidcProvider, oauthGlobalProviders, getOidcProviderId } from '#services'
import mongo from '#mongo'
import type { OAuthProvider } from '../oauth/service.ts'
import type { OpenIDConnect1 } from '../../config/type/index.ts'
import { lastIpInfo } from '../utils/ip-info.ts'
import { revokeGrants } from '../oauth-server/grants.ts'
import { sessionActorFields } from '../utils/log-fields.ts'

// delay during which the previous exchange token is still accepted, so that concurrent
// keepalives (multiple tabs) do not look like a stolen token being replayed.
// it must stay a time bound: see docs/architecture/session-theft-protections.md
const exchangeTokenGrace = 60000

export const signToken = async (payload: any, exp: string | number, notBefore?: string, typ?: string) => {
  // tokens that carry scopes and access tokens are signed with the scoped key set: libs released
  // before scopes existed cannot verify them, so a scope is never ignored by an old service
  const keySet = (typ === 'at+jwt' || payload.scope !== undefined) ? 'scoped' : 'session'
  const signatureKeys = await getSignatureKeys(keySet)
  const webKey = signatureKeys.webKeys[0]
  const params: SignOptions = {
    algorithm: webKey.alg,
    keyid: webKey.kid,
  }
  // jsonwebtoken merges options.header over its defaults (alg, typ: JWT, kid)
  if (typ) params.header = { alg: webKey.alg, typ }
  if (typeof exp === 'string') params.expiresIn = exp as StringValue
  else payload.exp = exp
  if (notBefore) params.notBefore = notBefore as StringValue
  return jwt.sign(payload, signatureKeys.privateKey, params)
}

export const decodeToken = (token: string) => jwt.decode(token) as JwtPayload

export const getTokenPayload = (user: Omit<User, 'created' | 'updated'>, site?: Site) => {
  const payload: SessionState['user'] = {
    id: user.id,
    email: user.email,
    name: user.name,
    organizations: (user.organizations || []).map(o => ({ ...o }))
  }
  // config.adminModeOnSites (default false) is an explicit operator opt-in that grants a
  // configured superadmin the admin role on a secondary-site session too. Gated here at the
  // single payload chokepoint so every token path (login, keepalive, refresh) stays consistent,
  // without touching the storage `isAdmin = !host` invariant. Only enable when every site is
  // operator-trusted — see docs/architecture/email-trust-and-site-isolation.md.
  if (!user.nhi && (user.isAdmin || (config.adminModeOnSites && (config.admins.includes(user.email?.toLowerCase() ?? '') || user.id === '_superadmin')))) {
    payload.isAdmin = 1
  }
  if (user.defaultOrg) {
    let defaultOrg = payload.organizations.find(o => o.id === user.defaultOrg)
    if (user.defaultDep) defaultOrg = payload.organizations.find(o => o.id === user.defaultOrg && o.department === user.defaultDep)
    if (defaultOrg) defaultOrg.dflt = 1
  }
  if (user.ignorePersonalAccount) payload.ipa = 1
  if (user.plannedDeletion) payload.pd = user.plannedDeletion
  if (user.orgStorage) payload.os = 1
  // if (user.readonly) payload.readonly = user.readonly
  if (user.coreIdProvider) payload.idp = 1
  if (site) payload.siteOwner = site.owner
  // nhi flag lets downstream services adapt (no mail-based actions, no account switching)
  if (user.nhi) payload.nhi = 1
  return payload
}

export const getDefaultUserOrg = (user: User, site: Site | undefined, reqOrgId?: string, reqDepId?: string, reqRole?: string) => {
  if (!user.organizations || !user.organizations.length) return
  // explicit orgId chosen on login
  if (reqOrgId) {
    const reqOrg = user.organizations.find(o => {
      if (o.id !== reqOrgId) return false
      if (reqDepId && reqDepId !== o.department) return false
      if (reqRole && reqRole !== o.role) return false
      return true
    })
    if (reqOrg) return reqOrg
  }
  // if on an organization site auto-switch to the owner account
  if (site) {
    const siteOrg = site.owner.type === 'organization' && user.organizations.find(o => {
      if (o.id !== site.owner.id) return false
      if (!o.department || !site.owner.department) return true
      if (o.department === site.owner.department) return true
      return false
    })
    if (siteOrg) return siteOrg
  }
  // apply defaultOrg user settings
  if (user.defaultOrg) {
    const defaultOrg = user.organizations.find(o => o.id === user.defaultOrg && (o.department || null) === (user.defaultDep || null))
    if (defaultOrg) return defaultOrg
  }
  if (user.ignorePersonalAccount) return user.organizations[0]
}

const secure = config.publicUrl.startsWith('https://')

// endSession: also compute the end session url of the identity provider (only the explicit logout asks for it)
export const logout = async (req: Request, res: Response, logoutOpts?: { endSession?: boolean }): Promise<{ endSessionUrl?: string }> => {
  const cookies = new Cookies(req, res, { secure })
  const sitePath = reqSitePath(req)
  const opts: Cookies.SetOption = { path: sitePath + '/', expires: new Date(0) }
  // use '' instead of null because instant cookie expiration is not properly applied on all safari versions
  cookies.set('id_token', '', opts)
  cookies.set('id_token_sign', '', { ...opts, httpOnly: true })
  cookies.set('id_token_org', '', opts)
  cookies.set('id_token_dep', '', opts)
  cookies.set('id_token_role', '', opts)
  cookies.set('id_token_ex', '', { ...opts, path: sitePath + '/simple-directory/', httpOnly: true })

  const exchangeToken = cookies.get('id_token_ex')
  const sessionState = reqSession(req)
  if (sessionState.user && exchangeToken) {
    const storage = await storages.getSessionStorage(sessionState)
    // the server session ended is the one of the verified exchange token of the same user
    let serverSessionInfo: SessionInfoPayload | undefined
    try {
      serverSessionInfo = await session.verifyToken(exchangeToken) as SessionInfoPayload
    } catch {}
    const sameUser = serverSessionInfo && (serverSessionInfo.user === sessionState.user.id || serverSessionInfo.asAdmin === sessionState.user.id)
    const serverSessionId = sameUser && typeof serverSessionInfo?.session === 'string' ? serverSessionInfo.session : undefined
    if (serverSessionInfo && serverSessionId) {
      // in asAdmin mode the server session belongs to the superadmin, not to the account switched to
      const sessionUserId = serverSessionInfo.user
      // the server session is read before it is deleted: its idp holds the id_token for the provider logout.
      // A failure to read it must not prevent the deletion of the session
      let idp: ServerSession['idp']
      if (logoutOpts?.endSession) {
        try {
          idp = (await storage.getUser(sessionUserId))?.sessions?.find(s => s.id === serverSessionId)?.idp
        } catch (err) {
          log.warn('the server session could not be read for the provider logout, the logout carries on without it', { code: 'sd.auth.oidc.end-session-fail', err })
        }
      }
      await storage.deleteUserSession(sessionUserId, serverSessionId)
      if (idp) return { endSessionUrl: await idpEndSessionUrl(idp) }
    }
  }
  return {}
}

// RP-initiated logout: the provider is resolved at the level the session was created at (the site that
// recorded it, else the root providers), where the post logout redirect uri is registered. The provider may
// have been removed or reconfigured since the login: whatever fails, the logout carries on without the url.
const idpEndSessionUrl = async (idp: NonNullable<ServerSession['idp']>) => {
  try {
    let provider: OAuthProvider | undefined
    let baseUrl: string
    if (idp.site) {
      const site = await mongo.sites.findOne({ _id: idp.site })
      if (!site) return undefined
      baseUrl = getSiteBaseUrl(site) + '/simple-directory'
      const providerInfo = site.authProviders?.find(p => p.type === 'oidc' && getOidcProviderId(p.discovery) === idp.providerId) as OpenIDConnect1 | undefined
      if (providerInfo) provider = await initOidcProvider(providerInfo, baseUrl)
    } else {
      baseUrl = config.publicUrl
      provider = oauthGlobalProviders().find(p => p.id === idp.providerId)
    }
    if (!provider?.rpInitiatedLogout || !provider.endSessionEndpoint) return undefined
    const url = new URL(provider.endSessionEndpoint)
    url.searchParams.set('id_token_hint', idp.idToken)
    if (provider.clientId) url.searchParams.set('client_id', provider.clientId)
    url.searchParams.set('post_logout_redirect_uri', baseUrl + '/api/auth/oidc-logout-callback')
    url.searchParams.set('state', nanoid())
    return url.href
  } catch (err) {
    log.warn('the end session url of an identity provider could not be built, the logout carries on without it', { code: 'sd.auth.oidc.end-session-fail', providerId: idp.providerId, err })
  }
}

// single use exchange token: presenting anything else than the last one issued means a copy of the
// cookie is in circulation. The previous token is tolerated for a short delay, the time for
// concurrent keepalives (multiple tabs of the same browser) to converge on the new one. Without
// this time bound a thief and the owner would both keep converging on the current token and never
// be detected. Sessions created before this mechanism have no jti yet, they get one at keepalive.
export const exchangeTokenCurrent = (serverSession: ServerSession, jti: string | undefined) => {
  if (!serverSession.jti || jti === serverSession.jti) return true
  const inGraceWindow = !!serverSession.rotatedAt && (Date.now() - new Date(serverSession.rotatedAt).getTime()) < exchangeTokenGrace
  return !!jti && jti === serverSession.previousJti && inGraceWindow
}

// the verified exchange token of the request, if any
export const reqExchangeInfo = async (req: Request): Promise<SessionInfoPayload | undefined> => {
  const exchangeToken = req.cookies?.id_token_ex
  if (typeof exchangeToken !== 'string' || !exchangeToken) return undefined
  try {
    return await session.verifyToken(exchangeToken) as SessionInfoPayload
  } catch {
    return undefined
  }
}

// the server session of the request's exchange token, when it is a live and current session of this
// user: the id_token alone (short lived, readable by scripts) does not identify one
export const reqServerSessionId = async (req: Request, user: User): Promise<string | undefined> => {
  const info = await reqExchangeInfo(req)
  if (!info) return undefined
  const serverSession = info.user === user.id ? user.sessions?.find(s => s.id === info.session) : undefined
  if (!serverSession || !exchangeTokenCurrent(serverSession, info.jti)) return undefined
  return info.session
}

// Split JWT strategy, the signature is in a httpOnly cookie for XSS prevention
// the header and payload are not httpOnly to be readable by client
// all cookies use sameSite for CSRF prevention
// the exchange token is single use: each one issued gets an id (jti) recorded on the server
// session, and presenting an id that is no longer valid means the token was copied (cf keepalive).
// keepExchangeJti is used to re-issue the current token as is, without rotating it.
// exp caps the id_token lifetime and skips the exchange-token machinery entirely (NHI sessions,
// which are short lived and non-refreshable — always passed with skipExchangeToken).
export const setSessionCookies = async (req: Request, res: Response, sitePath: string, payload: SessionUser, serverSessionId: string | null, userOrg?: OrganizationMembership, options?: { skipExchangeToken?: boolean, exp?: number, keepExchangeJti?: string }) => {
  const cookies = new Cookies(req, res, { secure })
  // cf https://www.npmjs.com/package/jsonwebtoken#token-expiration-exp-claim
  const date = Date.now()
  const exp = options?.exp ?? Math.floor(date / 1000) + jwtDurations.idToken

  let existingServerSessionInfo: SessionInfoPayload | undefined
  if (!options?.exp) {
    // a bounded-exp session (NHI exchange) never has or needs an exchange token: no server
    // session exists to look up, and the caller always passes a non-null serverSessionId
    // (a fixed marker string) in that case, so this whole lookup/requirement block is skipped
    const existingExchangeToken = cookies.get('id_token_ex')
    if (existingExchangeToken) {
      try {
        existingServerSessionInfo = (await session.verifyToken(existingExchangeToken)) as SessionInfoPayload | undefined
      } catch (err) {
        // ignore an old invalid exchange token
      }
    }
    if (!serverSessionId) {
      if (!existingServerSessionInfo) throw httpError(400, 'missing exchange token')
      serverSessionId = existingServerSessionInfo.session
    }
  }

  // serverSessionId is non-null here: either the block above guaranteed it (throwing otherwise),
  // or options.exp is set, in which case the caller (an NHI exchange) always passes a non-null
  // marker string — see the route in auth/router.ts.
  const sessionInfo: SessionInfoPayload = { user: payload.id, session: serverSessionId as string, adminMode: payload.adminMode }
  // case of asAdmin: the server session still belongs to the superadmin, the account switched to is recorded
  if (existingServerSessionInfo && existingServerSessionInfo.adminMode && existingServerSessionInfo.session === serverSessionId && payload.id !== existingServerSessionInfo.user) {
    sessionInfo.adminMode = 1
    sessionInfo.user = existingServerSessionInfo.user
    sessionInfo.asAdmin = payload.id
  }

  // (the NHI exchange sets payload.boundIp itself, see the /nhi-token route: it is an opt-in
  // per-NHI control and those sessions never have adminMode, so the block below leaves it alone)
  // adminMode sessions are bound to the IP they were created from: their tokens carry it and
  // both the keepalive below and the services reading the id_token (cf lib-express session)
  // refuse requests coming from another address.
  // like the hard expiry the binding is decided once, when the session is created: renewals
  // keep the original IP, otherwise a stolen session could simply be re-bound to the thief.
  if (sessionInfo.adminMode && config.adminSessionIpBinding) {
    if (existingServerSessionInfo?.ip && existingServerSessionInfo.session === sessionInfo.session) {
      sessionInfo.ip = existingServerSessionInfo.ip
    } else {
      sessionInfo.ip = reqIp(req)
    }
    payload.boundIp = sessionInfo.ip
  }

  // adminMode sessions have a short HARD expiry: the exchange token is signed with
  // jwtDurations.adminExchangeToken when adminMode is granted and renewals (keepalive,
  // asAdmin switches) keep the original exp instead of extending it. When it lapses,
  // keepalive fails and the user must fully re-authenticate. Normal sessions keep the
  // rolling jwtDurations.exchangeToken window.
  let exchangeExp = Math.floor(date / 1000) + jwtDurations.exchangeToken
  if (sessionInfo.adminMode) {
    if (existingServerSessionInfo?.adminMode && existingServerSessionInfo.session === sessionInfo.session && existingServerSessionInfo.exp) {
      exchangeExp = existingServerSessionInfo.exp
    } else {
      exchangeExp = Math.floor(date / 1000) + jwtDurations.adminExchangeToken
    }
  }

  const token = await signToken(payload, exp)
  const parts = token.split('.')
  const opts: Cookies.SetOption = { sameSite: 'lax', path: sitePath + '/' }
  const deleteOpts = { path: sitePath + '/', expires: new Date(0) }
  if (payload.rememberMe) opts.expires = new Date(exchangeExp * 1000)
  cookies.set('id_token', parts[0] + '.' + parts[1], { ...opts, httpOnly: false })
  cookies.set('id_token_sign', parts[2], { ...opts, expires: new Date(exp * 1000), httpOnly: true })
  // set the same params to id_token_org cookie so that it doesn't expire before the rest
  if (userOrg) {
    cookies.set('id_token_org', userOrg.id, { ...opts, httpOnly: false })
    if (userOrg.department) cookies.set('id_token_dep', userOrg.department, { ...opts, httpOnly: false })
    else cookies.set('id_token_dep', '', deleteOpts)
    if (config.multiRoles) cookies.set('id_token_role', userOrg.role, { ...opts, httpOnly: false })
    else cookies.set('id_token_role', '', deleteOpts)
  } else {
    cookies.set('id_token_org', '', deleteOpts)
    cookies.set('id_token_dep', '', deleteOpts)
    cookies.set('id_token_role', '', deleteOpts)
  }

  if (existingServerSessionInfo && existingServerSessionInfo.session !== serverSessionId) {
    // case of a session where id_token was cleared but id_token_ex persisted, this server sessions is deprecated and can be cleared
    await storages.deleteSessionById(existingServerSessionInfo.session)
  }
  if (options?.skipExchangeToken) {
    // also covers the NHI exchange case (always passed alongside options.exp): any pre-existing
    // id_token_ex cookie from an earlier human session on this browser must be cleared, not left
    // in place, otherwise a later normal setSessionCookies call could pick it back up (including
    // its adminMode, via the asAdmin-resurrection branch above)
    cookies.set('id_token_ex', '', { ...deleteOpts, path: sitePath + '/simple-directory/', httpOnly: true })
  } else {
    if (options?.keepExchangeJti) {
      sessionInfo.jti = options.keepExchangeJti
    } else {
      const newJti = nanoid()
      // recorded before the cookie is sent: a token whose id was not stored would look
      // like a stolen one at the next keepalive
      const sessionPatch: Partial<ServerSession> = { jti: newJti, rotatedAt: new Date().toISOString() }
      const supersededJti = existingServerSessionInfo?.session === serverSessionId ? existingServerSessionInfo?.jti : undefined
      if (supersededJti) sessionPatch.previousJti = supersededJti
      // compare-and-swap on the token we are superseding: concurrent keepalives (several tabs
      // restored at once) all start from it, and minting one successor each would leave the
      // browser holding a token the server did not keep — a replay at the next keepalive.
      // losing the swap proves the winner already committed, so its token can be read back and
      // served as is, exactly like the keepExchangeJti path above.
      if (await storages.updateSessionById(serverSessionId as string, sessionPatch, supersededJti)) {
        sessionInfo.jti = newJti
      } else {
        const currentSession = await storages.getSessionById(serverSessionId as string)
        if (!currentSession?.jti) throw httpError(401, 'Session interrompue')
        sessionInfo.jti = currentSession.jti
      }
    }
    const exchangeCookieOpts = { ...opts, expires: new Date(exchangeExp * 1000), path: sitePath + '/simple-directory/', httpOnly: true }
    const exchangeToken = await signToken(sessionInfo, exchangeExp)
    cookies.set('id_token_ex', exchangeToken, exchangeCookieOpts)
  }
  return token
}

export const switchOrganization = (req: Request, res: Response, user: SessionUser, orgId?: string, depId?: string, role?: string) => {
  const cookies = new Cookies(req, res, { secure })
  const sitePath = reqSitePath(req)
  const opts: Cookies.SetOption = { sameSite: 'lax', path: sitePath + '/' }
  const exchangeExp = Math.floor(Date.now() / 1000) + jwtDurations.exchangeToken
  const deleteOpts = { path: sitePath + '/', expires: new Date(0) }
  if (user.rememberMe) opts.expires = new Date(exchangeExp * 1000)
  if (orgId) {
    cookies.set('id_token_org', orgId, { ...opts, httpOnly: false })
    if (depId) cookies.set('id_token_dep', depId, { ...opts, httpOnly: false })
    else cookies.set('id_token_dep', '', deleteOpts)
    if (config.multiRoles && role) cookies.set('id_token_role', role, { ...opts, httpOnly: false })
    else cookies.set('id_token_role', '', deleteOpts)
  } else {
    cookies.set('id_token_org', '', deleteOpts)
    cookies.set('id_token_dep', '', deleteOpts)
    cookies.set('id_token_role', '', deleteOpts)
  }
}

export const keepalive = async (req: Request, res: Response, _user?: User, removeAdminMode?: boolean) => {
  const sessionState = reqSessionAuthenticated(req)

  // An NHI session has no exchange token by construction (setSessionCookies is called with
  // skipExchangeToken), so it can never be renewed. Returning here instead of falling through to
  // the missing-exchange-token branch below is the whole point of this guard: that branch calls
  // logout(), which CLEARS the session cookies. Every SPA in the stack keepalives on load, so
  // without this an NHI would be logged out by the first page it visits — the session would be
  // destroyed by the act of using it, making browser automation impossible while leaving pure
  // HTTP callers (which never keepalive) working, an especially confusing asymmetry.
  //
  // Non-refreshability is untouched and still structural, not policy: nothing here extends the
  // session. It lives out the exp fixed at exchange time, min(assertion.exp, now + nhiToken),
  // and the only way to get another is a new exchange with a fresh assertion. What changes is
  // that a failed renewal is now inert rather than destructive.
  if (sessionState.user.nhi) {
    log.info('a keepalive on a non-human identity session was ignored', { code: 'sd.auth.keepalive.nhi' })
    return
  }

  // User may have new organizations since last renew
  let org
  if (sessionState.organization) {
    org = await storages.globalStorage.getOrganization(sessionState.organization.id)
    if (!org) {
      await logout(req, res)
      log.info('a user tried to prolongate a session in invalid org', { code: 'sd.auth.keepalive.fail' })
      throw httpError(401, 'Organisation inexistante')
    }
  }
  const storage = await storages.getSessionStorage(sessionState)
  const user = _user || (await storage.getUser(sessionState.user.id))
  if (!user) {
    await logout(req, res)
    log.info('a deleted user tried to prolongate a session', { code: 'sd.auth.keepalive.fail' })
    throw httpError(401, 'unknown user')
  }

  const cookies = new Cookies(req, res, { secure })
  const idTokenOrg = cookies.get('id_token_org')
  const idTokenDep = cookies.get('id_token_dep')
  const idTokenRole = cookies.get('id_token_role')

  const exchangeToken = cookies.get('id_token_ex')

  if (!exchangeToken) {
    await logout(req, res)
    log.info('a user without a valid echange token tried to prolongate a session', { code: 'sd.auth.keepalive.fail' })
    throw httpError(401, 'missing session information')
  }
  let serverSessionInfo: SessionInfoPayload
  try {
    serverSessionInfo = await session.verifyToken(exchangeToken) as SessionInfoPayload
  } catch (err) {
    await logout(req, res)
    log.info('a user with a broken echange token tried to prolongate a session', { code: 'sd.auth.keepalive.fail' })
    throw httpError(401, 'invalid session information')
  }
  // the exchange token is the long lived credential, its IP binding is checked here even if
  // the id_token was already checked by the session middleware (it may be expired at this point)
  if (serverSessionInfo.ip && serverSessionInfo.ip !== reqIp(req)) {
    await logout(req, res)
    log.alert('a session bound to another IP tried to prolongate a session', { code: 'sd.auth.keepalive.ip' })
    throw httpError(401, 'session bound to another IP address')
  }
  // on this route the id_token is only decoded: its claims say which session the client holds, they
  // never grant anything. Privileges, names and the switched account come from the stored users and
  // from the verified exchange token
  let serverSession: ServerSession | undefined
  let adminUser: User | undefined
  if (serverSessionInfo.asAdmin) {
    // a switched session: the exchange token belongs to the superadmin and names the account switched to
    if (serverSessionInfo.asAdmin !== user.id) {
      await logout(req, res)
      log.info('a user in asAdmin mode with an exchange token switched to another account tried to prolongate a session', { code: 'sd.auth.keepalive.fail' })
      throw httpError(401, 'missing session information')
    }
    adminUser = await storage.getUser(serverSessionInfo.user)
    if (!adminUser) throw httpError(401, 'unknown user')
    if (!adminUser.isAdmin) throw httpError(401, 'the "asAdmin" user is not a superadmin')
    serverSession = adminUser.sessions?.find(s => s.id === serverSessionInfo.session)
    if (!serverSession) {
      await logout(req, res)
      log.info('a user in asAdmin mode with a deleted session reference tried to prolongate a session', { code: 'sd.auth.keepalive.fail' })
      throw httpError(401, 'Session interrompue')
    }
  } else {
    if (serverSessionInfo.user !== user.id) {
      await logout(req, res)
      log.info('a user with another user\'s exchange token tried to prolongate a session', { code: 'sd.auth.keepalive.fail' })
      throw httpError(401, 'missing session information')
    }
    serverSession = user.sessions?.find(s => s.id === serverSessionInfo.session)
    if (!serverSession) {
      await logout(req, res)
      log.info('a user with a deleted session reference tried to prolongate a session', { code: 'sd.auth.keepalive.fail' })
      throw httpError(401, 'Session interrompue')
    }
  }

  // a copy of the exchange cookie in circulation (exchangeTokenCurrent): the session is destroyed
  // and its owner must authenticate again
  if (!exchangeTokenCurrent(serverSession, serverSessionInfo.jti)) {
    await logout(req, res)
    log.alert('an already used exchange token was presented, the session was destroyed', { code: 'sd.auth.keepalive.reuse' })
    // a copy of the session may have authorized oauth clients
    await revokeGrants({ sessionId: serverSession.id }, 'exchange token reused')
      .catch(err => log.error('failed to revoke the oauth grants of a reused session', { code: 'keepalive-revoke-grants', err }))
    throw httpError(401, 'Session interrompue')
  }
  // the previous token within the grace window: re-issued as is, without rotating
  const keepExchangeJti = serverSession.jti && serverSessionInfo.jti !== serverSession.jti ? serverSession.jti : undefined

  const site = await reqSite(req)
  const payload = getTokenPayload(user, site)
  // payload.isAdmin comes from the stored user (getTokenPayload), adminMode from the exchange token
  if (payload.isAdmin && serverSessionInfo.adminMode && !adminUser && !removeAdminMode) payload.adminMode = 1
  if (sessionState.user.rememberMe) payload.rememberMe = 1
  if (adminUser) {
    payload.asAdmin = { id: adminUser.id, name: adminUser.name }
    // the organization the superadmin switched from, as stored, kept only if they are still a member of it
    const claimedOrg = sessionState.user.asAdminOrg
    const asAdminOrg = claimedOrg && adminUser.organizations.find(o => o.id === claimedOrg.id && (o.department || null) === (claimedOrg.department || null))
    if (asAdminOrg) payload.asAdminOrg = asAdminOrg
    payload.name = user.name + ' (administration)'
    delete payload.isAdmin
  } else {
    if (!storage.readonly) {
      storage.updateLogged(sessionState.user.id).catch(async (err: any) => {
        log.error('error while updating logged date', { code: 'update-logged', err })
      })
    }
  }
  // serverSessionInfo.user, not sessionState.user.id: in asAdmin mode the server session
  // still belongs to the superadmin who opened it
  storage.updateUserSession(serverSessionInfo.user, serverSessionInfo.session, { lastKeepalive: new Date().toISOString(), ...lastIpInfo(req) })
    .catch(async (err: any) => {
      log.error('error while updating session info', { code: 'update-user-session', err })
    })
  let userOrg
  if (idTokenOrg) {
    userOrg = user.organizations.find(o => {
      if (o.id !== idTokenOrg) return false
      if (idTokenDep && decodeURIComponent(idTokenDep) !== o.department) return false
      if (idTokenRole && idTokenRole !== o.role) return false
      return true
    })
  }
  await setSessionCookies(req, res, reqSitePath(req), payload, serverSessionInfo.session, userOrg, { keepExchangeJti })

  log.info('a session was successfully prolongated', { code: 'sd.auth.keepalive.ok', ...sessionActorFields(user.id, payload.name, userOrg) })
}

// after validating auth (password, passwordless or oaut), we prepare a redirect to /token_callback
// this redirect is potentially on another domain, and it will do the actual set cookies with session tokens
export const prepareCallbackUrl = async (req: Request, payload: any, redirect?: string, userOrg?:(Pick<OrganizationMembership, 'id' | 'department'> & { role?: string }), orgStorage?: boolean, opts?: { emailed?: boolean, idpLogin?: string }) => {
  redirect = getDefaultLoginRedirect(reqSiteUrl(req), redirect)
  const redirectUrl = new URL(redirect)
  const redirectSite = await getRedirectSite(req, redirect)
  // redirect flows hand the token to the browser: it is single use (cbJti consumed by token_callback).
  // links sent by email stay reusable until expiry, mail scanners prefetch them
  const cbPayload = opts?.emailed ? payload : { ...payload, cbJti: nanoid(), ...(opts?.idpLogin ? { idpLogin: opts.idpLogin } : {}) }
  const token = await signToken({ ...cbPayload, temporary: true }, config.jwtDurations.initialToken)
  const redirectBase = redirectSite ? (redirectUrl.protocol + redirectSite.host + (redirectSite.path ?? '') + '/simple-directory') : config.publicUrl
  const tokenCallback = redirectBase + '/api/auth/token_callback'
  const tokenCallbackUrl = new URL(tokenCallback)
  tokenCallbackUrl.searchParams.set('id_token', token)
  if (redirect) tokenCallbackUrl.searchParams.set('redirect', redirect)
  if (userOrg) {
    tokenCallbackUrl.searchParams.set('id_token_org', userOrg.id)
    if (userOrg.department) tokenCallbackUrl.searchParams.set('id_token_dep', userOrg.department)
    if (config.multiRoles && userOrg.role) tokenCallbackUrl.searchParams.set('id_token_role', userOrg.role)
  }
  if (orgStorage) tokenCallbackUrl.searchParams.set('org_storage', 'true')
  return tokenCallbackUrl
}
