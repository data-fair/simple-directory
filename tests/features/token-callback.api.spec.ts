import { test } from '@playwright/test'
import assert from 'node:assert/strict'
import { axiosBuilder } from '@data-fair/lib-node/axios.js'
import { axios, createUser, deleteAllEmails, loginBindingCookie, mockOidcControlUrl1, testEnvAx, waitForMail } from '../support/axios.ts'

// a token_callback url turns into a session for whoever opens it: redirect flows make it single use,
// links sent by email stay reusable (mail scanners prefetch them)
const open = (url: string, cookies?: string[]) => axios()(url, {
  validateStatus: (s: number) => s === 302,
  headers: cookies ? { Cookie: cookies.map(c => c.split(';')[0]).join('; ') } : {}
})

// a second opening (a security proxy that fetches the url before the browser) creates no session
// and shows no error: it goes on with the session the first one created, or to the login form
const assertReusedToLogin = (res: any, email: string) => {
  assert.ok(!res.headers['set-cookie']?.length)
  const location = new URL(res.headers.location)
  assert.ok(location.pathname.endsWith('/simple-directory/login'), location.href)
  assert.equal(location.searchParams.get('error'), null)
  assert.equal(location.searchParams.get('email'), email)
}

test.describe('token_callback single use', () => {
  test.beforeEach(async () => {
    await testEnvAx.delete('/')
    await deleteAllEmails()
  })

  test('a password login callback url works once', async () => {
    await createUser('single@test.com')
    const callbackUrl = (await axios().post('/api/auth/password', { email: 'single@test.com', password: 'TestPasswd01' })).data
    const first = await open(callbackUrl)
    assert.ok((first.headers['set-cookie']?.length ?? 0) >= 3)
    assert.ok(!first.headers.location.includes('error='))
    const second = await open(callbackUrl)
    assertReusedToLogin(second, 'single@test.com')
  })

  test('a callback url opened again with the session it created goes on to its redirect', async () => {
    await createUser('again@test.com')
    const callbackUrl = (await axios().post('/api/auth/password', { email: 'again@test.com', password: 'TestPasswd01' })).data
    const first = await open(callbackUrl)
    const second = await open(callbackUrl, first.headers['set-cookie'])
    assert.ok(!second.headers['set-cookie']?.length)
    assert.equal(second.headers.location, first.headers.location)
  })

  test('a callback url opened again with the session of another user creates no session', async () => {
    await createUser('owner@test.com')
    await createUser('other@test.com')
    const callbackUrl = (await axios().post('/api/auth/password', { email: 'owner@test.com', password: 'TestPasswd01' })).data
    const otherCallbackUrl = (await axios().post('/api/auth/password', { email: 'other@test.com', password: 'TestPasswd01' })).data
    await open(callbackUrl)
    const otherSession = await open(otherCallbackUrl)
    const second = await open(callbackUrl, otherSession.headers['set-cookie'])
    assertReusedToLogin(second, 'owner@test.com')
  })

  test('an invited user whose account creation callback is opened twice is a member and lands on the login form', async () => {
    await testEnvAx.patch('/config', { alwaysAcceptInvitation: false, multiRoles: false })
    const { ax } = await createUser('inviter@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test' })).data
    ax.setOrg(org.id)
    const mail = await waitForMail(() => ax.post('/api/invitations', { id: org.id, name: org.name, email: 'invited@test.com', role: 'user' }))
    const accept = await open(mail.link)
    const invitToken = new URL(accept.headers.location).searchParams.get('invit_token')
    assert.ok(invitToken)
    const anonymousAx = axios()
    const token = (await anonymousAx.get('/api/auth/anonymous-action')).data
    const callbackUrl = (await anonymousAx.post('/api/users', { email: 'invited@test.com', password: 'TestPasswd01', token }, { params: { invit_token: invitToken } })).data
    const first = await open(callbackUrl)
    assert.ok((first.headers['set-cookie']?.length ?? 0) >= 3)
    const second = await open(callbackUrl)
    assertReusedToLogin(second, 'invited@test.com')
    assert.equal(new URL(second.headers.location).searchParams.get('id_token_org'), org.id)
    const members = (await ax.get(`/api/organizations/${org.id}/members`)).data.results
    assert.ok(members.find((m: any) => m.email === 'invited@test.com'))
  })

  test('a passwordless email link stays reusable', async () => {
    await createUser('mailed@test.com')
    const mail = await waitForMail(
      () => axios().post('/api/auth/passwordless', { email: 'mailed@test.com' }),
      (m) => m.to === 'mailed@test.com' && m.link?.includes('token_callback')
    )
    for (let i = 0; i < 2; i++) {
      const res = await open(mail.link)
      assert.ok((res.headers['set-cookie']?.length ?? 0) >= 3)
      assert.ok(!res.headers.location.includes('error='))
    }
  })

  test('an sso login callback url works once', async () => {
    const port = parseInt(process.env.MOCK_OIDC_PORT1 || '8998')
    await axiosBuilder().patch(mockOidcControlUrl1 + '/_test/userinfo', { sub: 'testcbsso', email: 'cbsso@test.com', email_verified: true, given_name: 'Cb', family_name: 'Sso' })
    const ax = axios()
    const loginInitial = await ax.get(`/api/auth/oauth/localhost${port}/login`, { validateStatus: (s: number) => s === 302 })
    const providerRes = await ax(loginInitial.headers.location, { validateStatus: (s: number) => s === 302 })
    const cb = await ax(providerRes.headers.location, { headers: { Cookie: loginBindingCookie(loginInitial) }, validateStatus: (s: number) => s === 302 })
    const callbackUrl = cb.headers.location
    const first = await open(callbackUrl)
    assert.ok((first.headers['set-cookie']?.length ?? 0) >= 3)
    const second = await open(callbackUrl)
    assertReusedToLogin(second, 'cbsso@test.com')
  })

  test('a session id_token cannot be exchanged for a new session', async () => {
    await createUser('sess@test.com')
    const callbackUrl = (await axios().post('/api/auth/password', { email: 'sess@test.com', password: 'TestPasswd01' })).data
    const first = await open(callbackUrl)
    const cookies: string[] = first.headers['set-cookie'] ?? []
    const get = (name: string) => cookies.find(c => c.startsWith(name + '='))!.split(';')[0].slice(name.length + 1)
    const sessionToken = get('id_token') + '.' + get('id_token_sign')
    const url = new URL(callbackUrl)
    url.searchParams.set('id_token', sessionToken)
    const res = await open(url.href)
    assert.ok(!res.headers['set-cookie']?.length)
    assert.equal(new URL(res.headers.location).searchParams.get('error'), 'invalidToken')
  })
})
