import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { authenticator } from 'otplib'
import { axiosAuth, axios, testEnvAx, getServerConfig } from '../support/axios.ts'
import type { AxiosAuthInstance } from '@data-fair/lib-node/axios-auth.js'

// avoid TOTP step-boundary flakiness: a code generated right before a 30s boundary
// can be expired by the time the server checks it
const freshTotp = async (secret: string) => {
  if (authenticator.timeRemaining() < 3) await new Promise(resolve => setTimeout(resolve, 3000))
  return authenticator.generate(secret)
}

// configure TOTP 2FA for a user through the /api/2fa endpoints, returns the TOTP secret
const setup2FA = async (email: string, password = 'TestPasswd01') => {
  const anonymAx = axios()
  const initRes = await anonymAx.post('/api/2fa', { email, password })
  const secret = new URL(initRes.data.otpauth).searchParams.get('secret')
  assert.ok(secret)
  await anonymAx.post('/api/2fa', { email, password, token: await freshTotp(secret) })
  return secret
}

// password login with an arbitrary body (2fa code, adminMode...) reusing the cookie jar of ax
const passwordLoginFull = async (ax: AxiosAuthInstance, body: Record<string, any>) => {
  const res = await ax.post('/api/auth/password', body)
  try {
    await ax.get(res.data, { maxRedirects: 0 })
  } catch (err: any) {
    if (err.status !== 302) throw err
    const redirectError = new URL(err.headers.location).searchParams.get('error')
    if (redirectError) throw new Error(redirectError)
  }
  return res
}

// raw value of a cookie set by a response
const readCookie = (res: any, name: string) => {
  const cookie = ((res.headers['set-cookie'] ?? []) as string[]).find(c => c.startsWith(name + '='))
  assert.ok(cookie, `missing ${name} set-cookie header`)
  return cookie.slice(name.length + 1).split(';')[0]
}

// extract and decode the id_token_ex JWT payload from a response's set-cookie headers
const readExchangeCookie = (res: any) => {
  const setCookies: string[] = res.headers['set-cookie'] ?? []
  const exCookie = setCookies.find((c: string) => c.startsWith('id_token_ex='))
  assert.ok(exCookie, 'missing id_token_ex set-cookie header')
  const tokenValue = exCookie.match(/^id_token_ex=([^;]+)/)![1]
  return JSON.parse(Buffer.from(tokenValue.split('.')[1], 'base64url').toString())
}

// extract and decode the id_token JWT payload (split JWT: the cookie contains header.payload)
const readIdTokenCookie = (res: any) => {
  const setCookies: string[] = res.headers['set-cookie'] ?? []
  const idCookie = setCookies.find((c: string) => c.startsWith('id_token='))
  assert.ok(idCookie, 'missing id_token set-cookie header')
  const tokenValue = idCookie.match(/^id_token=([^;]+)/)![1]
  return JSON.parse(Buffer.from(tokenValue.split('.')[1], 'base64url').toString())
}

