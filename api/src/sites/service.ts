import config from '#config'
import { type Site, type SitePublic } from '#types'
import { type Request } from 'express'
import { reqSiteUrl, httpError, type AccountKeys, reqUser } from '@data-fair/lib-express'
import { I18nHttpError } from '#i18n'
import mongo from '#mongo'
import memoize from 'memoizee'
import Debug from 'debug'
import { ownerFilter } from '../utils/owner-filter.ts'
import { urlUnder } from '../utils/url-under.ts'

const debugRedirectSite = Debug('redirect-site')

// a site path matches whole segments only (/portal does not match /portal2)
const sitePathPrefix = (site: Site) => (site.path ?? '').replace(/\/+$/, '')
const sitePathMatches = (site: Site, path: string) => {
  const prefix = sitePathPrefix(site)
  return prefix === '' || path === prefix || path.startsWith(prefix + '/')
}

export const getSiteByHost = memoize(async (host: string, path: string) => {
  const sites = await mongo.sites.find({ host }).toArray()
  // several sites can share a host, the longest matching path wins
  return sites
    .filter(s => sitePathMatches(s, path))
    .sort((a, b) => sitePathPrefix(b).length - sitePathPrefix(a).length)[0]
}, {
  promise: true,
  maxAge: 2000 // 2s
})

export const getSiteByUrl = async (url: string) => {
  const urlObj = new URL(url)
  return getSiteByHost(urlObj.host, urlObj.pathname)
}

const publicUrl = new URL(config.publicUrl)
export const getSiteBaseUrl = (site: Pick<Site, 'host' | 'path'>) => {
  return `${publicUrl.protocol}//${site.host}${site.path ?? ''}`
}

// The "main site document" is a site doc whose (host, path) matches publicUrl.
// It is honoured for presentation only — reqSite() below still returns
// undefined on that host, so identity and trust rules are untouched.
// See docs/architecture/main-site-config.md
export const isMainSiteUrl = (siteUrl: string) => urlUnder(config.publicUrl, siteUrl)

export const isMainSiteDoc = (site: Pick<Site, 'host' | 'path'>) =>
  isMainSiteUrl(`${publicUrl.protocol}//${site.host}${site.path ?? ''}`)

export const getMainSiteDoc = memoize(async (): Promise<Site | undefined> => {
  if (!config.manageSites) return undefined
  const sites = await mongo.sites.find({ host: publicUrl.host }).toArray()
  return sites.find(isMainSiteDoc)
}, {
  promise: true,
  maxAge: 2000 // 2s, same as getSiteByHost
})

// where an invitation may lead after it is accepted: the current site, the platform itself or a registered site
export const isKnownSiteUrl = async (req: Request, url: string) => {
  return urlUnder(url, reqSiteUrl(req)) || urlUnder(url, new URL(config.publicUrl).origin) || !!(await getSiteByUrl(url))
}

export const getRedirectSite = async (req: Request, redirect: string) => {
  const currentSiteUrl = reqSiteUrl(req)
  const currentSite = await reqSite(req)
  if (urlUnder(redirect, currentSiteUrl)) return currentSite
  const redirectSite = await getSiteByUrl(redirect)
  const user = reqUser(req)
  if (user?.adminMode) return redirectSite
  debugRedirectSite('redirectSite', currentSiteUrl, currentSite, redirectSite)
  if (!redirectSite) throw httpError(400, `impossible to redirect to ${redirect} from ${currentSiteUrl}, no matching site found`)
  if (!currentSite && ['onlyBackOffice', 'ssoBackOffice', undefined].includes(redirectSite.authMode)) {
    debugRedirectSite('redirect from back-affice is accepted', redirectSite.authMode)
    return redirectSite
  }
  if (!currentSite && redirectSite.authMode === 'onlyOtherSite' && redirectSite.authOnlyOtherSite === publicUrl.host) {
    debugRedirectSite('redirect from back-affice is accepted in onlyOtherSite mode', redirectSite.authMode)
    return redirectSite
  }
  if (!currentSite && redirectSite.authMode === 'onlyOtherSite' && redirectSite.authOnlyOtherSite) {
    // special case of double redirect from org site to another then to back-office
    const otherSite = await getSiteByUrl('https://' + redirectSite.authOnlyOtherSite)
    debugRedirectSite('intermediate site in onlyOtherSite mode', otherSite)
    // TODO: onlyBackOffice should not be supported, it is a meaningless configuration, but it might exist in prod and we want to prevent regressions
    if (
      otherSite &&
      otherSite.owner.type === redirectSite.owner.type && otherSite.owner.id === redirectSite.owner.id &&
      ['onlyBackOffice', 'ssoBackOffice', undefined].includes(otherSite.authMode)
    ) {
      // redirect from this site is accepted
      debugRedirectSite('accept redirect based on intermediate site')
      return redirectSite
    }
  }
  if (
    currentSite &&
    currentSite.owner.type === redirectSite.owner.type && currentSite.owner.id === redirectSite.owner.id &&
    redirectSite.authMode === 'onlyOtherSite' && redirectSite.authOnlyOtherSite === currentSite.host + (currentSite.path ?? '')
  ) {
    // redirect from this site is accepted
    debugRedirectSite('accept redirect in onlyOtherSite mode')
    return redirectSite
  }
  debugRedirectSite('reject redirect')
  throw httpError(400, `impossible to redirect to ${redirect} from ${currentSiteUrl}`)
}

