import config, { superadmin, jwtDurations } from '#config'
import mongo from '#mongo'
import { Router, type RequestHandler } from 'express'
import { reqUser, reqIp, reqSiteUrl, reqUserAuthenticated, session, httpError, reqSession, reqSessionAuthenticated, assertReqInternalSecret, reqSitePath } from '@data-fair/lib-express'
import bodyParser from 'body-parser'
import Cookies from 'cookies'
import Debug from 'debug'
import { sendMailI18n, postUserIdentityWebhook, getOidcProviderId, oauthGlobalProviders, initOidcProvider, getOAuthProviderById, getOAuthProviderByState, reqSite, reqAccountMainSite, getSiteByUrl, getSiteBaseUrl, getRedirectSite, check2FASession, is2FAValid, is2FARequired, cookie2FAName, getTokenPayload, prepareCallbackUrl, signToken, decodeToken, setSessionCookies, getDefaultUserOrg, logout, keepalive, logoutOAuthToken, readOAuthToken, writeOAuthToken, authProviderMemberInfo, patchCoreAuthUser, saml2ServiceProvider, initServerSession, getSamlProviderById, authProviderLoginCallback, getDefaultLoginRedirect, reqExchangeInfo } from '#services'
import type { OrganizationMembership } from '@data-fair/lib-express'
import type { SdStorage } from '../storages/interface.ts'
import type { ActionPayload, ServerSession, Site, User } from '#types'
import log, { withLogContext } from '@data-fair/lib-node/log.js'
import emailValidator from 'email-validator'
import { reqI18n, __, I18nHttpError } from '#i18n'
import limiter from '../utils/limiter.ts'
import storages from '#storages'
import { NhiExchangeError, consumeNhiLimits, refundNhiLimits, loadExchangeNhi, verifyExchangeAssertion, rejectDelay, updateNhiLogged } from '../nhis/exchange.ts'
import { sdClaims, signAccessToken } from '../oauth-server/access-token.ts'
import { grantedScope } from '../nhis/scopes.ts'

import { checkPassword, validatePassword, type Password } from '../utils/passwords.ts'
import { type OpenIDConnect } from '#types/site/index.ts'
import { publicGlobalProviders, publicSiteProviders } from './providers.ts'
import { type OAuthRelayState } from '../oauth/service.ts'
import { applyOidcPolicy, loadOidcDiscovery } from '../oauth/oidc.ts'
import type { OAuthProvider } from '../oauth/service.ts'
import { OidcValidationError, issuerParameterMatches } from '../oauth/oidc-jwt.ts'
import { type Saml2RelayState, getUserAttrs as getSamlUserAttrs } from '../saml2/service.ts'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { setLoginBinding, checkLoginBinding } from './login-binding.ts'
import { urlUnder } from '../utils/url-under.ts'
import { sameEmail } from '@sd/shared/same-email.ts'
import dayjs from 'dayjs'
import { userLogFields, unverifiedActorFields, type LogFields } from '../utils/log-fields.ts'

const debug = Debug('auth')

const router = Router()
export default router

// these routes accept url encoded form data so that they can be used from basic
// html forms
router.use(bodyParser.urlencoded({ limit: '100kb' }))

async function confirmLog (storage: SdStorage, user: User, serverSession: ServerSession) {
  if (!storage.readonly) {
    await storage.updateLogged(user.id)
    if (user.emailConfirmed === false) {
      await storage.confirmEmail(user.id)
      postUserIdentityWebhook(user)
    }
  }
}

const rejectCoreIdUser: RequestHandler = (req, res, next) => {
  if (reqUser(req)?.idp) throw httpError(403, 'This route is not available for users with a core identity provider')
  next()
}

