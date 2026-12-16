import { type Organization, type UserWritable, type Site } from '#types'
import { Router, type RequestHandler } from 'express'
import config from '#config'
import { reqSessionAuthenticated, mongoPagination, mongoSort, session, reqSiteUrl, reqSession, reqUser, httpError } from '@data-fair/lib-express'
import { assertNotNhiSession } from '../nhis/service.ts'
import log from '@data-fair/lib-node/log.js'
import { nanoid } from 'nanoid'
import eventsQueue from '@data-fair/lib-node/events-queue.js'
import { reqI18n, __all, __date } from '#i18n'
import storages from '#storages'
import mongo from '#mongo'
import emailValidator from 'email-validator'
import type { FindUsersParams } from '../storages/interface.ts'
import oauthGrants from '../oauth-server/grants-router.ts'
import { revokeGrants } from '../oauth-server/grants.ts'
import { isSiteAdminOf, isSiteAdminOfUser } from '../utils/site-admin.ts'
import { validatePassword, hashPassword, unshortenInvit, reqSite, deleteIdentityWebhook, sendMailI18n, getOrgLimits, setNbMembersLimit, setNbMembersLimits, deleteIdentityLimits, getTokenPayload, getDefaultUserOrg, prepareCallbackUrl, postUserIdentityWebhook, keepalive, signToken, getRedirectSite, checkPassword, getSiteByUrl, getSiteByHost, getSiteBaseUrl, getDefaultLoginRedirect } from '#services'
import { orgLogFields, userLogFields, type LogFields } from '../utils/log-fields.ts'
import { sameEmail } from '@sd/shared/same-email.ts'
import { exposedUser } from './expose.ts'
import { stringify as csvStringify } from 'csv-stringify/sync'

const router = Router()

const rejectCoreIdUser: RequestHandler<{ userId: string }> = (req, res, next) => {
  const session = reqSession(req)
  if (session.user?.idp) throw httpError(403, 'This route is not available for users with a core identity provider')
  next()
}

// Get the list of users
router.get('', async (req, res, next) => {
  const session = reqSession(req)
  const user = session.user

  // Only service admins can request to see all field. Other users only see id/name
  // Site admins get the same partial view of the accounts of their site as superadmins,
  // so they are resolved before the list mode, which would otherwise hide every account from them
  // the export needs the same privilege as the full view
  const csv = req.query.format === 'csv'
  const allFields = req.query.allFields === 'true' || csv
  // site admins are restricted to the accounts of the current site, without their sessions (ips, locations)
  const siteAdminList = allFields && !user?.adminMode &&
    await isSiteAdminOf(req, { host: req.query.host as string | undefined, path: req.query.path as string | undefined })
  if (allFields && !user?.adminMode && !siteAdminList) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)

  if (!siteAdminList) {
    const listMode = config.listUsersMode || config.listEntitiesMode
    if (listMode === 'authenticated' && !user) return res.send({ results: [], count: 0 })
    if (listMode === 'admin' && !user?.adminMode) return res.send({ results: [], count: 0 })
  }

  const params: FindUsersParams = { ...mongoPagination(req.query), sort: mongoSort(req.query.sort) }
  if (!allFields) params.select = ['id', 'name']

  if (typeof req.query.host === 'string') params.host = req.query.host
  if (typeof req.query.path === 'string') params.path = req.query.path
  // a site at the root of its host must not list the accounts of the sites under a path of the same host
  if (siteAdminList && !params.path) params.path = null
  if (typeof req.query.id === 'string') params.ids = req.query.id.split(',')
  else if (typeof req.query.ids === 'string') params.ids = req.query.ids.split(',')
  if (typeof req.query.email === 'string') params.emails = req.query.email.split(',')
  if (typeof req.query.q === 'string') params.q = req.query.q

  const users = await storages.globalStorage.findUsers(params)
  if (siteAdminList) {
    for (const u of users.results) delete u.sessions
  }

  if (siteAdminList) {
    log.info(`a site admin read the list of users of the site ${params.host}${params.path ?? ''}`, { code: 'sd.site-admin.list-users' })
  } else {
    log.info('list users', { code: 'sd.list-users' })
  }

  if (csv) {
    res.setHeader('content-disposition', 'attachment; filename="users.csv"')
    const rows = users.results.map(u => ({
      name: u.name,
      email: u.email,
      organizations: (u.organizations ?? []).map(o => o.name + (o.department ? ' / ' + (o.departmentName || o.department) : '') + ` (${o.role})`).join(', '),
      created: u.created?.date,
      logged: u.logged
    }))
    res.send(csvStringify(rows, {
      header: true,
      columns: ['name', 'email', 'organizations', 'created', 'logged'],
      // for better excel support
      bom: true,
      delimiter: ';'
    }))
    return
  }

  res.json({ ...users, results: users.results.map(exposedUser) })
})