export const reqSite = async (req: Request): Promise<Site | undefined> => {
  const siteUrl = reqSiteUrl(req)
  if (siteUrl && !urlUnder(config.publicUrl, siteUrl) && siteUrl !== `http://simple-directory:${config.port}`) {
    if (!config.manageSites) throw httpError(400, `multi-sites not supported by this install of simple-directory, url=${siteUrl}, declared url=${config.publicUrl}`)
    const site = await getSiteByUrl(siteUrl)
    if (!site && !config.acceptUnknownSite) throw httpError(404, 'unknown site')
    return site
  }
}

// Resolves the site where user records for `site` actually live:
//   - onlyBackOffice / undefined → undefined (operator-level back-office)
//   - onlyOtherSite              → the backing site (folded once)
//   - onlyLocal / ssoBackOffice / anything else → the site itself
// ssoBackOffice is intentionally not folded — kept consistent with getInvitSite.
export const resolveAccountMainSite = async (site: Site | undefined): Promise<Site | undefined> => {
  if (!site?.authMode || site.authMode === 'onlyBackOffice') return undefined
  if (site.authMode === 'onlyOtherSite' && site.authOnlyOtherSite) {
    const backing = await getSiteByUrl('https://' + site.authOnlyOtherSite)
    if (!backing?.authMode || backing.authMode === 'onlyBackOffice') return undefined
    if (backing.authMode === 'onlyOtherSite' && backing.authOnlyOtherSite) {
      throw new I18nHttpError(400, 'errors.authOnlyOtherSiteChain', { host: backing.host })
    }
    return backing
  }
  return site
}

export const reqAccountMainSite = async (req: Request): Promise<Site | undefined> => {
  return resolveAccountMainSite(await reqSite(req))
}

export async function findOwnerSites (owner: AccountKeys, excludeTmp?: boolean) {
  const filter = ownerFilter(owner)
  if (excludeTmp) filter['tmp'] = { $ne: true }
  const sites = await mongo.sites.find(filter).limit(10000)
    .project({ host: 1, theme: 1, logo: 1, reducedPersonalInfoAtCreation: 1, tosMessage: 1, authMode: 1, authOnlyOtherSite: 1, tmp: 1 })
    .toArray()
  return {
    count: sites.length,
    results: sites as SitePublic[]
  }
}

export async function findAllSites () {
  const sites = await mongo.sites.find().limit(10000).toArray()
  return {
    count: sites.length,
    results: sites
  }
}

export async function getSite (siteId: string) {
  return mongo.sites.findOne({ _id: siteId })
}

export async function findMainSite (owner: AccountKeys) {
  return mongo.sites.findOne({
    'owner.type': owner.type,
    'owner.id': owner.id,
    isAccountMain: true
  })
}

export async function patchSite (patch: Partial<Site> & Pick<Site, '_id'>, createIfMissing = false) {
  return (await mongo.sites.findOneAndUpdate({ _id: patch._id }, { $set: patch }, { upsert: createIfMissing, returnDocument: 'after' })) as Site
}

export async function deleteSite (siteId: string) {
  await mongo.sites.deleteOne({ _id: siteId })
}

export async function toggleMainSite (site: Site) {
  site.authMode = 'onlyLocal'
  delete site.authOnlyOtherSite
  await mongo.sites.updateOne(
    { _id: site._id },
    { $set: { authMode: 'onlyLocal' }, $unset: { authOnlyOtherSite: 1 } }
  )
  await mongo.sites.updateMany(
    { 'owner.type': site.owner.type, 'owner.id': site.owner.id, _id: { $ne: site._id } },
    { $set: { authMode: 'onlyOtherSite', authOnlyOtherSite: site.host }, $unset: { isAccountMain: 1 } }
  )
}