// Authenticate a user based on his email address and password
router.post('/password', rejectCoreIdUser, async (req, res, next) => {
  const logFields: LogFields = {}

  if (!req.body || !req.body.email) return res.status(400).send(reqI18n(req).messages.errors.badEmail)
  req.body.email = req.body.email.trim()
  if (!emailValidator.validate(req.body.email)) return res.status(400).send(reqI18n(req).messages.errors.badEmail)
  if (!req.body.password) return res.status(400).send(reqI18n(req).messages.errors.badCredentials)

  const { body, query } = (await import('#doc/auth/post-password-req/index.ts')).returnValid(req, { name: 'req' })

  const returnError = async (error: string, errorCode: number) => {
    // prevent attacker from analyzing response time
    await new Promise(resolve => setTimeout(resolve, Math.round(Math.random() * 1000)))
    if (req.is('application/x-www-form-urlencoded')) {
      res.redirect(`${reqSiteUrl(req)}/simple-directory/login?error=${encodeURIComponent(error)}`)
    } else {
      res.status(errorCode).send(reqI18n(req).messages.errors[error] || error)
    }
  }

  if (!await limiter()(reqIp(req)) || !await limiter()(body.email.toLowerCase())) {
    log.warn(`rate limit error for /auth/password route ${body.email}`, { code: 'sd.auth.password.rate-limit', ...logFields })
    return returnError('rateLimitAuth', 429)
  }

  const orgId = body.org || query.org
  const depId = body.dep || query.dep
  let org, dep
  if (orgId && typeof orgId === 'string') {
    org = await storages.globalStorage.getOrganization(orgId)
    if (!org) {
      log.info(`a user failed to authenticate due to unknown org ${orgId}`, { code: 'sd.auth.password.fail', ...logFields })
      return returnError('badCredentials', 400)
    }
    if (depId) {
      dep = org.departments?.find(d => d.id === depId)
      if (!dep) {
        log.info(`a user failed to authenticate due to unknown dep ${orgId} / ${depId}`, { code: 'sd.auth.password.fail', ...logFields })
        return returnError('badCredentials', 400)
      }
    }
  }

  let storage = storages.globalStorage
  if (body.orgStorage && org) {
    storage = await storages.createOrgStorage(org) ?? storage
  }

  const site = await reqSite(req)

  if (config.adminCredentials?.password && sameEmail(config.adminCredentials.email, body.email)) {
    const validPassword = await checkPassword(body.password, config.adminCredentials.password as Password)
    if (validPassword) {
      const payload = getTokenPayload(superadmin, site)
      payload.adminMode = 1
      const callbackUrl = (await prepareCallbackUrl(req, payload, query.redirect)).href
      debug('Password based authentication of superadmin with password from config', callbackUrl)
      log.info('a user authenticated using the /auth/password route with special admin account', { code: 'sd.auth.admin-auth', ...logFields })
      return res.send(callbackUrl)
    } else {
      log.alert('a user failed to authenticate using the /auth/password route with special admin account', { code: 'sd.auth.password.admin-fail', ...logFields })
      return returnError('badCredentials', 400)
    }
  }

  let user = await storage.getUserByEmail(body.email, site)
  Object.assign(logFields, userLogFields(user))
  let userFromMainHost = false
  if (!user || user.emailConfirmed === false) {
    if (site) {
      user = await storage.getUserByEmail(body.email)
      userFromMainHost = true
    }
    if (!user) return returnError('badCredentials', 400)
  }
  // The schema description on `coreIdProvider` forbids any other authentication method for an
  // account it owns. patchCoreAuthUser strips local credentials at binding time; this guard is
  // defense-in-depth against residual `user.password` from older data or from a future code path
  // that forgets to clear it. Use the same `badCredentials` shape to avoid leaking which accounts
  // are bound to a core IdP.
  if (user.coreIdProvider) {
    log.info(`password login refused for a user bound to a core identity provider ${user.coreIdProvider.type}/${user.coreIdProvider.id}`, { code: 'sd.auth.password.core-idp', ...logFields })
    return returnError('badCredentials', 400)
  }
  if (storage.getPassword) {
    if (config.passwordUpdateInterval && (
      user.passwordUpdate?.force ||
      (user.passwordUpdate?.last && dayjs().subtract(config.passwordUpdateInterval[0], config.passwordUpdateInterval[1]).isAfter(dayjs(user.passwordUpdate.last)))
    )) {
      log.info(`a user failed to authenticate with an outdated password email=${body.email}`, { code: 'sd.auth.password.fail', ...logFields })
      return returnError('updatePassword', 400)
    }
    const storedPassword = await storage.getPassword(user.id)
    const validPassword = await checkPassword(body.password, storedPassword)
    if (!validPassword) {
      log.info(`a user failed to authenticate with a wrong password email=${body.email}`, { code: 'sd.auth.password.fail', ...logFields })
      return returnError('badCredentials', 400)
    }
    if (config.passwordValidateOnLogin) {
      const passwordValidationError = await validatePassword(req, body.password)
      if (passwordValidationError) {
        return returnError(passwordValidationError, 400)
      }
    }
  } else if (storage.checkPassword) {
    if (!await storage.checkPassword(user.id, body.password)) {
      log.info(`a user failed to authenticate with a wrong password email=${body.email}`, { code: 'sd.auth.password.fail', ...logFields })
      return returnError('badCredentials', 400)
    }
  } else {
    throw new Error('missing password verification implementation')
  }
  if (org && body.membersOnly && !user.organizations.find(o => o.id === org.id)) {
    log.info('a user failed to authenticate as they are not a member of targeted org', { code: 'sd.auth.password.fail', ...logFields })
    return returnError('badCredentials', 400)
  }

  // The password is right but the account was never confirmed: token_callback would refuse the
  // session with a misleading badCredentials. Tell the user what is missing and send a fresh
  // confirmation link (same link as the creation mail, see users/router.ts). Doing this only
  // after the password check keeps the account enumeration protection of the routes above.
  if (user.emailConfirmed === false) {
    const payload = { ...getTokenPayload(user, site), emailConfirmed: true }
    const linkUrl = await prepareCallbackUrl(req, payload, query.redirect, getDefaultUserOrg(user, site, orgId, depId), undefined, { emailed: true })
    await sendMailI18n('creation', reqI18n(req).messages, user.email, { link: linkUrl.href })
    log.info('a user with a valid password tried to authenticate before confirming their email, a new confirmation mail was sent', { code: 'sd.auth.password.unconfirmed', ...logFields })
    return returnError('emailNotConfirmed', 403)
  }

  if (userFromMainHost && site) {
    // A main-site user password-logged into a secondary site is offered to transfer their
    // account. This is a sensitive state change: it permanently detaches them from the main
    // site. Refuse the transfer for any user listed as an admin — otherwise a phishing link
    // pointing at an attacker-controlled secondary site could trick a superadmin into
    // locking themselves out of their admin status (cleanUser's `!host` guard would then
    // drop isAdmin on the transferred record).
    if (user.isAdmin) {
      log.alert(`admin ${user.email} attempted to change host to ${site.host} — refused`, { code: 'sd.auth.password.admin-change-host-blocked', ...logFields })
      return returnError('adminChangeHostBlocked', 403)
    }
    const payload: ActionPayload = {
      id: user.id,
      // user was resolved by storage.getUserByEmail just above, email is always defined here
      email: user.email,
      action: 'changeHost',
      host: site.host,
      path: site.path
    }
    const token = await signToken(payload, config.jwtDurations.initialToken)
    const changeHostUrl = new URL((site.host.startsWith('localhost') ? 'http://' : 'https://') + site.host + '/simple-directory/login')
    changeHostUrl.searchParams.set('action_token', token)
    if (query.redirect) changeHostUrl.searchParams.set('redirect', query.redirect)
    log.info('a user is suggested to switch to secondary host', { code: 'sd.auth.password.change-host', ...logFields })
    if (req.is('application/x-www-form-urlencoded')) {
      return res.redirect(changeHostUrl.href)
    } else {
      return res.send(changeHostUrl.href)
    }
  }

  const payload = getTokenPayload(user, site)
  if (body.adminMode) {
    // adminMode is main-site only (see auth/service.ts for the SSO equivalent). With
    // config.adminModeOnSites (default false) the storages grant isAdmin to a configured
    // superadmin on a secondary-site record, so payload.isAdmin already reflects the opt-in.
    if (site && !(config.adminModeOnSites && payload.isAdmin)) {
      log.alert('admin mode activation refused on non-main site session', { code: 'sd.auth.password.not-admin', ...logFields })
      return returnError('adminModeOnly', 403)
    }
    if (payload.isAdmin) payload.adminMode = 1
    else {
      log.alert('a unauthorized user tried to activate admin mode', { code: 'sd.auth.password.not-admin', ...logFields })
      return returnError('adminModeOnly', 403)
    }
  } else if (body.rememberMe) {
    payload.rememberMe = 1
  }
  // 2FA management
  const user2FA = await storage.get2FA(user.id)
  if (await is2FARequired(storage, user, user2FA)) {
    if (!body.adminMode && await check2FASession(req, user.id)) {
      // 2FA was already validated earlier and present in a cookie.
      // Entering adminMode always requires a fresh TOTP: the long-lived cookie must not
      // weaken the superadmin re-authentication (see docs/architecture/email-trust-and-site-isolation.md)
    } else if (body['2fa']) {
      if (!await is2FAValid(user2FA?.secret, body['2fa'].trim())) {
        // a token was sent but it is not an actual 2FA token, instead it is the special recovery token
        if (user2FA?.recovery) {
          const validRecovery = await checkPassword(body['2fa'].trim(), user2FA.recovery)
          if (validRecovery) {
            // the recovery token drops the whole 2FA configuration, the user will have to enrol again
            await storages.globalStorage.patchUser(user.id, { '2FA': null })
            log.info('a user tried to use a recovery token as a normal token', { code: 'sd.auth.password.fail', ...logFields })
            return returnError('2fa-missing', 403)
          }
        }
        log.info('a user tried to use a bad 2fa token', { code: 'sd.auth.password.fail', ...logFields })
        return returnError('2fa-bad-token', 403)
      } else {
        // 2FA token sent alongside email/password
        const cookies = new Cookies(req, res)
        const token = await signToken({ user: user.id }, config.jwtDurations['2FAToken'])
        const payload = decodeToken(token)
        const cookieOpts: Cookies.SetOption = { sameSite: 'lax', httpOnly: true }
        if (payload?.exp) cookieOpts.expires = new Date(payload.exp * 1000)
        cookies.set(cookie2FAName(user.id), token, cookieOpts)
      }
    } else {
      if (!user2FA || !user2FA.active) {
        log.info('a user tried to login without having configured 2fa', { code: 'sd.auth.password.fail', ...logFields })
        return returnError('2fa-missing', 403)
      } else {
        log.info('a user tried to login without 2fa', { code: 'sd.auth.password.fail', ...logFields })
        return returnError('2fa-required', 403)
      }
    }
  }

  // the SD login page sends offerAdminMode on normal logins: when the fully validated user
  // turns out to be a superadmin (and adminMode is permitted on this site) we propose
  // switching to adminMode before creating any auth session (no id_token / exchange-token
  // cookies are issued here — see login.vue step 'adminMode'). A 2FA validation cookie may
  // already have been set by the 2FA block above, exactly as on any successful 2FA login;
  // it is harmless because the adminMode accept path ignores it (fresh-TOTP rule). The
  // accept path is a new POST with adminMode=true that re-validates fully, TOTP included.
  if (body.offerAdminMode && !body.adminMode && payload.isAdmin && (!site || config.adminModeOnSites)) {
    log.info('a superadmin was offered admin mode at login', { code: 'sd.auth.password.admin-prompt', ...logFields })
    return res.send({ step: 'adminMode' })
  }

  log.info('a user successfully authenticated using password', { code: 'sd.auth.password.ok', ...logFields })
  // this is used by data-fair app integrated login
  if (req.is('application/x-www-form-urlencoded')) {
    // same rule as the callback url of the other mode (prepareCallbackUrl), before any session is created
    const redirect = getDefaultLoginRedirect(reqSiteUrl(req), query.redirect)
    await getRedirectSite(req, redirect)
    const serverSession = initServerSession(req)
    await storage.addUserSession(user.id, serverSession)
    await confirmLog(storage, user, serverSession)
    await setSessionCookies(req, res, reqSitePath(req), payload, serverSession.id, getDefaultUserOrg(user, site, orgId, depId))
    debug(`Password based authentication of user ${user.name}, form mode`)
    res.redirect(redirect)
  } else {
    const redirectSite = query.redirect ? (await getSiteByUrl(query.redirect)) : site
    const callbackUrl = (await prepareCallbackUrl(req, payload, query.redirect, getDefaultUserOrg(user, redirectSite, orgId, depId), body.orgStorage)).href
    debug(`Password based authentication of user ${user.name}, ajax mode`, callbackUrl)
    res.send(callbackUrl)
  }
})