// TODO: block when onlyCreateInvited is true ?
router.post('', async (req, res, next) => {
  assertNotNhiSession(req)
  const logFields: LogFields = {}

  if (!req.body || !req.body.email) return res.status(400).send(reqI18n(req).messages.errors.badEmail)
  req.body.email = req.body.email.trim()
  if (!emailValidator.validate(req.body.email)) return res.status(400).send(reqI18n(req).messages.errors.badEmail)

  const { body, query } = (await import('#doc/users/post-req/index.ts')).returnValid(req, { name: 'req' })

  // anonymous-action token gate: anonymous callers must hold a /auth/anonymous-action token
  // (notBefore delay traps instant-POST bots; per-IP limiter on the issuing endpoint caps abuse rate).
  // Authenticated callers are exempt — they're already rate-gated elsewhere and have an audit trail.
  if (!reqUser(req)) {
    if (!body.token) {
      log.warn('anonymous POST /api/users without anonymous-action token', { code: 'sd.user.create.missing-token', ...logFields })
      return res.status(401).send(reqI18n(req).messages.errors.missingToken)
    }
    try {
      await session.verifyToken(body.token)
    } catch (err: any) {
      if (err.name === 'NotBeforeError') {
        log.alert('POST /api/users with premature anonymous-action token', { code: 'sd.user.create.bot-suspected', ...logFields })
        return res.status(429).send(reqI18n(req).messages.errors.rateLimitAuth)
      }
      log.warn(`POST /api/users with invalid anonymous-action token: ${err.name}`, { code: 'sd.user.create.invalid-token', ...logFields })
      return res.status(401).send(reqI18n(req).messages.errors.invalidToken)
    }
  }

  const storage = storages.globalStorage

  // used to create a user and accept a member invitation at the same time
  // if the invitation is not valid, better not to proceed with the user creation
  let invit
  let orga: Organization | undefined
  if (query.invit_token) {
    try {
      invit = unshortenInvit(await session.verifyToken(query.invit_token))
    } catch (err: any) {
      return res.status(400).send(err.name === 'TokenExpiredError' ? reqI18n(req).messages.errors.expiredInvitationToken : reqI18n(req).messages.errors.invalidInvitationToken)
    }
    orga = await storage.getOrganization(invit.id)
    if (!orga) return res.status(400).send(reqI18n(req).messages.errors.orgaUnknown)
    Object.assign(logFields, orgLogFields(orga))
    if (!sameEmail(invit.email, body.email)) return res.status(400).send(reqI18n(req).messages.errors.badEmail)
  } else if (config.onlyCreateInvited) {
    return res.status(400).send('users can only be created from an invitation')
  }

  // create user
  const newUser: UserWritable = {
    email: body.email,
    id: nanoid(),
    firstName: body.firstName,
    lastName: body.lastName,
    emailConfirmed: false,
    organizations: []
  }
  const site = await reqSite(req)
  if (site) {
    if (['onlyBackOffice', 'onlyOtherSite', undefined].includes(site.authMode)) {
      throw httpError(400, 'Cannot create a user on a secondary site')
    }
    newUser.host = site.host
    if (site.path) newUser.path = site.path
  }

  if (invit) {
    newUser.emailConfirmed = true
    newUser.defaultOrg = invit.id
    const dep = invit.departments?.length ? invit.departments[0] : invit.department
    if (dep) newUser.defaultDep = dep
    newUser.ignorePersonalAccount = true
  }

  // password is optional as we support passwordless auth
  if (body.password) {
    const passwordValidationError = await validatePassword(req, req.body.password)
    if (passwordValidationError) {
      return res.status(400).send(passwordValidationError)
    }
    newUser.password = await hashPassword(body.password)
    newUser.passwordUpdate = { last: new Date().toISOString() }
  }

  const user = await storages.globalStorage.getUserByEmail(body.email, await reqSite(req))

  // email is already taken, send a conflict email
  let link = getDefaultLoginRedirect(reqSiteUrl(req), query.redirect)
  try {
    await getRedirectSite(req, link)
  } catch (err) {
    log.alert(`a user creation redirect to ${link} was rejected as off-site`, { code: 'sd.user.create.redirect-rejected', ...logFields })
    link = getDefaultLoginRedirect(reqSiteUrl(req))
  }
  if (user && user.emailConfirmed !== false) {
    const linkUrl = new URL(link)
    await sendMailI18n('conflict', reqI18n(req).messages, body.email, { host: linkUrl.host, origin: linkUrl.origin })
    return res.status(204).send()
  }

  // the user was invited in alwaysAcceptInvitations mode, but the membership was revoked
  if (invit && config.alwaysAcceptInvitation && (!user || !user.organizations.find(o => o.id === orga?.id))) {
    return res.status(400).send(reqI18n(req).messages.errors.invalidInvitationToken)
  }

  // Re-create a user that was never validated.. first clean temporary user
  if (user && user.emailConfirmed === false) {
    Object.assign(logFields, userLogFields(user))
    if (user.organizations && invit) {
      // This user was created empty from an invitation in 'alwaysAcceptInvitations' mode
      newUser.id = user.id
      newUser.organizations = user.organizations
    } else {
      log.info('temp user was deleted/recreated', { code: 'sd.user.del-temp-user', ...logFields })
      await storage.deleteUser(user.id)
      // it was created from an invitation in alwaysAcceptInvitation mode, the recreated user below has no membership
      await setNbMembersLimits(user.organizations.map(o => o.id))
    }
  }

  const linkSite = await getRedirectSite(req, link)
  const createdUser = await storage.createUser(newUser, undefined, linkSite)
  log.info('user was created', { code: 'sd.user.create', ...logFields })
  if (site) {
    eventsQueue.pushEvent({
      sender: { ...site.owner, role: 'admin' },
      topic: { key: 'simple-directory:user-created:' + site._id },
      title: (invit && !config.alwaysAcceptInvitation && orga)
        ? __all('notifications.userCreatedOrg', { host: site.host, name: createdUser.name, email: createdUser.email, orgName: orga.name })
        : __all('notifications.userCreated', { host: site.host, name: createdUser.name, email: createdUser.email })
    })
  }

  if (invit && !config.alwaysAcceptInvitation && orga) {
    const limits = await getOrgLimits(orga)
    if (limits.store_nb_members.limit > 0 && limits.store_nb_members.consumption >= limits.store_nb_members.limit) {
      return res.status(400).send(reqI18n(req).messages.errors.maxNbMembers)
    }
    log.info('user accepted an invitation', { code: 'sd.user.accept-invite', ...logFields })
    const invitDepartments = invit.departments || (invit.department ? [invit.department] : [])
    const invitDepartmentNames = []
    if (invitDepartments.length > 0) {
      for (const deptId of invitDepartments) {
        const dept = orga.departments?.find(d => d.id === deptId)
        if (!dept) return res.status(404).send('unknown department: ' + deptId)
        invitDepartmentNames.push(dept?.name)
        await storage.addMember(orga, createdUser, invit.role, deptId)
      }
    } else {
      await storage.addMember(orga, createdUser, invit.role, undefined)
    }
    const invitTargetLabel = orga.name + (invitDepartmentNames.length ? ` (${invitDepartmentNames.join(', ')})` : '')
    eventsQueue.pushEvent({
      sender: { type: 'organization', id: orga.id, name: orga.name, role: 'admin', department: invitDepartments[0] },
      topic: { key: 'simple-directory:invitation-accepted' },
      title: __all('notifications.acceptedInvitation', { name: createdUser.name, email: createdUser.email, orgName: invitTargetLabel })
    })
    await setNbMembersLimit(orga.id)
  }

  if (invit) {
    // no need to confirm email if the user already comes from an invitation link
    // we already created the user with emailConfirmed=true
    const payload = getTokenPayload(createdUser, site)
    const redirectSite = query.redirect ? (await getSiteByUrl(query.redirect)) : site
    const linkUrl = await prepareCallbackUrl(req, payload, query.redirect, getDefaultUserOrg(createdUser, redirectSite, invit && invit.id, invit && (invit.departments?.length ? invit.departments[0] : invit.department), invit && invit.role))
    return res.send(linkUrl)
  } else {
    // prepare same link and payload as for a passwordless authentication
    // the user will be validated and authenticated at the same time by the token_callback route
    const payload = { ...getTokenPayload(createdUser, site), emailConfirmed: true }
    const redirectSite = query.redirect ? (await getSiteByUrl(query.redirect)) : site
    const linkUrl = await prepareCallbackUrl(req, payload, query.redirect, getDefaultUserOrg(createdUser, redirectSite, query.org, query.dep), undefined, { emailed: true })
    await sendMailI18n('creation', reqI18n(req).messages, body.email, { link: linkUrl.href })
    // this route doesn't return any info to its caller to prevent giving any indication of existing accounts, etc
    return res.status(204).send()
  }
})

