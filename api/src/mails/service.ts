import mjml2html from 'mjml'
import microTemplate from '@data-fair/lib-utils/micro-template.js'
import { join } from 'path'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import config from '#config'
import { flatten } from 'flat'
import EventEmitter from 'node:events'
import mailsTransport from './transport.ts'
import { getSiteByUrl, getSiteByHost, isMainSiteDoc } from '#services'
import { getEffectiveMainSite } from '../sites/main-site.ts'
import { mailLimiter } from '../utils/limiter.ts'
import log from '@data-fair/lib-node/log.js'
import { defaultLocale, messages as allMessages } from '#i18n'
import { escapeAttr } from './escape.ts'

export const events = new EventEmitter()

// logo used when neither the site nor the config define one, served by GET /api/mails/logo.png;
// the content hash in the url lets it be cached forever and still change with a new image
export const defaultLogoPng = readFileSync(join(import.meta.dirname, '../../resources/logo.png'))
const defaultLogoUrl = `${config.publicUrl}/api/mails/logo.png?v=${createHash('sha256').update(defaultLogoPng).digest('hex').slice(0, 8)}`

const genericTplPath = join(import.meta.dirname, 'generic-mail.mjml')
const genericTemplate = readFileSync(genericTplPath, 'utf8')
let mainSiteTemplate = genericTemplate

const newTplPath = join(import.meta.dirname, 'mail.mjml')
if (existsSync(newTplPath)) mainSiteTemplate = readFileSync(newTplPath, 'utf8')
const oldTplPath = '/webapp/server/mails/mail.mjml'
if (existsSync(oldTplPath)) {
  log.warn(`found a mail template at deprecated path ${oldTplPath}, please use new path ${newTplPath}`, { code: 'deprecated-path' })
  mainSiteTemplate = readFileSync(oldTplPath, 'utf8')
}

const genericNoButtonTplPath = join(import.meta.dirname, 'generic-mail-nobutton.mjml')
const genericNoButtonTemplate = readFileSync(genericNoButtonTplPath, 'utf8')

let mainSiteNoButtonTemplate = genericNoButtonTemplate
const newNoButtonTplPath = join(import.meta.dirname, 'mail-nobutton.mjml')
if (existsSync(newNoButtonTplPath)) mainSiteNoButtonTemplate = readFileSync(newNoButtonTplPath, 'utf8')
const oldNoButtonTplPath = '/webapp/server/mails/mail-nobutton.mjml'
if (existsSync(oldNoButtonTplPath)) {
  log.warn(`found a mail template at deprecated path ${oldNoButtonTplPath}, please use new path ${newNoButtonTplPath}`, { code: 'deprecated-path' })
  mainSiteNoButtonTemplate = readFileSync(oldNoButtonTplPath, 'utf8')
}

type SendMailI18nParams = {
  link?: string
  host?: string
  path?: string
  origin?: string
  replyTo?: string
  [key: string]: any
}

type FlatTheme = {
  'theme.colors.primary': string
  [key: string]: any
}

type I18nMailMessages = {
  subject: string
  text: string
  htmlMsg: string
  htmlCaption: string
  htmlButton?: string
  htmlAlternativeLink?: string
}

type SendMailTmplParams = SendMailI18nParams & FlatTheme & I18nMailMessages & {
  contact: string
  logo: string
}

type SendMailParams = SendMailI18nParams & I18nMailMessages

export const getI18NParams = (key: string, messages: any, params: SendMailI18nParams) => {
  const i18nParams: Record<string, any> = {}
  // the params hold names chosen by users, the html* messages are inserted as html in the mail
  const htmlParams = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'string' ? escapeAttr(v) : v]))
  Object.keys(messages.mails[key]).forEach(k => {
    i18nParams[k] = microTemplate(messages.mails[key][k], k.startsWith('html') ? htmlParams : params)
  })
  return i18nParams as I18nMailMessages
}

export const sendMailI18n = async (key: string, messages: any, to: string, params: SendMailI18nParams) => {
  if (params.link) {
    const linkUrl = new URL(params.link)
    if (linkUrl.protocol !== 'http:' && linkUrl.protocol !== 'https:') {
      throw new Error(`refusing to send mail with non-http(s) link: ${linkUrl.protocol}`)
    }
    params.host = linkUrl.host
    params.origin = linkUrl.origin
    params.path = linkUrl.pathname
  }
  params.lang = Object.keys(allMessages).find(locale => allMessages[locale] === messages)
  await sendMail(to, { ...params, ...getI18NParams(key, messages, params) })
}