test.describe('Superadmin session hardening', () => {
  test.beforeEach(async () => {
    await testEnvAx.delete('/')
    await testEnvAx.post('/seed')
  })

  test('adminMode login ignores the 2FA session cookie', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com' }) as AxiosAuthInstance
    const secret = await setup2FA('admin@test.com')

    // a normal login with a TOTP code sets the 2FA session cookie
    await passwordLoginFull(ax, { email: 'admin@test.com', password: 'TestPasswd01', '2fa': await freshTotp(secret) })
    // thanks to the cookie a normal login no longer needs the TOTP code
    await passwordLoginFull(ax, { email: 'admin@test.com', password: 'TestPasswd01' })

    // an adminMode login refuses the cookie shortcut
    await assert.rejects(
      ax.post('/api/auth/password', { email: 'admin@test.com', password: 'TestPasswd01', adminMode: true }),
      (err: any) => err.status === 403 && err.data === '2fa-required'
    )

    // an adminMode login with a fresh TOTP code succeeds
    await passwordLoginFull(ax, { email: 'admin@test.com', password: 'TestPasswd01', adminMode: true, '2fa': await freshTotp(secret) })
    const me = (await ax.get('/api/auth/me')).data
    assert.ok(me.adminMode)
  })

  test('only the cookie set by a 2FA validation skips the 2FA code', async () => {
    const email = 'dmeadus0@answers.com'
    const ax = await axiosAuth({ email }) as AxiosAuthInstance
    const exchangeToken = readCookie(await ax.post('/api/auth/keepalive'), 'id_token_ex')
    const userId = (await ax.get('/api/auth/me')).data.id
    const secret = await setup2FA(email)
    const login = (body: Record<string, any>, cookie?: string) => axios().post('/api/auth/password',
      { email, password: 'TestPasswd01', ...body }, { headers: cookie ? { Cookie: `id_token_2fa_${userId}=${cookie}` } : {} })

    // an exchange token is signed with the same key and names the same user
    await assert.rejects(login({}, exchangeToken), (err: any) => err.status === 403 && err.data === '2fa-required')

    const cookie2FA = readCookie(await login({ '2fa': await freshTotp(secret) }), `id_token_2fa_${userId}`)
    assert.equal((await login({}, cookie2FA)).status, 200)
  })

  test('logging out of a switched session deletes the server session of the superadmin', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com', adminMode: true }) as AxiosAuthInstance
    const sessionId = readExchangeCookie(await ax.post('/api/auth/keepalive')).session
    const adminId = (await ax.get('/api/auth/me')).data.id
    const otherAx = await axiosAuth({ email: 'admin@test.com', adminMode: true })
    const hasSession = async () => (await otherAx.get(`/api/users/${adminId}`)).data.sessions.some((s: any) => s.id === sessionId)

    await ax.post('/api/auth/asadmin', { id: 'test_sd_dmeadus0' })
    assert.ok(await hasSession())
    await ax.delete('/api/auth')
    assert.ok(!await hasSession())
  })

  test('a switched session cannot be carried to another site', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com', adminMode: true }) as AxiosAuthInstance
    const host = '127.0.0.1:' + process.env.NGINX_PORT2
    const owner = { type: 'organization', id: 'test_sd_KWqAGZ4mG', name: 'Fivechat' }
    await axios().post('/api/sites', { _id: 'test_switched', owner, host, theme: { primaryColor: '#FF00FF' } },
      { params: { key: (await getServerConfig()).secretKeys.sites } })
    const redirect = `http://${host}/simple-directory`
    assert.ok((await ax.post('/api/auth/site_redirect', { redirect })).data.includes('token_callback'))

    await ax.post('/api/auth/asadmin', { id: 'test_sd_dmeadus0' })
    await assert.rejects(ax.post('/api/auth/site_redirect', { redirect }), { status: 403 })
  })

  test('offerAdminMode proposes adminMode to superadmins only', async () => {
    // superadmin: the flag yields a step response and creates no auth session
    const adminAx = await axiosAuth({ email: 'admin@test.com' }) as AxiosAuthInstance
    let res = await adminAx.post('/api/auth/password', { email: 'admin@test.com', password: 'TestPasswd01', offerAdminMode: true })
    assert.deepEqual(res.data, { step: 'adminMode' })
    // no auth-session cookie is issued on the offer response (the adminMode session is only
    // created after the accept resubmit below)
    const offerSetCookies: string[] = res.headers['set-cookie'] ?? []
    assert.ok(!offerSetCookies.some((c: string) => c.startsWith('id_token=') || c.startsWith('id_token_ex=')),
      `offer response must not set auth-session cookies, got: ${offerSetCookies.map(c => c.split('=')[0]).join(', ')}`)

    // accepting the proposal: resubmit with adminMode (no 2FA configured in this test)
    await passwordLoginFull(adminAx, { email: 'admin@test.com', password: 'TestPasswd01', adminMode: true })
    const me = (await adminAx.get('/api/auth/me')).data
    assert.ok(me.adminMode)

    // normal user: the flag is ignored and a regular callback url is returned
    const ax = await axiosAuth({ email: 'dmeadus0@answers.com' }) as AxiosAuthInstance
    res = await ax.post('/api/auth/password', { email: 'dmeadus0@answers.com', password: 'TestPasswd01', offerAdminMode: true })
    assert.equal(typeof res.data, 'string')
    assert.ok(res.data.includes('token_callback'))
  })

  test('adminMode session has a short exchange token that keepalive does not extend', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com', adminMode: true })
    let res = await ax.post('/api/auth/keepalive')
    const now = Math.floor(Date.now() / 1000)
    const payload1 = readExchangeCookie(res)
    assert.equal(payload1.adminMode, 1)
    // 12h default duration, not the 30d of normal sessions
    assert.ok(payload1.exp < now + 13 * 3600, `exp too far: ${payload1.exp - now}s`)
    assert.ok(payload1.exp > now + 11 * 3600, `exp too close: ${payload1.exp - now}s`)
    // a second keepalive does NOT extend the expiry (absolute cap)
    await new Promise(resolve => setTimeout(resolve, 1500))
    res = await ax.post('/api/auth/keepalive')
    const payload2 = readExchangeCookie(res)
    assert.equal(payload2.exp, payload1.exp)
  })

  test('adminMode session is bound to the login IP', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com', adminMode: true })

    // both tokens carry the bound IP
    const res = await ax.post('/api/auth/keepalive')
    const exPayload = readExchangeCookie(res)
    assert.ok(exPayload.ip, 'exchange token should carry the bound IP')
    const idPayload = readIdTokenCookie(res)
    assert.equal(idPayload.boundIp, exPayload.ip)

    // requests from another IP are rejected, both on a plain API route (session middleware)
    // and on keepalive (exchange token check)
    await assert.rejects(
      ax.get('/api/auth/me', { headers: { 'x-forwarded-for': '9.9.9.9' } }),
      (err: any) => err.status === 401
    )
    await assert.rejects(
      ax.post('/api/auth/keepalive', null, { headers: { 'x-forwarded-for': '9.9.9.9' } }),
      (err: any) => err.status === 401
    )
  })

  test('normal session is not bound to an IP', async () => {
    const ax = await axiosAuth({ email: 'dmeadus0@answers.com' })
    const res = await ax.post('/api/auth/keepalive', null, { headers: { 'x-forwarded-for': '9.9.9.9' } })
    const exPayload = readExchangeCookie(res)
    assert.ok(!exPayload.ip, 'normal session exchange token should not carry a bound IP')
    assert.ok(!readIdTokenCookie(res).boundIp)
    const me = (await ax.get('/api/auth/me', { headers: { 'x-forwarded-for': '8.8.8.8' } })).data
    assert.equal(me.email, 'dmeadus0@answers.com')
  })

  test('server session records IP and geo info at creation and keepalive', async () => {
    // axiosAuth performs its initial login with a shared instance, so we log in again through
    // our own instance to control the headers seen at session creation
    // (dev nginx appends to x-forwarded-for so the first entry stays ours)
    const ax = await axiosAuth({ email: 'dmeadus0@answers.com' }) as AxiosAuthInstance
    Object.assign(ax.defaults.headers, { 'x-forwarded-for': '7.7.7.7', 'x-country': 'FR', 'x-asn': '64500', 'x-asn-org': 'TestNet' })
    await passwordLoginFull(ax, { email: 'dmeadus0@answers.com', password: 'TestPasswd01' })
    const me = (await ax.get('/api/auth/me')).data

    // keepalive from another IP/geo updates the last-seen info
    const res = await ax.post('/api/auth/keepalive', null, {
      headers: { 'x-forwarded-for': '6.6.6.6', 'x-country': 'DE', 'x-asn': '64501', 'x-asn-org': 'OtherNet' }
    })
    const sessionId = readExchangeCookie(res).session
    assert.ok(sessionId)

    const adminAx = await axiosAuth({ email: 'admin@test.com', adminMode: true })
    const user = (await adminAx.get(`/api/users/${me.id}`)).data
    const serverSession = (user.sessions as any[]).find(s => s.id === sessionId)
    assert.ok(serverSession, 'server session not found on user doc')
    assert.equal(serverSession.ip, '7.7.7.7')
    assert.equal(serverSession.country, 'FR')
    assert.equal(serverSession.asn, '64500')
    assert.equal(serverSession.asnOrg, 'TestNet')
    assert.equal(serverSession.lastIp, '6.6.6.6')
    assert.equal(serverSession.lastCountry, 'DE')
    assert.equal(serverSession.lastAsn, '64501')
    assert.equal(serverSession.lastAsnOrg, 'OtherNet')
  })

  test('normal session keeps the long rolling exchange token', async () => {
    const ax = await axiosAuth({ email: 'dmeadus0@answers.com' })
    let res = await ax.post('/api/auth/keepalive')
    const now = Math.floor(Date.now() / 1000)
    const payload1 = readExchangeCookie(res)
    assert.ok(!payload1.adminMode)
    assert.ok(payload1.exp > now + 29 * 24 * 3600)
    // keepalive extends the rolling window
    await new Promise(resolve => setTimeout(resolve, 1500))
    res = await ax.post('/api/auth/keepalive')
    const payload2 = readExchangeCookie(res)
    assert.ok(payload2.exp >= payload1.exp + 1)
  })
})