router.get('/:userId', async (req, res, next) => {
  const session = reqSessionAuthenticated(req)
  if (!session.user?.adminMode && session.user.id !== req.params.userId) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)
  let storage = storages.globalStorage
  if (session.user.id === req.params.userId) {
    storage = await storages.getSessionStorage(session)
  }
  const user = await storage.getUser(req.params.userId)
  if (!user) return res.status(404).send()
  res.json(exposedUser(user))
})

// Update some parts of a user as himself
const adminKeys = ['maxCreatedOrgs', 'email', '2FA']
const coreIDPKeys = ['defaultOrg', 'defaultDep', 'ignorePersonalAccount', 'plannedDeletion']
router.patch('/:userId', async (req, res, next) => {
  assertNotNhiSession(req)

  const session = reqSessionAuthenticated(req)
  const user = await storages.globalStorage.getUser(req.params.userId)
  let siteAdminPatch = false
  if (!session.user?.adminMode && session.user.id !== req.params.userId) {
    // site admins can only reset the 2FA of the accounts of their site
    const keys = Object.keys(req.body ?? {})
    const is2FAReset = keys.length === 1 && keys[0] === '2FA' && req.body['2FA'] === null
    if (!is2FAReset || !await isSiteAdminOfUser(req, user)) {
      throw httpError(403, reqI18n(req).messages.errors.permissionDenied)
    }
    siteAdminPatch = true
  }

  const { body: patch } = (await import('#doc/users/patch-req/index.ts')).returnValid(req, { name: 'req' })

  const adminKey = Object.keys(req.body).find(key => adminKeys.includes(key))
  if (adminKey && !session.user?.adminMode && !siteAdminPatch) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)

  if (user?.coreIdProvider && Object.keys(req.body).find(key => !coreIDPKeys.includes(key))) {
    throw httpError(403, 'Invalid patch for user with a core identity provider')
  }

  if (patch.plannedDeletion) {
    if (config.userSelfDelete) {
      if (!session.user?.adminMode && session.user.id !== req.params.userId) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)
    } else {
      if (!session.user?.adminMode) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)
    }
  }

  const patchedUser = await storages.globalStorage.patchUser(req.params.userId, patch, session.user)

  if (patchedUser.name !== user?.name) {
    postUserIdentityWebhook(patchedUser)
  }

  if (siteAdminPatch) log.info(`site admin reset the 2FA of user ${patchedUser.name} (${patchedUser.id})`, { code: 'sd.site-admin.user.drop-2fa' })
  else log.info(`user was patched ${patchedUser.name} (${patchedUser.id})`, { code: 'sd.user.patch' })

  // the address of a non-human identity is synthetic
  if (patch.plannedDeletion && !patchedUser.nhi) {
    // the owner of the account logs in on its site, a superadmin plans the deletion from the main site
    const loginSiteUrl = patchedUser.host ? getSiteBaseUrl({ host: patchedUser.host, path: patchedUser.path }) : reqSiteUrl(req)
    await sendMailI18n('plannedDeletion', reqI18n(req).messages, patchedUser.email, {
      link: loginSiteUrl + '/simple-directory/login?email=' + encodeURIComponent(patchedUser.email),
      user: patchedUser.name,
      plannedDeletion: __date(req, patch.plannedDeletion).format('L'),
      cause: ''
    })
  }

  await mongo.limits.updateOne({ type: 'user', id: patchedUser.id }, { $set: { name: patchedUser.name } })

  // update session info
  await keepalive(req, res)

  res.send(exposedUser(patchedUser))
})

