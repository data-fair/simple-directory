import config from '#config'
import { Router } from 'express'
import { reqSiteUrl, reqIp, reqUser, session, httpError, assertReqInternalSecret } from '@data-fair/lib-express'
import storages from '#storages'
import mongo from '#mongo'
import { RateLimiterMongo } from 'rate-limiter-flexible'
import emailValidator from 'email-validator'
import multer from 'multer'
import { reqI18n, getMessage } from '#i18n'
import { sendMail, defaultLogoPng } from './service.ts'
import { crossOriginResourcePolicy } from 'helmet'
import { textToSafeHtml, sanitizeMailHtml } from './escape.ts'
import type { FindMembersParams } from '../storages/interface.ts'
import { reqSite } from '#services'
import { getEffectiveMainSite } from '../sites/main-site.ts'
import log from '@data-fair/lib-node/log.js'

const router = Router()
export default router

const upload = multer({ storage: multer.diskStorage({}) })

router.post('/', async (req, res, next) => {
  if (!config.secretKeys.sendMails) throw httpError(403, 'sendMails secret is not configured')
  assertReqInternalSecret(req, config.secretKeys.sendMails)
  next()
}, upload.any(), async (req, res) => {
  const mailBody = (await import('#types/mail/index.ts')).returnValid(typeof req.body.body === 'string' ? JSON.parse(req.body.body) : req.body)
  const storage = storages.globalStorage
  const results = []
  for (const t of mailBody.to) {
    // separte mail per recipient, prevents showing email addresses from other users
    // but a single mail per orgs/members, showing emails is not a problem in this case
    const to = new Set<string>([])
    if (typeof t === 'string') {
      to.add(t)
    } else if (t.type === 'user') {
      const user = (await storage.getUser(t.id))
      // never mail a non-human identity: it has a synthetic, non-routable address
      if (user && !user.nhi) to.add(user.email)
      else log.warn('trying to send an email to a user that doesn\'t exist anymore or is a non-human identity', { code: 'mail-unknown-user', recipientId: t.id })
    } else if (t.type === 'organization') {
      const membersParams: FindMembersParams = { size: 10000, skip: 0 }
      if (t.role) membersParams.roles = [t.role]
      if (t.department && t.department !== '*') membersParams.departments = [t.department]
      if (!t.department) membersParams.departments = ['-']
      const members = await storage.findMembers(t.id, membersParams)
      members.results.forEach(member => to.add(member.email))
    }
    let attachments: { filename: string, path: string }[] = []
    if (req.files && Array.isArray(req.files)) {
      attachments = req.files.map(file => ({
        filename: file.originalname,
        path: file.path
      }))
    }

    let host, path
    if (mailBody.sender) {
      if (mailBody.sender.type === 'organization') {
        const org = await storage.getOrganization(mailBody.sender.id)
        if (org) {
          host = org.host
          path = org.path
        }
      }
      if (mailBody.sender.type === 'user') {
        const user = await storage.getUser(mailBody.sender.id)
        if (user) {
          host = user.host
          path = user.path
        }
      }
    }

    const htmlMsg = mailBody.html
      ? sanitizeMailHtml(mailBody.html)
      : textToSafeHtml(mailBody.text ?? '')

    results.push(await sendMail([...to].join(', '), {
      replyTo: mailBody.replyTo,
      host,
      path,
      subject: mailBody.subject,
      text: mailBody.text ?? '',
      htmlMsg,
      htmlCaption: ''
    }, attachments))
  }
  res.send(results)
})

// the url built by the mails service carries a hash of the content, the image can be cached forever
router.get('/logo.png', crossOriginResourcePolicy({ policy: 'cross-origin' }), (req, res) => {
  res.set('Content-Type', 'image/png')
  res.set('Cache-Control', 'public, max-age=31536000, immutable')
  res.send(defaultLogoPng)
})

// protect contact route with rate limiting to prevent spam
let _contactLimiter: RateLimiterMongo | undefined
router.post('/contact', async (req, res) => {
  if (!reqUser(req) && !config.anonymousContactForm) return res.status(401).send('anonymous contact form functionality is not activated')

  if (req.body.from) req.body.from = req.body.from.trim()
  if (!emailValidator.validate(req.body.from)) return res.status(400).send(reqI18n(req).messages.errors.badEmail)

  if (!reqUser(req)) {
    if (!req.body.token) return res.status(401).send()

    try {
      // 1rst level of anti-spam protection, validate that the user was present on the page for a few seconds before sending
      await session.verifyToken(req.body.token)
    } catch (err: any) {
      if (err.name === 'NotBeforeError') {
        return res.status(429).send(reqI18n(req).messages.errors.spamSuspected)
      } else {
        return res.status(401).send('Invalid id_token')
      }
    }
  }
  try {
    // 2nd level of anti-spam protection, simple rate limiting based on ip
    _contactLimiter = _contactLimiter ?? new RateLimiterMongo({
      storeClient: mongo.client,
      dbName: mongo.db.databaseName,
      keyPrefix: 'sd-rate-limiter-contact',
      points: 1,
      duration: 60
    })
    await _contactLimiter.consume(reqIp(req), 1)
  } catch (err) {
    log.warn(`rate limit error for /mails/contact route ${req.body.email}`, { code: 'sd.mails.contact.rate-limit' })
    return res.status(429).send(reqI18n(req).messages.errors.rateLimitMessages)
  }

  const siteUrl = reqSiteUrl(req)
  const { localeCode } = reqI18n(req)
  const intro = getMessage(localeCode, 'mails.contact.intro', { site: siteUrl, from: req.body.from })
  const body: string = req.body.text ?? ''
  const text = `${intro}\n\n${body}`
  // the portal contact form sends html, the simple-directory one plain text whose line breaks must survive
  const bodyHtml = /<\/?[a-z][^>]*>/i.test(body) ? body : `<p>${textToSafeHtml(body)}</p>`
  const [safeUrl, safeFrom] = [textToSafeHtml(siteUrl), textToSafeHtml(req.body.from)]
  const htmlIntro = getMessage(localeCode, 'mails.contact.intro', { site: `<a href="${safeUrl}">${safeUrl}</a>`, from: `<a href="mailto:${safeFrom}">${safeFrom}</a>` })
  const html = `<p>${htmlIntro}</p>${bodyHtml}`

  // on the main host reqSite() is undefined, the portal contact lives in the
  // main site document (mails category of MAIN_SITE_FROM_DB)
  const site = await reqSite(req) ?? await getEffectiveMainSite()

  await sendMail(site.mails?.contact ?? config.contact, {
    replyTo: req.body.from,
    lang: localeCode,
    host: site.host,
    path: site.path,
    subject: req.body.subject,
    text,
    // the portal contact form builds an HTML body client-side (lists, bold
    // labels, line breaks, optional bodyTemplate_html); sanitize rather than
    // escape so that structure renders while scripts/dangerous hrefs are
    // stripped. The body is partly anonymous-visitor-controlled, so the
    // sanitizer (not raw passthrough) stays the trust boundary.
    htmlMsg: sanitizeMailHtml(html),
    htmlCaption: ''
  })
  res.send(req.body)
})
