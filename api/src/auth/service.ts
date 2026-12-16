import { UAParser } from 'ua-parser-js'
import debugModule from 'debug'
import config from '#config'
import type { Request } from 'express'
import { session, httpError, type OrganizationMembership } from '@data-fair/lib-express'
import log from '@data-fair/lib-node/log.js'
import type { Site, User, Organization, ServerSession, UserWritable } from '#types'
import storages from '#storages'
import eventsQueue from '@data-fair/lib-node/events-queue.js'
import { nanoid } from 'nanoid'
import type { CreateMember, AuthProvider, MemberRole, MemberDepartment, OpenIDConnect } from '#types/site/index.ts'
import { getOrgLimits, getRedirectSite, getTokenPayload, prepareCallbackUrl, reqSite, setNbMembersLimit, setNbMembersLimits, unshortenInvit } from '#services'
import { __all, reqI18n, I18nHttpError } from '#i18n'
import { sameEmail } from '@sd/shared/same-email.ts'
import { reqIpInfo } from '../utils/ip-info.ts'
import { ownerLogFields, userLogFields, type LogFields } from '../utils/log-fields.ts'

const debugAuthProvider = debugModule('auth-provider')

type AuthProviderMemberInfo = {
  org: Organization,
  readOnly: boolean,
  role: string,
  department?: string
}

type AuthProviderCore = {
  id: string,
  type: 'saml2' | 'oidc' | 'oauth',
  createMember?: CreateMember,
  memberRole?: MemberRole,
  memberDepartment?: MemberDepartment,
  coreIdProvider?: boolean
}

type AuthProviderRef = Pick<AuthProviderCore, 'id' | 'type'>

type AuthProviderUserAttrs = { email: string, name?: string, firstName?: string, lastName?: string, avatarUrl?: string, coreIdProvider?: AuthProviderRef }

type AuthProviderAuthInfo = {
  data: any,
  user: AuthProviderUserAttrs,
  logged?: string,
  coreId?: boolean
}

export const authProviderMemberInfo = async (site: Site | undefined, provider: AuthProviderCore, authInfo: AuthProviderAuthInfo): Promise<AuthProviderMemberInfo[]> => {
  let create = false
  if ((provider.createMember as unknown as boolean) === true) {
    // retro-compatibility for when createMember was a boolean
    create = true
  } else if (provider.createMember && provider.createMember.type === 'always') {
    create = true
  } else if (provider.createMember && provider.createMember.type === 'emailDomain' && authInfo.user.email.toLowerCase().endsWith(`@${provider.createMember.emailDomain?.toLowerCase()}`)) {
    create = true
  }
  if (!create) return []

  const orgIds = site ? [site.owner.id] : (config.defaultOrg ? config.defaultOrg.split(',') : [])
  if (!orgIds.length) throw new Error('createMember option on auth provider requires defaultOrg to be defined')

  const memberInfos: AuthProviderMemberInfo[] = []
  for (const orgId of orgIds) {
    const org = await storages.globalStorage.getOrganization(orgId)
    if (!org) throw new Error(`Organization not found ${orgId}`)

    let role
    let readOnly = false
    if (provider.coreIdProvider && ((provider.memberRole && provider.memberRole?.type !== 'none') || (provider.memberDepartment && provider.memberDepartment?.type !== 'none'))) {
      readOnly = true
    }
    let department: string | undefined

    const roles = org.roles || config.roles.defaults
    if (provider.memberRole?.type === 'static') {
      role = provider.memberRole.role
    }
    if (provider.memberRole?.type === 'attribute') {
      role = authInfo.data[provider.memberRole.attribute] ?? role
      if (provider.memberRole.values) {
        for (const [key, values] of Object.entries(provider.memberRole.values)) {
          if (values.includes(role)) {
            role = key
            break
          }
        }
      }
      if (provider.memberRole.defaultRole && (!role || !roles.includes(role))) {
        role = provider.memberRole.defaultRole
      }
    }
    if (!role) role = 'user'
    if (!roles.includes(role)) {
      throw new I18nHttpError(400, 'errors.unknownOrgRole', { role, org: org.name ?? org.id })
    }
    if (provider.memberDepartment?.type === 'static') {
      department = provider.memberDepartment.department
    }
    if (provider.memberDepartment?.type === 'attribute') {
      department = authInfo.data[provider.memberDepartment.attribute] as string | undefined
      if (!department && provider.memberDepartment.required) {
        throw new I18nHttpError(400, 'errors.missingDepartmentAttribute')
      }
      if (provider.memberDepartment.orgRootValue && department === provider.memberDepartment.orgRootValue) {
        department = undefined
      }
    }
    if (org && department) {
      const matchedDepartment = org.departments?.find(dep => dep.id === department || dep.name === department)
      if (!matchedDepartment) {
        throw httpError(400, `Department ${department} not found in organization ${org.id}`)
      }
      department = matchedDepartment.id
    }

    memberInfos.push({ org, readOnly, role, department })
  }

  return memberInfos
}