router.delete('/:userId/plannedDeletion', async (req, res, next) => {
  assertNotNhiSession(req)
  const session = reqSessionAuthenticated(req)

  let siteAdmin = false
  if (!session.user?.adminMode && session.user.id !== req.params.userId) {
    if (!await isSiteAdminOfUser(req, await storages.globalStorage.getUser(req.params.userId))) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)
    siteAdmin = true
  }
  const patch = { plannedDeletion: null }

  await storages.globalStorage.patchUser(req.params.userId, patch, session.user)

  // update session info
  await keepalive(req, res)

  if (siteAdmin) log.info(`site admin cancelled the planned deletion of user ${req.params.userId}`, { code: 'sd.site-admin.user.cancel-deletion' })
  else log.info('user cancelled their planned deletion', { code: 'sd.user.cancelDeletion' })

  res.status(204).send()
})

router.delete('/:userId', async (req, res, next) => {
  assertNotNhiSession(req)
  const session = reqSessionAuthenticated(req)

  // read the memberships before deleting, they are the only way back to the impacted organizations
  const deletedUser = await storages.globalStorage.getUser(req.params.userId)

  const siteAdmin = !session.user?.adminMode && session.user.id !== req.params.userId && await isSiteAdminOfUser(req, deletedUser)
  if (siteAdmin) {
    // ok, site admins can delete the accounts of their site
  } else if (config.userSelfDelete) {
    if (!session.user?.adminMode && session.user.id !== req.params.userId) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)
  } else {
    if (!session.user?.adminMode) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)
  }

  await storages.globalStorage.deleteUser(req.params.userId)

  if (siteAdmin) log.info(`site admin deleted user ${deletedUser?.name} (${req.params.userId})`, { code: 'sd.site-admin.user.del' })
  else log.info(`user was deleted ${req.params.userId}`, { code: 'sd.user.del' })

  await setNbMembersLimits((deletedUser?.organizations ?? []).map(o => o.id))

  await deleteIdentityLimits('user', req.params.userId)
  deleteIdentityWebhook('user', req.params.userId)
  res.status(204).send()
})