// Exchange a JWT emitted by the provider bound to a non-human identity for a short-lived,
// non-refreshable session on this site. Loosely follows RFC 7523 (JWT bearer grant).
router.post('/nhi-token', async (req, res) => {
  if (!config.manageNhis) throw httpError(404, 'nhi support is not activated')
  const { body } = (await import('#doc/auth/post-nhi-token-req/index.ts')).returnValid(req, { name: 'req' })
  // reqIp throws when the reverse-proxy left no usable X-Forwarded-For; that happens here,
  // before any lookup, so a broken proxy chain rejects every caller identically (no oracle)
  // and the address controls below can never run without a client address
  const clientIp = reqIp(req)
  if (!await consumeNhiLimits(clientIp, body.client_id)) {
    log.warn('rate limit error for /auth/nhi-token route', { code: 'sd.auth.nhi.rate-limit' })
    throw httpError(429, reqI18n(req).messages.errors.rateLimitAuth)
  }
  const site = await reqSite(req)
  const siteUrl = reqSiteUrl(req)
  let user: User
  let exp: number
  try {
    user = await loadExchangeNhi(body.client_id, site, clientIp)
    exp = await verifyExchangeAssertion(user, body.assertion, siteUrl)
  } catch (err) {
    if (!(err instanceof NhiExchangeError)) throw err
    // uniform failure: same status/body whatever the cause, random delay against timing probes
    log.warn(`nhi token exchange failed: ${err.message}`, { code: 'sd.auth.nhi.fail' })
    await rejectDelay()
    throw httpError(401, 'invalid credentials')
  }
  const userOrg = user.organizations[0]
  const nowSec = Math.floor(Date.now() / 1000)
  // computed after the assertion is verified: the caller is authenticated, so a precise 400 is
  // not an oracle; it is not refunded to the rate limiter (a misconfigured client keeps counting)
  const scope = grantedScope(user.nhi!.scopes, body.scope)
  // same claim, same enforcement (lib-express Session.req) as an adminMode session's binding —
  // setSessionCookies only stamps boundIp for adminMode, which an NHI never has, so no conflict
  const boundIp = user.nhi!.ipBinding ? clientIp : undefined
  const payload = getTokenPayload(user, site)
  if (scope !== undefined) payload.scope = scope
  if (boundIp !== undefined) payload.boundIp = boundIp
  await setSessionCookies(req, res, reqSitePath(req), payload, 'nhi-session', userOrg, { skipExchangeToken: true, exp })
  // the response token is an RFC 9068 access token (typ at+jwt), the only kind of token the
  // services accept as a bearer; the cookie token above stays a session token
  const claims = sdClaims(user, { kind: 'api', site, siteUrl, audience: siteUrl }, { scope, boundIp })
  const accessToken = await signAccessToken({ ...claims, iss: siteUrl + '/simple-directory', sub: user.id, client_id: user.id, aud: siteUrl }, exp)
  updateNhiLogged(user)
  await refundNhiLimits(clientIp, body.client_id)
  log.info(`an NHI session was created for ${user.id}`, { code: 'sd.auth.nhi.ok' })
  res.set('Cache-Control', 'no-store')
  res.send({ access_token: accessToken, token_type: 'Bearer', expires_in: exp - nowSec, ...(scope !== undefined ? { scope } : {}) })
})

// Either find or create an user based on an email address then send a mail with a link and a token
// to check that this address belongs to the user.
router.post('/passwordless', rejectCoreIdUser, async (req, res, next) => {
  const logFields: LogFields = {}

  if (!config.passwordless) return res.status(400).send(reqI18n(req).messages.errors.noPasswordless)
  if (!req.body || !req.body.email) return res.status(400).send(reqI18n(req).messages.errors.badEmail)
  req.body.email = req.body.email.trim()
  if (!emailValidator.validate(req.body.email)) return res.status(400).send(reqI18n(req).messages.errors.badEmail)

  const { body, query } = (await import('#doc/auth/post-passwordless-req/index.ts')).returnValid(req, { name: 'req' })

  if (!await limiter()(reqIp(req))) {
    log.warn(`rate limit error for /auth/passwordless route ${body.email}`, { code: 'sd.auth.passwordless.rate-limit', ...logFields })
    return res.status(429).send(reqI18n(req).messages.errors.rateLimitAuth)
  }

  let org
  if (body.org) {
    org = await storages.globalStorage.getOrganization(body.org)
    if (!org) {
      log.info(`a passwordless authentication failed due to unknown org ${body.org}`, { code: 'sd.auth.passwordless.fail', ...logFields })
      return res.status(404).send(reqI18n(req).messages.errors.orgaUnknown)
    }
  }

  let storage = storages.globalStorage
  if (body.orgStorage && org) {
    storage = await storages.createOrgStorage(org) ?? storage
  }
  const site = await reqSite(req)
  const user = await storage.getUserByEmail(body.email, site)
  Object.assign(logFields, userLogFields(user))

  let redirect = getDefaultLoginRedirect(reqSiteUrl(req), query.redirect)
  try {
    await getRedirectSite(req, redirect)
  } catch (err) {
    log.alert(`a passwordless redirect to ${redirect} was rejected as off-site`, { code: 'sd.auth.passwordless.redirect-rejected', ...logFields })
    redirect = getDefaultLoginRedirect(reqSiteUrl(req))
  }
  const redirectUrl = new URL(redirect)

  // No 404 here so we don't disclose information about existence of the user
  if (!user || user.emailConfirmed === false) {
    await sendMailI18n('noCreation', reqI18n(req).messages, body.email, { link: redirect, host: redirectUrl.host, origin: redirectUrl.origin })
    log.info(`a passwordless authentication failed because of missing user and a warning mail was sent ${req.body.email}`, { code: 'sd.auth.passwordless.no-user', ...logFields })
    return res.status(204).send()
  }
  // A user bound to a core identity provider may not authenticate via the magic-link path.
  // Same enumeration-resistant 204 as for missing users — but no email is sent (a "noCreation"
  // mail to a real account would itself be informative).
  if (user.coreIdProvider) {
    log.info(`passwordless authentication refused for a user bound to a core identity provider ${user.coreIdProvider.type}/${user.coreIdProvider.id}`, { code: 'sd.auth.passwordless.core-idp', ...logFields })
    return res.status(204).send()
  }

  if (org && body.membersOnly && !user.organizations.find(o => o.id === org.id)) {
    if (!org) {
      log.info(`a passwordless authentication failed due to unknown org ${body.org}`, { code: 'sd.auth.passwordless.fail', ...logFields })
      return res.status(404).send(reqI18n(req).messages.errors.orgaUnknown)
    }
  }

  const payload = getTokenPayload(user, site)
  if (req.body.rememberMe) payload.rememberMe = 1

  // passwordless is not compatible with 2FA for now
  if (await is2FARequired(storage, user, await storage.get2FA(user.id))) {
    log.info('a passwordless authentication failed due to incompatibility with 2fa', { code: 'sd.auth.passwordless.fail', ...logFields })
    return res.status(400).send(reqI18n(req).messages.errors.passwordless2FA)
  }

  const redirectSite = query.redirect ? (await getSiteByUrl(query.redirect)) : site
  const linkUrl = await prepareCallbackUrl(req, payload, query.redirect, getDefaultUserOrg(user, redirectSite, body.org, body.dep), body.orgStorage, { emailed: true })

  debug(`Passwordless authentication of user ${user.name}`)
  await sendMailI18n('login', reqI18n(req).messages, user.email, { link: linkUrl.href, host: linkUrl.host, origin: linkUrl.origin })
  log.info('a user successfully sent a authentication email', { code: 'sd.auth.passwordless.ok', ...logFields })
  res.status(204).send()
})