export const authProviderLoginCallback = async (
  req: Request,
  invitToken: string | undefined,
  authInfo: AuthProviderAuthInfo,
  logFields: LogFields,
  provider: AuthProviderCore,
  redirect: string,
  org: string | undefined,
  dep: string | undefined,
  adminMode: boolean | undefined,
  // relay state holding the id_token of an OIDC login with RP-initiated logout, cf token_callback
  idpLogin?: string
): Promise<[string, User]> => {
  const storage = storages.globalStorage
  const site = await reqSite(req)
  authInfo = { ...authInfo, logged: new Date().toISOString() }

  // used to create a user and accept a member invitation at the same time
  // if the invitation is not valid, better not to proceed with the user creation
  let invit, invitOrga
  if (invitToken) {
    try {
      invit = unshortenInvit(await session.verifyToken(invitToken))
      log.info(`a user was invited to join an organization ${invit.id}`, { code: 'sd.auth.provider.invit', ...logFields })
    } catch (err: any) {
      throw httpError(400, err.name === 'TokenExpiredError' ? 'expiredInvitationToken' : 'invalidInvitationToken')
    }
    invitOrga = await storage.getOrganization(invit.id)
    if (!invitOrga) throw httpError(400, 'orgaUnknown')
    if (!sameEmail(invit.email, authInfo.user.email)) throw httpError(400, 'badProviderInvitEmail')
  }

  // check for user with same email
  let user = await storage.getUserByEmail(authInfo.user.email, site)
  Object.assign(logFields, userLogFields(user))

  // Standard OAuth providers (github/google/facebook/linkedin from config.oauth.providers)
  // are user-registration IdPs: anyone can create an account with an arbitrary email, so a
  // match against config.admins cannot be trusted as an identity binding. Root-level OIDC/SAML
  // (config.oidc.providers / config.saml2.providers) are operator-configured and may
  // authenticate superadmins by deployment decision. Site-level providers can never reach
  // this branch with an admin user since site-scoped records cannot be admin.
  if (provider.type === 'oauth' && user?.isAdmin) {
    log.alert(`standard OAuth provider ${provider.id} refused to authenticate superadmin ${user.email}`, { code: 'sd.auth.provider.superadmin-blocked', ...logFields })
    throw httpError(403, 'superadminProviderBlocked')
  }

  if (!user && storage.readonly) {
    throw httpError(403, 'userUnknown')
  }

  // Re-create a user that was never validated.. first clean temporary user
  if (user && user.emailConfirmed === false) {
    if (user.organizations && invit) {
      // This user was created empty from an invitation in 'alwaysAcceptInvitations' mode
    } else {
      log.info(`a temporary user was deleted in oauth callback ${user.id}`, { code: 'sd.auth.provider.del-temp-user', ...logFields })
      await storage.deleteUser(user.id)
      // it was created from an invitation in alwaysAcceptInvitation mode, its memberships die with it
      await setNbMembersLimits(user.organizations.map(o => o.id))
      user = undefined
    }
  }

  const memberInfos = await authProviderMemberInfo(site, provider, authInfo)

  if (!user && !invit && config.onlyCreateInvited && !memberInfos.length) {
    throw httpError(400, 'onlyCreateInvited')
  }

  if (invit && memberInfos.length) throw new Error('Cannot create a member from a identity provider and accept an invitation at the same time')
  if (!user) {
    const newUser: UserWritable = {
      ...authInfo.user,
      id: nanoid(),
      emailConfirmed: true,
      [provider.type]: {
        [provider.id]: { ...authInfo, coreId: provider.coreIdProvider ? true : undefined }
      },
      coreIdProvider: provider.coreIdProvider ? { type: provider.type, id: provider.id } : undefined,
      organizations: []
    }
    if (site) {
      if (['onlyBackOffice', 'onlyOtherSite', undefined].includes(site.authMode)) {
        throw httpError(400, 'Cannot create a user on a secondary site')
      }
      newUser.host = site.host
      if (site.path) newUser.path = site.path
    }
    if (invit && invitOrga) {
      newUser.defaultOrg = invitOrga.id
      newUser.ignorePersonalAccount = true
    } else if (memberInfos[0]) {
      newUser.defaultOrg = memberInfos[0].org.id
      newUser.ignorePersonalAccount = true
    }
    debugAuthProvider('Create user authenticated through oauth', user)
    Object.assign(logFields, userLogFields(newUser))
    log.info(`a user was created in oauth callback ${newUser.id}`, { code: 'sd.auth.provider.create-user', ...logFields })
    const redirectSite = await getRedirectSite(req, redirect)
    user = await storage.createUser(newUser, undefined, redirectSite)

    for (const memberInfo of memberInfos) {
      Object.assign(logFields, ownerLogFields({ type: 'organization', ...memberInfo.org }))
      log.info(`a user was added as a member in oauth callback ${user.id} / ${memberInfo.role}`, { code: 'sd.auth.provider.create-member', ...logFields })
      await storage.addMember(memberInfo.org, user, memberInfo.role, memberInfo.department, memberInfo.readOnly)
      await setNbMembersLimit(memberInfo.org.id)
    }
  } else if (!storage.readonly) {
    if (user.coreIdProvider && (user.coreIdProvider.type !== (provider.type || 'oauth') || user.coreIdProvider.id !== provider.id)) {
      throw httpError(400, reqI18n(req).messages.errors.otherCoreIdProvider)
    }
    debugAuthProvider('Existing user authenticated through oauth', user, authInfo)
    user = await patchCoreAuthUser(provider, user, authInfo, memberInfos)
  }

  if (invit && invitOrga && !config.alwaysAcceptInvitation) {
    const limits = await getOrgLimits(invitOrga)
    if (limits.store_nb_members.limit > 0 && limits.store_nb_members.consumption >= limits.store_nb_members.limit) {
      throw httpError(400, reqI18n(req).messages.errors.maxNbMembers)
    }

    await storage.addMember(invitOrga, user, invit.role, invit.department)
    log.info(`a user accepted an invitation in oauth callback ${user.id}`, { code: 'sd.auth.provider.accept-invite', ...logFields })
    eventsQueue.pushEvent({
      sender: { type: 'organization', id: invitOrga.id, name: invitOrga.name, role: 'admin', department: invit.department },
      topic: { key: 'simple-directory:invitation-accepted' },
      title: __all('notifications.acceptedInvitation', { name: user.name, email: user.email, orgName: invitOrga.name + (invit.department ? ' / ' + invit.department : '') })
    })
    await setNbMembersLimit(invitOrga.id)
  }

  const payload = getTokenPayload(user, site)
  if (adminMode) {
    // TODO: also check that the user actually inputted the password on this redirect
    // adminMode is main-site only: on a site session payload.isAdmin is normally false (the
    // record carries `host` and isAdmin requires `!host`). config.adminModeOnSites (default
    // false) is an explicit operator opt-in that lifts the `!host` guard for configured
    // superadmins in the storages, so payload.isAdmin already reflects it here — every token
    // path (login, keepalive, exchange) stays consistent. It relaxes invariants #1/#2 of the
    // site-isolation model, so only enable it when every site is operator-trusted.
    if (site && !(config.adminModeOnSites && payload.isAdmin)) {
      log.alert('admin mode activation refused on non-main site session', { code: 'sd.auth.oauth.not-admin', ...logFields })
      throw httpError(403, 'adminModeOnly')
    }
    if (payload.isAdmin) payload.adminMode = 1
    else {
      log.alert('a unauthorized user tried to activate admin mode', { code: 'sd.auth.oauth.not-admin', ...logFields })
      throw httpError(403, 'adminModeOnly')
    }
  }
  let userOrg: Pick<OrganizationMembership, 'id' | 'department'> & { role?: string } | undefined
  if (invit && invitOrga) userOrg = { id: invit.id, department: invit.department, role: invit.role }
  else if (org) userOrg = { id: org, department: dep }
  const linkUrl = await prepareCallbackUrl(req, payload, redirect, userOrg, undefined, { idpLogin })
  debugAuthProvider(`Auth provider based authentication of user ${user.name}`)

  return [linkUrl.href, user]
}