// Change password of a user using an action token sent in a mail
router.post('/:userId/password', rejectCoreIdUser, async (req, res, next) => {
  const { body, query } = (await import('#doc/users/post-password-req/index.ts')).returnValid(req, { name: 'req' })

  let decoded
  try {
    decoded = await session.verifyToken(query.action_token)
  } catch (err) {
    return res.status(401).send(reqI18n(req).messages.errors.invalidToken)
  }
  if (decoded.id !== req.params.userId) return res.status(401).send('wrong user id in token')
  if (decoded.action !== 'changePassword') return res.status(401).send('wrong action for this token')
  const passwordValidationError = await validatePassword(req, body.password)
  if (passwordValidationError) return res.status(400).send(passwordValidationError)

  const storage = storages.globalStorage
  let samePassword = false
  if (storage.getPassword) {
    const storedPassword = await storage.getPassword(req.params.userId)
    samePassword = await checkPassword(body.password, storedPassword)
  } else if (storage.checkPassword) {
    samePassword = await storage.checkPassword(req.params.userId, body.password)
  }

  if (samePassword) return res.status(400).send(reqI18n(req).messages.errors.samePassword)

  const newStoredPassword = await hashPassword(body.password)

  await storage.patchUser(req.params.userId, { password: newStoredPassword, 'passwordUpdate.last': new Date().toISOString(), 'passwordUpdate.force': null })

  log.info(`user changed password ${req.params.userId}`, { code: 'sd.user.change-password' })

  res.status(204).send()
})

// Change host of a user using an action token sent in a mail
router.post('/:userId/host', rejectCoreIdUser, async (req, res, next) => {
  const { body, query } = (await import('#doc/users/post-host-req/index.ts')).returnValid(req, { name: 'req' })

  const storage = storages.globalStorage
  let decoded
  try {
    decoded = await session.verifyToken(query.action_token)
  } catch (err) {
    return res.status(401).send(reqI18n(req).messages.errors.invalidToken)
  }
  if (decoded.id !== req.params.userId) return res.status(401).send('wrong user id in token')
  if (decoded.action !== 'changeHost') return res.status(401).send('wrong action for this token')
  // The target host/path are bound into the action token; if the body tries to override them,
  // refuse — and always take the target from the signed token, never from the request body.
  if (!decoded.host) {
    log.alert(`change-host token without bound host for user ${req.params.userId}`, { code: 'sd.user.change-host.unbound' })
    return res.status(401).send('unbound token')
  }
  if (body.host !== decoded.host) {
    log.alert(`change-host token host mismatch for user ${req.params.userId}`, { code: 'sd.user.change-host.mismatch' })
    return res.status(401).send('host mismatch')
  }
  const patch: any = { host: decoded.host, oauth: null, oidc: null, saml2: null }
  if (decoded.path) patch.path = decoded.path
  await storage.patchUser(req.params.userId, patch)

  log.info(`user changed host ${req.params.userId}`, { code: 'sd.user.change-host' })

  if (storage.getPassword) {
    const storedPassword = await storage.getPassword(decoded.id)
    if (!storedPassword) {
      const payload = {
        id: decoded.id,
        email: decoded.email,
        action: 'changePassword'
      }
      const token = await signToken(payload, config.jwtDurations.initialToken)
      return res.send(token)
    }
  }

  res.status(204).send()
})