// use current session and redirect to a secondary site
router.post('/site_redirect', async (req, res, next) => {
  const loggedUser = reqUserAuthenticated(req)
  // the other site would open a plain session of the account switched to
  if (loggedUser.asAdmin) throw httpError(403, 'This functionality is not available in asAdmin mode')
  const storage = storages.globalStorage
  const user = await storage.getUserByEmail(loggedUser.email, await reqSite(req))
  if (!user) return res.status(404).send('user not found')
  if (!req.body.redirect) return res.status(400).send()
  const site = await getSiteByUrl(req.body.redirect)
  if (!site) return res.status(404).send('site not found')
  const payload = getTokenPayload(user, site)
  if (loggedUser.adminMode) payload.adminMode = 1
  const callbackUrl = (await prepareCallbackUrl(req, payload, req.body.redirect, getDefaultUserOrg(user, site, req.body.org, req.body.dep))).href
  debug(`Redirect auth of user ${user.name} to site ${site.host}`, callbackUrl)

  log.info('a authenticated user is redirected to secondary site with session', { code: 'sd.auth.redirect-site' })
  res.send(callbackUrl)
})

router.get('/token_callback', async (req, res, next) => {
  const logFields: LogFields = {}

  const { query } = (await import('#doc/auth/post-token-callback-req/index.ts')).returnValid(req, { name: 'req' })

  const redirectError = (error: string) => {
    log.info(`a token callback failed with error ${error}`, { code: 'sd.auth.callback.fail', ...logFields })
    res.redirect(`${reqSiteUrl(req)}/simple-directory/login?error=${encodeURIComponent(error)}`)
  }

  if (!query.id_token) return redirectError('missingToken')
  let decoded
  try {
    decoded = await session.verifyToken(query.id_token)
  } catch (err) {
    return redirectError('invalidToken')
  }

  // only the temporary tokens of prepareCallbackUrl may start a session here, not a session
  // id_token or an emailed action token (changePassword, changeHost) signed with the same key
  if (decoded.temporary !== true || decoded.action) return redirectError('invalidToken')

  // redirect flows: the temporary token is single use (emailed links carry no cbJti and stay reusable)
  // a second opening creates no session, see below
  let reused = false
  if (decoded.cbJti) {
    try {
      await mongo.usedCallbackTokens.insertOne({ _id: decoded.cbJti, usedAt: new Date(), expiresAt: new Date(decoded.exp * 1000) })
    } catch (err: any) {
      if (err.code !== 11000) throw err
      reused = true
    }
  }

  let org
  if (query.id_token_org) {
    org = await storages.globalStorage.getOrganization(query.id_token_org)
    if (!org) return redirectError('orgaUnknown')
  }
  let storage = storages.globalStorage
  if (query.org_storage && org) {
    storage = await storages.createOrgStorage(org) ?? storage
  }
  const user = await storage.getUser(decoded.id)
  Object.assign(logFields, userLogFields(user))

  if (!user || (decoded.emailConfirmed !== true && user.emailConfirmed === false)) {
    return redirectError('badCredentials')
  }
  // an NHI session must never be renewed or widened through a token fed back here (cf nhi-token)
  if (user.nhi) throw httpError(403, 'forbidden for non-human identities')

  let reboundRedirect = getDefaultLoginRedirect(reqSiteUrl(req), query.redirect)
  try {
    await getRedirectSite(req, reboundRedirect)
  } catch (err) {
    log.alert(`a token_callback redirect to ${reboundRedirect} was rejected as off-site`, { code: 'sd.auth.callback.redirect-rejected', ...logFields })
    reboundRedirect = getDefaultLoginRedirect(reqSiteUrl(req))
  }

  // some corporate security proxies fetch the url before (or after) the browser: the first opening
  // made the session, the other one must not end on an error page. With the session of this user it
  // goes on to the redirect, without it to the login form (the work of the flow, an accepted invitation
  // for example, is already done)
  if (reused) {
    if (reqUser(req)?.id === user.id) {
      log.info('a token_callback url was opened again with the session it created', { code: 'sd.auth.callback.reuse-same-session', ...logFields })
      return res.redirect(reboundRedirect)
    }
    log.warn('a token_callback url was opened twice, the second use is sent to the login form', { code: 'sd.auth.callback.reuse', ...logFields })
    const loginUrl = new URL(`${reqSiteUrl(req)}/simple-directory/login`)
    loginUrl.searchParams.set('email', user.email)
    if (query.id_token_org) loginUrl.searchParams.set('id_token_org', query.id_token_org)
    if (query.id_token_dep) loginUrl.searchParams.set('id_token_dep', query.id_token_dep)
    loginUrl.searchParams.set('redirect', reboundRedirect)
    return res.redirect(loginUrl.href)
  }

  const site = await reqSite(req)
  const payload = getTokenPayload(user, site)
  if (decoded.rememberMe) payload.rememberMe = 1
  if (decoded.adminMode && payload.isAdmin) payload.adminMode = 1

  const serverSession = initServerSession(req)
  if (decoded.idpLogin) {
    // the id_token is moved (not copied) from the relay state, a replayed token_callback finds nothing
    const idpState = await mongo.oauthRelayStates.findOneAndUpdate({ _id: decoded.idpLogin, idToken: { $exists: true } }, { $unset: { idToken: '' } })
    if (idpState?.idToken && idpState.idpProviderId) {
      serverSession.idp = { providerId: idpState.idpProviderId, idToken: idpState.idToken, ...(idpState.idpSite ? { site: idpState.idpSite } : {}) }
    }
  }
  await storage.addUserSession(user.id, serverSession)

  await confirmLog(storage, user, serverSession)
  await setSessionCookies(req, res, reqSitePath(req), payload, serverSession.id, getDefaultUserOrg(user, site, query.id_token_org, query.id_token_dep, query.id_token_role))

  log.info('a session was initialized after successful auth', { code: 'sd.auth.callback.ok', ...logFields })

  // we just confirmed the user email after creation, he might want to create an organization
  if (decoded.emailConfirmed && config.quotas.defaultMaxCreatedOrgs !== 0 && !org && !reboundRedirect.startsWith(`${reqSiteUrl(req) + '/simple-directory'}/login`)) {
    const redirectUrl = new URL(`${reqSiteUrl(req) + '/simple-directory'}/login`)
    redirectUrl.searchParams.set('step', 'createOrga')
    redirectUrl.searchParams.set('redirect', reboundRedirect)
    debug('redirect to createOrga step', redirectUrl.href)
    res.redirect(redirectUrl.href)
  } else if (user.plannedDeletion) {
    const redirectUrl = new URL(`${reqSiteUrl(req) + '/simple-directory'}/login`)
    redirectUrl.searchParams.set('step', 'plannedDeletion')
    redirectUrl.searchParams.set('redirect', reboundRedirect)
    debug('redirect to plannedDeletion step', redirectUrl.href)
    res.redirect(redirectUrl.href)
  } else {
    res.redirect(reboundRedirect)
  }
})

// Used to extend an older but still valid token from a user
// TODO: deprecate this whole route, replaced by simpler /keepalive
/* router.post('/exchange', async (req, res, next) => {
  const logFields: LogFields = {}

  const idToken = ((req.cookies && req.cookies.id_token) || (req.headers && req.headers.authorization && req.headers.authorization.split(' ').pop()) || req.query.id_token) as string | undefined
  if (!idToken) {
    return res.status(401).send('No id_token cookie provided')
  }
  let decoded
  try {
    decoded = await session.verifyToken(idToken)
  } catch (err) {
    log.info('a user tried to prolongate a session with invalid token', { code: 'sd.auth.exchange.fail', ...logFields })
    return res.status(401).send('Invalid id_token')
  }

  // User may have new organizations since last renew
  const storage = storages.globalStorage
  const user = await storage.getUser(decoded.id)
  Object.assign(logFields, userLogFields(user))

  if (!user) {
    log.info('a deleted user tried to prolongate a session', { code: 'sd.auth.exchange.fail', ...logFields })
    return res.status(401).send('User does not exist anymore')
  }
  const payload = getTokenPayload(user, site)
  if (decoded.adminMode && req.query.noAdmin !== 'true') payload.adminMode = 1
  if (decoded.asAdmin) {
    payload.asAdmin = decoded.asAdmin
    payload.name = decoded.name
    delete payload.isAdmin
  } else {
    if (!storage.readonly) {
      await storage.updateLogged(decoded.id)
      if (user.emailConfirmed === false) {
        log.info('a email was confirmed for the first time', { code: 'sd.auth.exchange.fail', ...logFields })
        await storage.confirmEmail(decoded.id)
        postUserIdentityWebhook(user)
      }
    }
  }
  if (decoded.rememberMe) payload.rememberMe = 1
  const token = await signToken(payload, config.jwtDurations.exchangedToken)

  log.info('a session token was successfully exchanged for a new one', { code: 'sd.auth.exchange.ok', ...logFields })

  debug(`Exchange session token for user ${user.name}`)

  // TODO: sending token in response is deprecated and will be removed ?
  res.set('Deprecation', 'true')
  res.send(token)
}) */