export const sendMail = async (to: string, params: SendMailParams, attachments?: { filename: string, path: string }[]) => {
  // per-recipient rate limiting — protects users from a bug or runaway webhook spamming their mailbox
  const recipients = to.split(',').map(r => r.trim().toLowerCase()).filter(r => r.length > 0)
  const allowed: string[] = []
  for (const recipient of recipients) {
    if (await mailLimiter()(recipient)) {
      allowed.push(recipient)
    } else {
      log.alert(`recipient ${recipient} exceeded mail rate limit, dropping (subject: ${params.subject})`, { code: 'mail-rate-limited' })
    }
  }
  if (allowed.length === 0) {
    log.alert(`all recipients dropped, mail not sent (subject: ${params.subject}, original to: ${to})`, { code: 'mail-rate-limited' })
    return
  }
  to = allowed.join(', ')

  let site = params.link ? (await getSiteByUrl(params.link)) : undefined
  if (!site && params.host) {
    site = await getSiteByHost(params.host, params.path ?? '')
  }
  // on the main host the document is only honoured through the category list,
  // never read raw: this path used to bypass reqSite() entirely
  const mainSite = !!site && isMainSiteDoc(site)
  if (mainSite) site = undefined

  const flatTheme: FlatTheme = flatten({ theme: config.theme })
  let theme = config.theme
  let logo = config.theme.logo || defaultLogoUrl
  let from = config.mails.from
  let contact = config.contact
  let siteTitle: string | undefined
  let themedSite: typeof site
  // the main site keeps the main template in both cases — it *is* the main
  // site, only its colours and sender can change
  let template = params.htmlButton ? mainSiteTemplate : mainSiteNoButtonTemplate

  if (mainSite) {
    const effectiveSite = await getEffectiveMainSite()
    Object.assign(flatTheme, flatten({ theme: effectiveSite.theme }))
    theme = effectiveSite.theme
    logo = effectiveSite.theme.logo || logo
    siteTitle = effectiveSite.title
    from = effectiveSite.mails?.from ?? from
    contact = effectiveSite.mails?.contact ?? contact
  } else {
    if (site?.mails?.from) {
      from = site.mails.from
      Object.assign(flatTheme, flatten({ theme: site.theme }))
      theme = site.theme
      logo = site.theme.logo || logo
      siteTitle = site.title
      themedSite = site
      template = params.htmlButton ? genericTemplate : genericNoButtonTemplate
    }
    if (site?.mails?.contact) contact = site.mails.contact
  }
  // text-primary is optional in a theme, primary stands in for it
  flatTheme['theme.colors.text-primary'] = theme.colors['text-primary'] || theme.colors.primary

  // a mail without caption (the contact form for instance) does not need the divider that announces it
  // ponytail: matches the caption block, with the divider before it in custom templates, of the bundled and documented templates only
  if (!params.htmlCaption) template = template.replace(/(<mj-divider[^>]*>\s*<\/mj-divider>\s*)?<mj-text[^>]*>\s*\{htmlCaption\}\s*<\/mj-text>/, '')

  // a mail client has no base url: the theme's root-relative urls (logo, fonts) are resolved on the site that owns the theme
  const siteUrl = new URL(config.publicUrl)
  if (themedSite) siteUrl.host = themedSite.host
  const sitePrefix = siteUrl.origin + (themedSite?.path ?? '')
  const absolute = (url: string) => url.replace(/^\/(?!\/)/, siteUrl.origin + '/')

  const bodyFontFamily = theme.bodyFontFamily || config.theme.bodyFontFamily
  let fontCss = ''
  const bodyFontFamilyCss = theme.bodyFontFamilyCss ?? config.theme.bodyFontFamilyCss
  if (bodyFontFamilyCss) {
    const css = microTemplate(bodyFontFamilyCss, { SITE_PATH: sitePrefix })
      .replace(/url\((['"]?)\/(?!\/)/g, (_, quote) => `url(${quote}${siteUrl.origin}/`)
    // only some clients (Apple Mail, Thunderbird) load web fonts, Outlook falls back to Times New Roman on an unknown face
    fontCss = `<!--[if !mso]><!--><style>${css}</style><!--<![endif]-->`
  }

  const tmplParams: SendMailTmplParams = {
    ...params,
    ...flatTheme,
    contact,
    logo: absolute(logo),
    lang: params.lang ?? defaultLocale,
    title: escapeAttr(params.subject ?? ''),
    preview: escapeAttr((params.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 140)),
    logoAlt: escapeAttr(siteTitle ?? siteUrl.host),
    siteHost: escapeAttr(siteUrl.host),
    siteOrigin: sitePrefix,
    fontFamily: [bodyFontFamily && `'${bodyFontFamily.replace(/['"<>]/g, '')}'`, 'Helvetica', 'Arial', 'sans-serif'].filter(Boolean).join(', '),
    fontCss,
    ...config.mails.extraParams // override with extra params from config, default to {}
  }

  events.emit('send', { to, ...tmplParams })

  // mjml 5 returns a promise where mjml 4 was synchronous
  const mjmlRes = await mjml2html(microTemplate(template, tmplParams))
  if (mjmlRes.errors && mjmlRes.errors.length) {
    log.error('error while preparing mail body: ' + mjmlRes.errors.map((e: any) => e.formattedMessage ?? e.message).join('; '), { code: 'mail-mjml' })
    throw new Error('Error while preparing mail body')
  }

  return await mailsTransport.sendMail({
    from,
    to,
    replyTo: params.replyTo,
    subject: params.subject,
    text: params.text,
    html: mjmlRes.html,
    attachments
  })
}