// Transfer a user from one site to another, as a superadmin operation.
// host drives admin rights and site isolation (see
// docs/architecture/email-trust-and-site-isolation.md), so this is gated by adminMode, refuses to
// move a superadmin in any direction, and refuses an email collision on the target site. An empty
// body (or empty host) moves the user back to the main site.
router.post('/:userId/transfer', async (req, res, next) => {
  const session = reqSessionAuthenticated(req)
  if (!session.user?.adminMode) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)

  const { body } = (await import('#doc/users/post-transfer-req/index.ts')).returnValid(req, { name: 'req' })

  const storage = storages.globalStorage
  const user = await storage.getUser(req.params.userId)
  if (!user) return res.status(404).send()

  // A superadmin record must never be moved: onto a secondary site it would silently lose admin
  // status (cleanUser's `!host` guard) — a lockout risk — and onto the main site a config.admins
  // email would gain admin rights. Key the refusal on raw admin-eligibility, not the host-dependent
  // isAdmin flag (which is already false for a config.admins user sitting on a secondary site).
  const isSuperadmin = user.id === '_superadmin' || (!!user.email && config.admins.includes(user.email.toLowerCase()))
  if (isSuperadmin) {
    log.alert(`attempt to transfer superadmin ${user.email} refused`, { code: 'sd.user.transfer.superadmin-blocked' })
    throw httpError(403, 'super administrator accounts cannot be transferred between sites')
  }

  // Resolve the target site (empty host → main site, which carries no host).
  let targetSite: Site | undefined
  if (body.host) {
    targetSite = await getSiteByHost(body.host, body.path ?? '')
    if (!targetSite) throw httpError(400, 'unknown target site')
  }

  // The email must stay unique within the target site scope. Some records (e.g.
  // LDAP-backed ones) can lack an email at runtime — nothing to check then.
  if (user.email) {
    const existing = await storage.getUserByEmail(user.email, targetSite)
    if (existing && existing.id !== user.id) {
      throw httpError(409, 'a user with this email already exists on the target site')
    }
  }

  // Strip SSO identities — they were bound to the source site's providers. Memberships are kept.
  const patch: any = { oauth: null, oidc: null, saml2: null }
  patch.host = targetSite ? targetSite.host : null
  patch.path = targetSite?.path ?? null
  const patchedUser = await storage.patchUser(req.params.userId, patch, session.user)

  const target = targetSite ? targetSite.host + (targetSite.path ?? '') : 'main site'
  log.info(`user ${user.id} (${user.email}) transferred to ${target}`, { code: 'sd.user.transfer' })

  res.send(exposedUser(patchedUser))
})

// Revoke all the sessions of a user, as a superadmin or as the admin of the user's site
router.delete('/:userId/sessions', async (req, res, next) => {
  assertNotNhiSession(req)
  const session = reqSessionAuthenticated(req)
  const user = await storages.globalStorage.getUser(req.params.userId)
  if (!session.user?.adminMode && !await isSiteAdminOfUser(req, user)) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)
  if (!user) throw httpError(404)
  await storages.globalStorage.deleteUserSessions(req.params.userId)
  await revokeGrants({ subjectId: req.params.userId }, 'sessions revoked')
  if (session.user?.adminMode) log.info(`admin revoked all the sessions of user ${user.name} (${user.id})`, { code: 'sd.user.revoke-sessions' })
  else log.info(`site admin revoked all the sessions of user ${user.name} (${user.id})`, { code: 'sd.site-admin.user.revoke-sessions' })
  res.status(204).send()
})

router.delete('/:userId/sessions/:sessionId', async (req, res, next) => {
  const session = reqSessionAuthenticated(req)

  if (!session.user?.adminMode && session.user.id !== req.params.userId) throw httpError(403, reqI18n(req).messages.errors.permissionDenied)
  await storages.globalStorage.deleteUserSession(req.params.userId, req.params.sessionId)
  await revokeGrants({ sessionId: req.params.sessionId, subjectId: req.params.userId }, 'session revoked')
  log.info('user cancelled a session', { code: 'sd.user.cancelDeleteSession' })
  await keepalive(req, res)
  res.status(204).send()
})

router.use('/:userId/oauth-grants', oauthGrants)

export default router