// the session middleware only decoded the id_token on this route (onlyDecode): no actor in the log
// context until keepalive has verified the session
router.post('/keepalive', (req, res, next) => withLogContext(unverifiedActorFields(reqSession(req)), next), async (req, res, next) => {
  // session.init was configured so that on this route we only decode the token not validate it
  const session = reqSessionAuthenticated(req)
  const loggedUser = session.user
  // the session of this route is decoded (cf session-only-decode): its user id must be a string
  if (typeof loggedUser.id !== 'string') throw httpError(401)
  const storage = await storages.getSessionStorage(session)

  // prevent breaking sessions when ldap storage cache is filling up
  if (storage.initializing) return res.status(204).send()

  let user = await storage.getUser(loggedUser.id)
  if (!user) throw httpError(404)

  // in coreIdProvider mode always refresh the token on keepalive to ensure that we are synced
  // with the provider (user exists, has role, etc)
  const coreIdProvider = user.coreIdProvider
  if (coreIdProvider?.type === 'oauth' || coreIdProvider?.type === 'oidc') {
    let provider
    // authSite is the site that actually hosts the core-id provider (and therefore
    // the site key under which the oauth token was stored at login). It equals the
    // current site for same-site sessions, but on a secondary `onlyOtherSite` it
    // resolves to the backing site. For global providers it stays undefined (site: null).
    let authSite: Site | undefined
    const site = await reqSite(req)
    if (site?.authMode === 'onlyBackOffice' || !site?.authMode) {
      provider = oauthGlobalProviders().find(p => p.id === coreIdProvider.id)
    } else {
      authSite = site
      if (site.authMode === 'onlyOtherSite' && site.authOnlyOtherSite) {
        authSite = await getSiteByUrl('https://' + site.authOnlyOtherSite) ?? site
      }
      const providerInfo = authSite.authProviders?.find(p => p.type === 'oidc' && getOidcProviderId(p.discovery) === coreIdProvider.id) as OpenIDConnect | undefined
      provider = providerInfo && await initOidcProvider(providerInfo, `https://${authSite.host}${authSite.path ?? ''}/simple-directory`)
    }
    if (!provider) {
      await logout(req, res)
      log.info(`a user failed to prolongate a session because the core identity provider ${coreIdProvider.id} is not exposed by the current site`, { code: 'sd.auth.keepalive.no-provider' })
      return res.status(401).send('unknown core identity provider')
    }
    const oauthToken = (await readOAuthToken(user, provider, authSite?._id))

    if (!oauthToken) {
      await logout(req, res)
      log.info(`a user failed to prolongate a session because no oauth token is stored for core identity provider ${provider.id} on site ${authSite?._id ?? 'main'}`, { code: 'sd.auth.keepalive.no-token' })
      return res.status(401).send('no session token for the core identity provider')
    }
    if (oauthToken.loggedOut) {
      await logout(req, res)
      log.info(`a user failed to prolongate a session because the oauth token for core identity provider ${provider.id} is flagged as logged out`, { code: 'sd.auth.keepalive.logged-out' })
      return res.status(401).send('user logged out from the core identity provider')
    }
    const tokenJson = oauthToken.token

    try {
      const refreshedToken = await provider.refreshToken(tokenJson)

      if (refreshedToken) {
        const { newToken, offlineRefreshToken } = refreshedToken
        // a strict provider whose id_token fails validation throws here, like any other refresh failure.
        // No log fields: a non strict provider does not raise an alert at each keepalive (only at login)
        const idTokenClaims = provider.validateIdToken && newToken.id_token ? await provider.validateIdToken(newToken.id_token) : undefined
        const userInfo = await provider.userInfo(newToken.access_token, newToken.id_token, undefined, idTokenClaims)
        const memberInfos = await authProviderMemberInfo(await reqSite(req), provider, userInfo)
        user = await patchCoreAuthUser(provider, user, userInfo, memberInfos)
        // a refreshed id_token may omit the sid: keep the one of the login for the back-channel logout
        const sessionClaims = { sid: idTokenClaims?.sid ?? oauthToken.sid, sub: idTokenClaims?.sub ?? oauthToken.sub }
        await writeOAuthToken(user, provider, newToken, offlineRefreshToken, undefined, authSite?._id, sessionClaims)
        log.info(`a user refreshed their info from their core identity provider ${provider.id}`, { code: 'sd.auth.keepalive.oauth-refresh-ok' })
      }
    } catch (err: any) {
      await logout(req, res)
      log.warn(`a user failed to refresh their info from their core identity provider ${provider.id}`, { code: 'sd.auth.keepalive.oauth-refresh-ko', err })
      // TODO: can we be confident enough in this to actually delete the user ? or maybe flag it as disabled so that it is removed from listings ?
      return res.status(401).send('failed to extend the session with the core identity provider')
    }
  }

  debug(`Exchange session token for user ${loggedUser.name}`)
  await keepalive(req, res, user)

  res.status(204).send()
})

router.delete('/', async (req, res) => {
  const { endSessionUrl } = await logout(req, res, { endSession: true })
  log.info('a session was deleted', { code: 'sd.auth.session-delete' })
  // lib-vue redirects the browser to the end session url of the identity provider
  if (endSessionUrl) res.status(200).send({ endSessionUrl })
  else res.status(204).send()
})

// post logout redirect uri of the RP-initiated logout: the provider session is over, back to the site
router.get('/oidc-logout-callback', (req, res) => {
  res.redirect(reqSiteUrl(req) + '/')
})

// Send an email to confirm user identity before authorizing an action
router.post('/action', async (req, res, next) => {
  const logFields: LogFields = {}

  if (!req.body || !req.body.email) return res.status(400).send(reqI18n(req).messages.errors.badEmail)
  req.body.email = req.body.email.trim()
  if (!emailValidator.validate(req.body.email)) return res.status(400).send(reqI18n(req).messages.errors.badEmail)

  const { body } = (await import('#doc/auth/post-action-req/index.ts')).returnValid(req, { name: 'req' })

  if (!await limiter()(reqIp(req))) {
    log.warn('rate limit error for /action route', { code: 'sd.auth.action.rate-limit', ...logFields })
    return res.status(429).send(reqI18n(req).messages.errors.rateLimitAuth)
  }

  const storage = storages.globalStorage
  const site = await reqSite(req)
  // Account-main is where user records actually live for this request's site
  // (operator back-office, an `isAccountMain` sibling, or the site itself for standalone).
  const accountMainSite = await reqAccountMainSite(req)
  let user = await storage.getUserByEmail(body.email, accountMainSite)
  Object.assign(logFields, userLogFields(user))
  let action = body.action as ActionPayload['action']
  // the link carries the action token: it stays on the simple-directory pages of the current site
  const defaultTarget = `${reqSiteUrl(req)}/simple-directory/login`
  const requestedTarget = body.target && urlUnder(body.target, `${reqSiteUrl(req)}/simple-directory`) ? body.target : defaultTarget
  let linkTarget = requestedTarget
  let redirectAfter: string | undefined

  if (user && site && accountMainSite?._id !== site._id) {
    // User is renewing their password from a non-standalone secondary site: their record
    // lives at the account-main, not on the current site. Retarget the email link to the
    // account-main login so the token is consumed there, and carry a redirect back to the
    // original site for after the renewal.
    const accountMainUrl = accountMainSite ? getSiteBaseUrl(accountMainSite) : config.publicUrl
    linkTarget = `${accountMainUrl}/simple-directory/login`
    redirectAfter = requestedTarget
  } else if (!user && site && (site.isAccountMain || site.authMode === 'onlyLocal')) {
    // Standalone secondary site: user isn't there but has a main-site record → offer a
    // changeHost so the record can be transferred onto this now-standalone site.
    user = await storage.getUserByEmail(body.email)
    if (user) action = 'changeHost'
  }

  // No 404 here so we don't disclose information about existence of the user
  if (!user || user.emailConfirmed === false) {
    const linkUrl = new URL(requestedTarget)
    await sendMailI18n('noCreation', reqI18n(req).messages, body.email, { link: requestedTarget, host: linkUrl.host, origin: linkUrl.origin })
    log.info(`an action ${action} failed because of missing user and a warning mail was sent ${body.email}`, { code: 'sd.auth.action.fail', ...logFields })
    return res.status(204).send()
  }
  const payload: ActionPayload = {
    id: user.id,
    // user was resolved by storage.getUserByEmail just above, email is always defined here
    email: user.email,
    action
  }
  if (action === 'changeHost' && site) {
    payload.host = site.host
    payload.path = site.path
  }
  if (action === 'changePassword' && redirectAfter) {
    payload.redirect = redirectAfter
  }
  const token = await signToken(payload, config.jwtDurations.initialToken)
  const linkUrl = new URL(linkTarget)
  linkUrl.searchParams.set('action_token', token)

  await sendMailI18n('action', reqI18n(req).messages, user.email, { link: linkUrl.href, host: linkUrl.host, origin: linkUrl.origin })
  log.info(`an action email ${action} was sent`, { code: 'sd.auth.action.ok', ...logFields })
  res.status(204).send()
})