export const patchCoreAuthUser = async (provider: AuthProviderCore, user: User, authInfo: AuthProviderAuthInfo, memberInfos: AuthProviderMemberInfo[]) => {
  if (provider.coreIdProvider) {
    authInfo.coreId = true
    authInfo.user.coreIdProvider = { type: provider.type, id: provider.id }
  }
  // organizations losing a readOnly membership here are only persisted by the patch below,
  // their counters are refreshed after it
  const impactedOrgIds = new Set<string>()
  const existingAuthInfo = user[provider.type]?.[provider.id] as any
  const patch: Partial<User> = {
    [provider.type]: { ...user[provider.type] },
    emailConfirmed: true
  }
  const userProviders = patch[provider.type] = patch[provider.type] ?? {}
  userProviders[provider.id] = { ...existingAuthInfo, ...authInfo }
  if (provider.coreIdProvider) {
    Object.assign(patch, authInfo.user)
    // The provider now owns this account's identity. Strip any pre-existing local credentials
    // so that password / passwordless paths cannot authenticate alongside the provider — the
    // schema description on `coreIdProvider` is explicit that no other authentication method
    // may coexist. mongo storage's patchUser translates null → $unset.
    ;(patch as any).password = null
    ;(patch as any).passwordUpdate = null
    ;(patch as any)['2FA'] = null
    // Drop existing readOnly memberships before re-applying the ones currently asserted by
    // the core IdP. addMember keys memberships by (org, dep, role) under multiRoles=true and
    // would otherwise accumulate a duplicate when the role changes between logins; clearing
    // first also drops memberships the provider no longer asserts. readOnly memberships are
    // only set via this auto-sync path (authProviderMemberInfo) so dropping them is safe.
    for (const orga of user.organizations || []) {
      if (orga.readOnly) impactedOrgIds.add(orga.id)
    }
    user.organizations = (user.organizations || []).filter(o => !o.readOnly)
    for (const memberInfo of memberInfos) {
      if (memberInfo.readOnly) {
        await storages.globalStorage.addMember(memberInfo.org, user, memberInfo.role, memberInfo.department, memberInfo.readOnly)
        impactedOrgIds.add(memberInfo.org.id)
      }
    }
    // Persist the cleared list through the patch — when memberInfos contains no readOnly
    // entries, addMember is never called and the in-memory mutation above would otherwise
    // not be persisted.
    patch.organizations = user.organizations
  } else {
    if (authInfo.user.firstName && !user.firstName) patch.firstName = authInfo.user.firstName
    if (authInfo.user.lastName && !user.lastName) patch.lastName = authInfo.user.lastName
  }
  const patchedUser = await storages.globalStorage.patchUser(user.id, patch)
  await setNbMembersLimits(impactedOrgIds)
  return patchedUser
}

