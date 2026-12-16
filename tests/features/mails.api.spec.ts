import fs from 'node:fs'
import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { axios, testEnvAx, maildevAx, deleteAllEmails, createUser, getServerConfig } from '../support/axios.ts'

const findEmail = async (subject: string) => {
  await new Promise(resolve => setTimeout(resolve, 50))
  const emails: any[] = (await maildevAx.get('/email')).data
  return emails.find(m => m.subject === subject)
}

test.describe('mails', () => {
  test.beforeEach(async () => {
    await deleteAllEmails()
    await testEnvAx.delete('/')
    await testEnvAx.post('/seed')
  })

  test('Try to send mail whithout the secret', async () => {
    const ax = await axios()
    await assert.rejects(ax.post('/api/mails', {}), (res: any) => res.status === 401)
  })

  test('Send email to a user', async () => {
    const ax = await axios()
    const res = await ax.post('/api/mails', {
      to: [{ type: 'user', id: 'test_sd_dmeadus0' }],
      subject: 'test',
      text: 'test mail content'
    }, { params: { key: 'testkey' } })
    assert.equal(res.status, 200)
    await new Promise(resolve => setTimeout(resolve, 50))
    const emails: any[] = (await maildevAx.get('/email')).data
    const email = emails.find((m: any) => m.subject === 'test')
    assert.ok(email)
    assert.equal(email.envelope.to[0].address, 'dmeadus0@answers.com')
    assert.equal(email.text, 'test mail content')
    assert.ok(email.html.includes('test mail content'))
    assert.ok(!email.html.includes('htmlCaption'))
  })

  test('Send email to members of an organization', async () => {
    const ax = await axios()
    const res = await ax.post('/api/mails', {
      to: [{ type: 'organization', id: 'test_sd_ihMQiGTaY' }],
      subject: 'test2',
      text: 'test mail content 2'
    }, { params: { key: 'testkey' } })
    assert.equal(res.status, 200)
    await new Promise(resolve => setTimeout(resolve, 50))
    const emails: any[] = (await maildevAx.get('/email')).data
    const email = emails.find((m: any) => m.subject === 'test2')
    assert.ok(email)
    assert.equal(email.envelope.to.length, 3)
  })

  test('Send email to members of an organization with a certain role', async () => {
    const ax = await axios()
    const res = await ax.post('/api/mails', {
      to: [{ type: 'organization', id: 'test_sd_ihMQiGTaY', role: 'user' }],
      subject: 'test3',
      text: 'test mail content 2'
    }, { params: { key: 'testkey' } })
    assert.equal(res.status, 200)
    await new Promise(resolve => setTimeout(resolve, 50))
    const emails: any[] = (await maildevAx.get('/email')).data
    const email = emails.find((m: any) => m.subject === 'test3')
    assert.ok(email)
    assert.equal(email.envelope.to.length, 2)
  })

  test('Plain text body is HTML-escaped in the rendered email', async () => {
    const ax = await axios()
    const res = await ax.post('/api/mails', {
      to: ['injection-text@test.com'],
      subject: 'injection-text',
      text: 'hello <script>alert(1)</script>\nnew line'
    }, { params: { key: 'testkey' } })
    assert.equal(res.status, 200)
    const email = await findEmail('injection-text')
    assert.ok(email)
    // plain-text part stays as-is so the recipient sees the original text in a text client
    assert.equal(email.text, 'hello <script>alert(1)</script>\nnew line')
    // html part has the script escaped and newlines turned into <br>
    assert.ok(email.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'),
      'html should contain the escaped script')
    assert.ok(!email.html.includes('<script>alert(1)</script>'),
      'html must not contain a raw <script> tag')
    assert.ok(email.html.includes('hello &lt;script&gt;alert(1)&lt;/script&gt;<br>new line'),
      'newlines should become <br>')
  })

  test('Caller-supplied html is sanitized', async () => {
    const ax = await axios()
    const res = await ax.post('/api/mails', {
      to: ['injection-html@test.com'],
      subject: 'injection-html',
      html: '<p>hello</p><script>alert(1)</script><b>kept</b><img src=x onerror=alert(2)>'
    }, { params: { key: 'testkey' } })
    assert.equal(res.status, 200)
    const email = await findEmail('injection-html')
    assert.ok(email)
    assert.ok(email.html.includes('<p>hello</p>'), 'safe tags should survive')
    assert.ok(email.html.includes('<b>kept</b>'), 'safe tags should survive')
    assert.ok(!email.html.includes('<script'), '<script> should be stripped')
    assert.ok(!email.html.includes('onerror'), 'event handlers should be stripped')
    // MJML compiles the template logo to an <img>; the attacker <img src=x onerror=…> should
    // not appear — check by its unique src
    assert.ok(!email.html.match(/<img[^>]*src=["']?x["']?/), 'attacker image should be stripped')
  })

  test('javascript: hrefs are stripped from caller html', async () => {
    const ax = await axios()
    const res = await ax.post('/api/mails', {
      to: ['injection-href@test.com'],
      subject: 'injection-href',
      html: '<a href="javascript:alert(1)">click</a> <a href="https://example.com/ok">ok</a>'
    }, { params: { key: 'testkey' } })
    assert.equal(res.status, 200)
    const email = await findEmail('injection-href')
    assert.ok(email)
    assert.ok(!email.html.includes('javascript:'), 'javascript: scheme must be dropped')
    assert.ok(email.html.includes('https://example.com/ok'), 'http(s) href should survive')
  })

  test('Names chosen by users are escaped in the html of the invitation mails', async () => {
    const { ax } = await createUser('mail-names@test.com')
    const name = 'L\'orga <a href="https://evil.example">click</a> {link} $`'
    const escaped = 'L&#39;orga &#60;a href=&#34;https://evil.example&#34;&#62;click&#60;/a&#62; &#123;link&#125; &#36;'
    const org = (await ax.post('/api/organizations', { name })).data
    ax.setOrg(org.id)
    await ax.post('/api/invitations', { id: org.id, name: org.name, email: 'mail-names-invited@test.com', role: 'user' })
    const emails: any[] = (await maildevAx.get('/email')).data
    const email = emails.find(m => m.envelope.to[0].address === 'mail-names-invited@test.com')
    assert.ok(email)
    assert.ok(!email.html.includes('href="https://evil.example"'), 'the name must not add a link')
    assert.ok(email.html.includes(escaped), email.html)
    // the plain text part and the subject are not html, the name is kept as is
    assert.ok(email.text.includes('<a href="https://evil.example">click</a>'))
    assert.ok(!email.text.includes('&#'))
    assert.ok(!email.subject.includes('&#'))
  })

  test('Contact form: portal-built html structure renders, dangerous tags stripped', async () => {
    await testEnvAx.patch('/config', { anonymousContactForm: true })
    const ax = await axios()
    const token = (await ax.get('/api/auth/anonymous-action')).data
    // the portal contact form composes an HTML body client-side; reproduce a
    // representative payload mixing safe structure with an injected script
    const res = await ax.post('/api/mails/contact', {
      token,
      from: 'visitor@test.com',
      subject: 'contact-injection',
      text: '<ul><li><strong>Subject</strong> : hi</li></ul><p>body<script>alert(1)</script></p>'
    })
    assert.equal(res.status, 200)
    const email = await findEmail('contact-injection')
    assert.ok(email)
    assert.ok(email.html.includes('<strong>Subject</strong>'), 'safe structural tags should render')
    assert.ok(email.html.includes('<li>'), 'list structure should survive')
    assert.ok(!email.html.includes('<script'), '<script> tag must be stripped')
    assert.ok(!email.html.includes('alert(1)'), 'script content must be stripped')
  })

  test('Contact form: plain text keeps its line breaks', async () => {
    await testEnvAx.patch('/config', { anonymousContactForm: true })
    const ax = await axios()
    const token = (await ax.get('/api/auth/anonymous-action')).data
    const res = await ax.post('/api/mails/contact', {
      token,
      from: 'visitor@test.com',
      subject: 'contact-plain',
      text: 'first line\nsecond line'
    })
    assert.equal(res.status, 200)
    const email = await findEmail('contact-plain')
    assert.ok(email)
    assert.ok(email.html.includes('first line<br />second line') || email.html.includes('first line<br>second line'), 'line breaks should render')
    assert.ok(email.html.includes('href="mailto:visitor@test.com"'), 'the sender is named by simple-directory, as a link')
  })

  test('Default logo is served by simple-directory and cached for good', async () => {
    const ax = await axios()
    await ax.post('/api/mails', { to: ['logo@test.com'], subject: 'logo-test', text: 'logo' }, { params: { key: 'testkey' } })
    const email = await findEmail('logo-test')
    const logoUrl = email.html.match(/src="([^"]*\/api\/mails\/logo\.png\?v=[0-9a-f]{8})"/)?.[1]
    assert.ok(logoUrl, 'the mail should use the bundled logo with a content hash')
    const res = await ax.get(logoUrl, { responseType: 'arraybuffer' })
    assert.equal(res.headers['content-type'], 'image/png')
    assert.equal(res.headers['cache-control'], 'public, max-age=31536000, immutable')
  })

  test('Send email to address and with attachments', async () => {
    const ax = await axios()
    const readmeBuffer = fs.readFileSync('./README.md')
    const form = new FormData()
    form.append('body', JSON.stringify({
      to: ['test@test.com'],
      subject: 'test4',
      text: 'test mail content 2',
    }))
    form.append('attachment1', new Blob([readmeBuffer], { type: 'text/markdown' }), 'README.md')
    form.append('attachment2', new Blob([readmeBuffer], { type: 'text/markdown' }), 'README2.md')
    const res = await ax.post('/api/mails', form, { params: { key: 'testkey' } })
    assert.equal(res.status, 200)
    await new Promise(resolve => setTimeout(resolve, 50))
    const emails: any[] = (await maildevAx.get('/email')).data
    const email = emails.find((m: any) => m.subject === 'test4')
    assert.ok(email)
    assert.equal(email.envelope.to.length, 1)
    assert.equal(email.attachments.length, 2)
    assert.equal(email.attachments[0].fileName, 'README.md')
    assert.equal(email.attachments[0].contentType, 'text/markdown')
    assert.equal(email.attachments[0].length, readmeBuffer.length)
    assert.equal(email.attachments[1].fileName, 'README2.md')
  })
})

test.describe('mails of a themed site', () => {
  test.beforeEach(async () => {
    await deleteAllEmails()
    await testEnvAx.delete('/')
  })

  test('the generic template takes its colors, logo and font from the site theme', async () => {
    const config = await getServerConfig()
    const host = '127.0.0.1:' + process.env.NGINX_PORT3
    const { ax } = await createUser('test-mail-theme@test.com')
    const { ax: adminAx } = await createUser('admin@test.com', true)
    const org = (await ax.post('/api/organizations', { name: 'test_mail_theme' })).data
    const owner = { type: 'organization', id: org.id, name: org.name }
    await (await axios()).post('/api/sites',
      { _id: 'test_mail_theme', owner, host, title: 'Portail "test"', theme: { primaryColor: '#FFD700' }, logo: '/portal/api/images/logo-id' },
      { params: { key: config.secretKeys.sites } })
    const site = (await adminAx.patch('/api/sites/test_mail_theme', { authMode: 'onlyLocal', mails: { from: 'portal@test.com' } })).data
    await testEnvAx.post('/clear-site-cache')

    // the account creation mail of the site has a button
    await createUser('test-mail-theme-site@test.com', false, 'TestPasswd01', `http://${host}/simple-directory`)
    const emails: any[] = (await maildevAx.get('/email')).data
    const email = emails.find(m => m.to[0].address === 'test-mail-theme-site@test.com' && m.from[0].address === 'portal@test.com')
    assert.ok(email, 'the creation mail is sent with the sender of the site')
    const html: string = email.html

    assert.ok(html.includes(`src="http://${host}/portal/api/images/logo-id"`), 'a root-relative logo is resolved on the site')
    assert.ok(html.includes('alt="Portail &#34;test&#34;"'), 'the logo has the escaped site title as alt text')
    assert.ok(html.match(new RegExp(`background: ?${site.theme.colors.primary}; ?color: ?${site.theme.colors['on-primary']}`)), 'the button text uses on-primary')
    assert.ok(html.match(new RegExp(`background-color: ?${site.theme.colors.background}`)), 'the background is the theme background')
    assert.ok(!html.match(/#212121|#757575/i), 'no hard-coded text color is left')
    assert.ok(html.match(new RegExp(`<a href="[^"]*" style="color: ?${site.theme.colors['text-primary']}`)), 'the links use text-primary')
    assert.ok(html.includes('<html lang="fr"'), 'the language is the one of the request')
    assert.ok(!html.includes('<title></title>'), 'the title is the subject')
    assert.ok(html.match(new RegExp(`font-family: ?'${site.theme.bodyFontFamily}', Helvetica, Arial, sans-serif`)), 'the theme font comes first, with fallbacks')
    assert.ok(html.includes(`src:url(http://${host}/simple-directory/fonts/`), 'the font faces are resolved on the site')
  })
})