router.delete('/adminmode', async (req, res, next) => {
  const user = reqUserAuthenticated(req)
  if (!user.adminMode) throw httpError(403, 'This route is only available in admin mode')
  await keepalive(req, res, undefined, true)

  res.status(204).send()
})

// create a session as a user but from a super admin session
router.post('/asadmin', async (req, res, next) => {
  if (!config.asAdmin) throw httpError(400, 'asAdmin functionality is disabled')
  const loggedUser = reqUserAuthenticated(req)
  const session = reqSession(req)
  const storage = storages.globalStorage
  const user = await storage.getUser(req.body.id)
  const site = await reqSite(req)
  // superadmins only, site admins are deliberately not allowed to impersonate the accounts of their site
  if (!loggedUser.adminMode) throw httpError(403, 'This functionality is for admins only')
  if (!user) return res.status(404).send('User does not exist')
  if (user.nhi) throw httpError(403, 'impersonating a non-human identity is not allowed')
  const payload = getTokenPayload(user, site)
  payload.name += ' (administration)'
  payload.asAdmin = { id: loggedUser.id, name: loggedUser.name }
  payload.asAdminOrg = session.organization
  delete payload.isAdmin
  debug(`Exchange session token for user ${user.name} from an admin session`)
  await setSessionCookies(req, res, reqSitePath(req), payload, null, getDefaultUserOrg(user, site))

  log.info('a session was created as a user from an admin session', { code: 'sd.auth.asadmin.ok' })

  res.status(204).send()
})

router.delete('/asadmin', async (req, res, next) => {
  const loggedUser = reqUserAuthenticated(req)
  if (!loggedUser.asAdmin) throw httpError(403, 'This functionality is for admins only')
  // the switch is undone in the server session that made it, recorded in its verified exchange token
  const exchangeInfo = await reqExchangeInfo(req)
  if (!exchangeInfo || exchangeInfo.asAdmin !== loggedUser.id || exchangeInfo.user !== loggedUser.asAdmin.id) {
    log.info('a user in asAdmin mode with a session that was not switched to this account tried to leave it', { code: 'sd.auth.asadmin.fail' })
    throw httpError(401, 'missing session information')
  }
  const storage = storages.globalStorage
  const user = await storage.getUser(exchangeInfo.user)
  if (!user) return res.status(401).send('User does not exist anymore')
  const site = await reqSite(req)
  const payload = getTokenPayload(user, site)
  if (payload.isAdmin && exchangeInfo.adminMode) payload.adminMode = 1
  debug(`Exchange session token for user ${user.name} from an asAdmin session`)
  const asAdminOrg = loggedUser.asAdminOrg && user.organizations.find(o => o.id === loggedUser.asAdminOrg?.id && (o.department || null) === (loggedUser.asAdminOrg?.department || null))
  await setSessionCookies(req, res, reqSitePath(req), payload, null, asAdminOrg ?? getDefaultUserOrg(user, site))

  log.info('a session as a user from an admin session was terminated', { code: 'sd.auth.asadmin.done' })

  res.status(204).send()
})

router.get('/me', (req, res) => {
  if (!reqUser(req)) return res.status(404).send()
  else res.send(reqUser(req))
})

router.get('/my-session', (req, res) => {
  res.send(reqSession(req))
})

router.get('/providers', async (req, res) => {
  const site = await reqSite(req)
  res.send(site ? await publicSiteProviders(site) : await publicGlobalProviders())
})

// OAUTH
const debugOAuth = Debug('oauth')
const debugOAuthTokens = Debug('oauth-tokens')

const oauthLogin: RequestHandler<{ oauthId: string }> = async (req, res, next) => {
  const provider = await getOAuthProviderById(req, req.params.oauthId)
  if (!provider) {
    log.info('a user tried to login with an unknown oauth provider', { code: 'sd.auth.oauth.fail' })
    return res.redirect(`${reqSiteUrl(req) + '/simple-directory'}/login?error=unknownOAuthProvider`)
  }
  const relayState: OAuthRelayState = {
    _id: randomUUID(),
    createdAt: new Date(),
    providerState: provider.state,
    redirect: getDefaultLoginRedirect(reqSiteUrl(req), req.query.redirect as string).replace('?id_token=', ''),
    org: req.query.org as string,
    dep: req.query.dep as string,
    invitToken: req.query.invit_token as string,
    // adminMode via SSO trusts the IdP's own MFA; prompt=login forces a fresh IdP authentication
    adminMode: !!(req.query.adminMode as string)
  }
  if (provider.oidc) relayState.nonce = randomBytes(32).toString('base64url')
  relayState.codeVerifier = randomBytes(32).toString('base64url')
  const codeChallenge = createHash('sha256').update(relayState.codeVerifier).digest('base64url')
  // the callback is a top level GET navigation from the provider: lax cookies are sent
  relayState.bindingHash = setLoginBinding(req, res, relayState._id, 'lax')
  await mongo.oauthRelayStates.insertOne(relayState)
  const authorizationUri = provider.authorizationUri(relayState._id, req.query.email as string, provider.coreIdProvider, relayState.adminMode, relayState.nonce, codeChallenge)
  debugOAuth('login authorizationUri', authorizationUri)
  log.info('a user was redirected to a oauth provider', { code: 'sd.auth.oauth.redirect' })
  res.redirect(authorizationUri)
}

router.get('/oauth/:oauthId/login', oauthLogin)
router.get('/oidc/:oauthId/login', oauthLogin)