const formatDeviceName = (agentHeader: string) => {
  const { browser, os } = UAParser(agentHeader)
  const browserPart = [browser.name, browser.version].filter(Boolean).join(' ')
  const osPart = [os.name, os.version].filter(Boolean).join(' ')
  const combined = [browserPart, osPart].filter(Boolean).join(' / ')
  return combined || 'appareil inconnu'
}

export const initServerSession = (req: Request): ServerSession => {
  const agentHeader = req.get('user-agent')
  const deviceName = agentHeader ? formatDeviceName(agentHeader) : 'appareil inconnu'
  const createdAt = new Date().toISOString()
  return {
    id: nanoid(),
    createdAt,
    lastKeepalive: createdAt,
    deviceName,
    ...reqIpInfo(req)
  }
}

// AuthProvider is the common { id, title } part intersected with the union of provider
// shapes, so narrowing to the oidc variant has to keep that common part to stay assignable
export const isOIDCProvider = (provider: AuthProvider): provider is AuthProvider & OpenIDConnect => {
  return provider.type === 'oidc'
}

const publicUrlOrigin = new URL(config.publicUrl).origin
export const getDefaultLoginRedirect = (siteUrl: string, queryRedirect?: string) => {
  if (queryRedirect) return queryRedirect
  if (config.defaultLoginRedirect) {
    if (config.defaultLoginRedirect.startsWith('/')) return siteUrl + config.defaultLoginRedirect
    if (config.defaultLoginRedirect.startsWith(publicUrlOrigin)) return config.defaultLoginRedirect.replace(publicUrlOrigin, siteUrl)
  }
  return siteUrl + '/simple-directory/me'
}

export const getInvitationRedirect = (siteUrl: string, explicitRedirect?: string) => {
  if (explicitRedirect) return explicitRedirect
  if (config.invitationRedirect) {
    if (config.invitationRedirect.startsWith('/')) return siteUrl + config.invitationRedirect
    if (config.invitationRedirect.startsWith(publicUrlOrigin)) return config.invitationRedirect.replace(publicUrlOrigin, siteUrl)
  }
  return siteUrl + '/simple-directory/invitation'
}