const oauthCallback: RequestHandler = async (req, res, next) => {
  const logFields: LogFields = {}
  debugOAuth('oauth login callback')

  if (!req.query.state) {
    log.warn('oauth callback without state', { code: 'sd.auth.oauth.fail' })
    throw new Error('Bad OAuth state')
  }
  const relayState = await mongo.oauthRelayStates.findOne({ _id: req.query.state as string })
  if (!relayState) return res.status(404).send('Unknown relay state')
  const { providerState, redirect, org, dep, invitToken, adminMode, nonce, codeVerifier, bindingHash } = relayState
  const redirectError = (error: string) => {
    res.redirect(`${reqSiteUrl(req)}/simple-directory/login?error=${encodeURIComponent(error)}`)
  }
  // a refused login logs one line, with the reason
  const refuse = (message: string, fields: Record<string, any>, error = 'badIDPResponse') => {
    log.warn(message, { code: 'sd.auth.oauth.fail', ...fields })
    redirectError(error)
  }
  const returnError = (error: string, errorCode: number) => {
    log.info(`a user failed to authenticate with oauth due to ${error}`, { code: 'sd.auth.oauth.fail' })
    debugOAuth('login return error', error, errorCode)
    redirectError(error)
  }

  const provider = await getOAuthProviderByState(req, providerState)
  if (!provider) return res.status(404).send('Unknown OAuth provider')
  if (req.params.oauthId && req.params.oauthId !== provider.id) return res.status(404).send('Wrong OAuth provider id')

  // the binding is checked before the relay state is consumed: whoever learns the state from the authorize URL
  // must not be able to burn the login of the browser that started it
  if (!bindingHash || !checkLoginBinding(req, res, relayState._id, bindingHash)) {
    return refuse('oauth callback from a browser that did not start the login', { providerId: provider.id, reason: 'binding-cookie' })
  }

  // a relay state is single use, the atomic update also protects against concurrent replays
  const consumed = await mongo.oauthRelayStates.findOneAndUpdate(
    { _id: relayState._id, usedAt: { $exists: false } },
    { $set: { usedAt: new Date() } }
  )
  if (!consumed) {
    return refuse('oauth callback with a relay state that was already used', { providerId: provider.id, reason: 'relay-state-used' })
  }

  if (req.query.error) {
    return refuse('oauth callback with an error from the provider', { providerId: provider.id, error: String(req.query.error), errorDescription: req.query.error_description ? String(req.query.error_description) : undefined }, 'badIDPQuery')
  }

  let token, offlineRefreshToken, authInfo
  let idTokenClaims: Record<string, any> | undefined
  try {
    // RFC 9207: the authorization server identifies itself in the response
    if (provider.oidc) {
      const iss = req.query.iss as string | undefined
      if (iss !== undefined ? !provider.issuer || !issuerParameterMatches(provider.issuer, iss) : provider.issParameterSupported) {
        applyOidcPolicy(provider, new OidcValidationError('iss', 'missing or mismatching iss parameter in the authorization response'), logFields)
      }
    }

    ;({ token, offlineRefreshToken } = await provider.getToken(req.query.code as string, codeVerifier))
    debugOAuthTokens('full oauth token', token)
    // every OIDC relay state carries the nonce set by oauthLogin, validateIdToken compares it with the id_token
    if (provider.validateIdToken) {
      // the id_token is mandatory in the authorization code flow of an OIDC provider
      if (token.id_token) idTokenClaims = await provider.validateIdToken(token.id_token as string, nonce, logFields)
      else applyOidcPolicy(provider, new OidcValidationError('malformed', 'missing id_token in the token response'), logFields)
    }
    authInfo = await provider.userInfo(token.access_token, token.id_token, logFields, idTokenClaims)
  } catch (err) {
    if (!(err instanceof OidcValidationError)) throw err
    return refuse(`oauth callback refused, ${err.message}`, { providerId: provider.id, reason: 'oidc-validation', check: err.check })
  }

  if (!authInfo.user.email) {
    log.warn('email attribute not fetched from oauth', { code: 'sd.auth.oauth.fail', providerId: provider.id })
    throw new Error('missing email in the user attributes')
  }
  debugOAuth('Got user info from oauth', provider.id, authInfo)

  try {
    // RP-initiated logout: the id_token waits on the relay state until token_callback moves it to the server session
    let idpLogin: string | undefined
    if (provider.rpInitiatedLogout && provider.endSessionEndpoint && token.id_token) {
      await mongo.oauthRelayStates.updateOne({ _id: relayState._id }, { $set: { idToken: token.id_token as string, idpProviderId: provider.id, idpSite: (await reqSite(req))?._id } })
      idpLogin = relayState._id
    }
    const [callbackUrl, user] = await authProviderLoginCallback(req, invitToken, authInfo, logFields, provider, redirect, org, dep, adminMode, idpLogin)
    if (provider.coreIdProvider) {
      const callbackSite = await reqSite(req)
      await writeOAuthToken(user, provider, token, offlineRefreshToken, undefined, callbackSite?._id, idTokenClaims)
    }
    res.redirect(callbackUrl)
  } catch (err : any) {
    // the login page shows the message in the language of the request
    return returnError(err instanceof I18nHttpError ? __(req, err.key, err.params) : err.message as string, err.code || 500)
  }
}

// kept for retro-compatibility
router.get('/oauth/:oauthId/callback', oauthCallback)
router.get('/oauth-callback', oauthCallback)

// OIDC Back-Channel Logout 1.0: the provider is found by the (still unverified) iss of the logout token, then the
// token is verified against its keys. The response never tells why a token was refused.
const oauthLogoutCallback: RequestHandler = async (req, res, next) => {
  const logoutToken = req.body?.logout_token
  // a single body for every refusal
  const refuse = () => res.status(400).send('invalid logout_token')
  if (!logoutToken || typeof logoutToken !== 'string') return refuse()
  const decoded = decodeToken(logoutToken)
  if (!decoded || typeof decoded.iss !== 'string') return refuse()

  // the providers of the site come first: for an issuer declared at both levels the policy of the site applies.
  // Only the provider whose discovery issuer matches the unverified iss is initialised: a broken provider of
  // the site must not fail the request.
  const site = await reqSite(req)
  let provider: OAuthProvider | undefined
  for (const providerInfo of site?.authProviders ?? []) {
    if (providerInfo.type !== 'oidc') continue
    try {
      const { issuer } = await loadOidcDiscovery(providerInfo)
      if (typeof issuer === 'string' && issuerParameterMatches(issuer, decoded.iss)) {
        provider = await initOidcProvider(providerInfo, reqSiteUrl(req) + '/simple-directory')
        break
      }
    } catch (err) {
      log.warn('failed to load an OIDC provider of the site while looking for a back-channel logout issuer', { code: 'sd.auth.oauth.logout-provider-ko', providerId: getOidcProviderId(providerInfo.discovery), err })
    }
  }
  provider ??= oauthGlobalProviders().find(p => p.oidc && p.issuer && p.validateLogoutToken && issuerParameterMatches(p.issuer, decoded.iss as string))
  if (!provider?.validateLogoutToken) return refuse()
  // the oauth tokens are stored under the site of the login: the site hosting the provider, null for a root provider
  const tokenSite = provider.trusted ? null : (site?._id ?? null)

  let claims: { sid?: string, sub?: string }
  try {
    claims = await provider.validateLogoutToken(logoutToken, {})
  } catch (err) {
    if (!(err instanceof OidcValidationError)) throw err
    log.warn(`back-channel logout refused for provider ${provider.id}, check ${err.check}`, { code: 'sd.auth.oauth.fail', providerId: provider.id, reason: 'logout-token', check: err.check })
    return refuse()
  }
  await logoutOAuthToken({ providerId: provider.id, site: tokenSite, ...claims })
  res.status(204).send()
}

router.get('/oauth-logout', oauthLogoutCallback)
router.post('/oauth-logout', oauthLogoutCallback)

// SAML 2
const debugSAML = Debug('saml')

// expose metadata to declare ourselves to identity provider
router.get('/saml2-metadata.xml', async (req, res) => {
  res.type('application/xml')
  res.send((await saml2ServiceProvider(await reqSite(req))).getMetadata())
})

// starts login
router.get('/saml2/:providerId/login', async (req, res) => {
  debugSAML('login request', req.params.providerId)
  const provider = await getSamlProviderById(req, req.params.providerId)
  if (!provider) {
    log.info('a user tried to login with an unknown saml provider', { code: 'sd.auth.saml.fail' })
    return res.redirect(`${reqSiteUrl(req) + '/simple-directory'}/login?error=unknownSAMLProvider`)
  }

  // relay_state is used to remember some information about the login attempt
  const relayState: Saml2RelayState = {
    _id: randomUUID(),
    createdAt: new Date(),
    redirect: getDefaultLoginRedirect(reqSiteUrl(req), req.query.redirect as string).replace('?id_token=', ''),
    org: req.query.org as string,
    dep: req.query.dep as string,
    invitToken: (req.query.invit_token || '') as string,
    // adminMode via SSO trusts the IdP's own MFA; ForceAuthn forces a fresh IdP authentication
    adminMode: !!(req.query.adminMode as string),
    providerId: req.params.providerId
  }
  // the assertion is a cross site POST from the IdP: a Lax cookie would not be sent with it
  relayState.bindingHash = setLoginBinding(req, res, relayState._id, config.publicUrl.startsWith('https://') ? 'none' : 'lax')
  await mongo.saml2RelayStates.insertOne(relayState)
  // relay state should be a request level parameter but it is not in current version of samlify
  // cf https://github.com/tngan/samlify/issues/163
  const sp = await saml2ServiceProvider(await reqSite(req))
  sp.entitySetting.relayState = relayState._id

  // TODO: apply nameid parameter ? { nameid: req.query.email }
  // adminMode must not reuse an existing IdP session, so the AuthnRequest carries
  // ForceAuthn="true" (the OIDC equivalent is prompt=login, see oauthLogin above)
  const { context: loginRequestURL } = sp.createLoginRequest(provider.idp, 'redirect',
    relayState.adminMode ? { forceAuthn: true } : {})

  const parsedURL = new URL(loginRequestURL)
  if (typeof req.query.email === 'string') parsedURL.searchParams.append('login_hint', req.query.email)
  debugSAML('redirect', parsedURL.href)
  log.info('a user was redirected to a saml provider', { code: 'sd.auth.saml.redirect' })
  res.redirect(parsedURL.href)
})

// login confirm by IDP
router.post('/saml2-assert', async (req, res) => {
  const logFields: LogFields = {}
  if (!req.body.RelayState) throw httpError(400, 'missing body.RelayState')
  const relayState = await mongo.saml2RelayStates.findOne({ _id: req.body.RelayState })
  if (!relayState) return res.status(404).send('unknown relay state')
  const { redirect, org, dep, invitToken, adminMode, providerId } = relayState

  const provider = await getSamlProviderById(req, providerId)
  if (!provider) return res.status(404).send('unknown saml2 provider ' + providerId)

  const refuse = (message: string, reason: string) => {
    log.warn(message, { code: 'sd.auth.saml.fail', providerId, reason })
    res.redirect(`${reqSiteUrl(req)}/simple-directory/login?error=badIDPResponse`)
  }
  // the binding is checked before the relay state is consumed, so that a third party cannot burn the login
  if (!relayState.bindingHash || !checkLoginBinding(req, res, relayState._id, relayState.bindingHash)) {
    return refuse('saml assertion from a browser that did not start the login', 'binding-cookie')
  }
  const consumed = await mongo.saml2RelayStates.findOneAndUpdate(
    { _id: relayState._id, usedAt: { $exists: false } },
    { $set: { usedAt: new Date() } }
  )
  if (!consumed) return refuse('saml assertion with a relay state that was already used', 'relay-state-used')

  const sp = await saml2ServiceProvider(await reqSite(req))

  debugSAML('saml2 assert full body', req.body)
  const samlResponse = await sp.parseLoginResponse(provider.idp, 'post', req)
  debugSAML('login success', JSON.stringify(samlResponse.extract, null, 2))

  const returnError = (error: string, errorCode: number) => {
    log.info(`a user failed to authenticate with saml due to ${error}`, { code: 'sd.auth.saml.fail' })
    debugSAML('login return error', error, errorCode)
    res.redirect(`${reqSiteUrl(req)}/simple-directory/login?error=${encodeURIComponent(error)}`)
  }

  const userAttrs = getSamlUserAttrs(samlResponse.extract.attributes)
  const authInfo = {
    data: samlResponse.extract.attributes,
    user: userAttrs
  }

  try {
    const [callbackUrl] = await authProviderLoginCallback(req, invitToken, authInfo, logFields, provider, redirect, org, dep, !!adminMode)
    res.redirect(callbackUrl)
  } catch (err : any) {
    // the login page shows the message in the language of the request
    return returnError(err instanceof I18nHttpError ? __(req, err.key, err.params) : err.message as string, err.code || 500)
  }
})

// logout not implemented
router.get('/saml2-logout', (req, res) => {
  log.warn('SAML GET logout not yet implemented', { code: 'sd.auth.saml.logout-unimplemented' })
  res.send()
})
router.post('/saml2-logout', (req, res) => {
  log.warn('SAML POST logout not yet implemented', { code: 'sd.auth.saml.logout-unimplemented' })
  res.send()
})

// starts logout
/* router.get('/saml2/:providerId/logout', () => {
  var options = {
    name_id: name_id,
    session_index: session_index
  };

  sp.create_logout_request_url(idp, options, function(err, logout_url) {
    if (err != null)
      return res.send(500);
    res.redirect(logout_url);async
  });
}) */

router.post('/pseudo', async (req, res) => {
  if (!config.secretKeys.pseudoSession) throw httpError(400, 'pseudoSession functionality is disabled')
  assertReqInternalSecret(req, config.secretKeys.pseudoSession)

  const { type, id, role, exp: reqExp, organization, department } = req.body
  if (!type || !id) return res.status(400).send('Missing type or id in request body')

  const storage = storages.globalStorage

  if (type === 'user') {
    const user = await storage.getUser(id)
    if (!user) return res.status(404).send('User not found')

    const nowSec = Math.floor(Date.now() / 1000)
    if (reqExp !== undefined && (!Number.isInteger(reqExp) || reqExp <= nowSec)) throw httpError(400, 'exp must be a future timestamp in seconds')
    // an NHI session is always bounded, by the expiry of the token the caller acts for
    if (user.nhi && reqExp === undefined) throw httpError(400, 'exp is required for a non-human identity')
    if (organization !== undefined && typeof organization !== 'string') throw httpError(400, 'organization must be a string')
    if (department !== undefined && typeof department !== 'string') throw httpError(400, 'department must be a string')

    if (department && !organization) throw httpError(400, 'department requires organization')

    let userOrg: OrganizationMembership | undefined
    if (organization) {
      // exact membership: the root one when no department is given, never another department of the organization
      userOrg = user.organizations.find(o => o.id === organization && (o.department ?? undefined) === department)
      if (!userOrg) throw httpError(400, 'the user is not a member of this organization')
    } else if (user.nhi) {
      // an NHI belongs to a single organization, so its active account is the default one
      // no site: this is an internal call, the secret holder has no host to resolve one from
      userOrg = getDefaultUserOrg(user, undefined)
      if (!userOrg) throw httpError(400, 'the non-human identity has no organization')
    }

    // never copy the scopes of an NHI: the payload comes from getTokenPayload without them
    const payload = getTokenPayload(user) as any
    payload.pseudoSession = true

    if (reqExp !== undefined) {
      // bounded like the NHI exchange: no server session is stored
      const exp = Math.min(reqExp, nowSec + jwtDurations.idToken)
      await setSessionCookies(req, res, '', payload, 'pseudo-session', userOrg, { skipExchangeToken: true, exp })
      res.send({ user: { id: user.id, email: user.email, name: user.name }, pseudoSession: true, exp })
    } else {
      const serverSession = initServerSession(req)
      await storage.addUserSession(user.id, serverSession)
      await setSessionCookies(req, res, '', payload, serverSession.id, userOrg, { skipExchangeToken: true })
      res.send({ user: { id: user.id, email: user.email, name: user.name }, pseudoSession: true })
    }
  } else if (type === 'organization') {
    const org = await storage.getOrganization(id)
    if (!org) return res.status(404).send('Organization not found')

    const pseudoUser = {
      id: `pseudo:org:${id}`,
      email: `org+${id}@pseudo.local`,
      name: `Organization: ${org.name}`,
      organizations: [{
        id: org.id,
        name: org.name,
        role: role || 'admin',
        department: undefined,
        departmentName: undefined
      }]
    }

    const payload = getTokenPayload(pseudoUser) as any
    payload.pseudoSession = true

    const serverSession = initServerSession(req)
    await storage.addUserSession(pseudoUser.id, serverSession)

    await setSessionCookies(req, res, '', payload, serverSession.id, pseudoUser.organizations[0], { skipExchangeToken: true })

    res.send({ organization: { id: org.id, name: org.name, role: role || 'admin' }, pseudoSession: true })
  } else {
    return res.status(400).send('Invalid type, must be "user" or "organization"')
  }
})
