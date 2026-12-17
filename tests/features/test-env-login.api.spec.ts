import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { axios, axiosAuth, testEnvAx, directoryUrl, getServerConfig } from '../support/axios.ts'

/**
 * The login route of the test API: a link that opens a session for a person on an account, then lands on a page,
 * whoever was logged in before. Dev and test environments only, like the rest of /api/test-env.
 */

type Hop = { status: number, location?: string, cookies: string[] }

// one request without following redirects
const hop = async (url: string, cookie?: string): Promise<Hop> => {
  const res = await axios({ validateStatus: () => true, headers: cookie ? { Cookie: cookie } : {} }).get(url)
  return { status: res.status, location: res.headers.location, cookies: res.headers['set-cookie'] ?? [] }
}

// the login link, then its token_callback: the cookies it sets and where it lands
const follow = async (path: string, cookie?: string) => {
  const first = await hop(path, cookie)
  assert.equal(first.status, 302, `the login route answered ${first.status}`)
  const callback = await hop(first.location!, cookie)
  assert.equal(callback.status, 302, `token_callback answered ${callback.status}`)
  return { first, location: callback.location!, cookies: callback.cookies }
}

const cookieHeader = (cookies: string[]) => cookies.map(c => c.split(';')[0]).join('; ')

const tokenPayload = (cookies: string[]) => {
  const value = cookies.find(c => c.startsWith('id_token='))!.match(/^id_token=([^;]+)/)![1]
  return JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString())
}

const me = async (cookies: string[]) =>
  (await axios({ headers: { Cookie: cookieHeader(cookies) } }).get('/api/auth/me')).data

const loginPath = (params: Record<string, string>) => '/api/test-env/login?' + new URLSearchParams(params).toString()

test.describe('test-env login links', () => {
  test.beforeEach(async () => {
    await testEnvAx.delete('/')
    await testEnvAx.post('/seed')
  })

  test('logs in on the requested organization and lands on the target', async () => {
    // dmeadus0@answers.com is admin of test_sd_KWqAGZ4mG in dev/resources
    const { location, cookies } = await follow(loginPath({ email: 'dmeadus0@answers.com', org: 'test_sd_KWqAGZ4mG', redirect: directoryUrl + '/me' }))
    assert.equal(location, directoryUrl + '/me')
    assert.ok(cookies.some(c => c.startsWith('id_token_org=test_sd_KWqAGZ4mG')), 'the organization is the active account')
    assert.equal((await me(cookies)).email, 'dmeadus0@answers.com')
  })

  test('replaces a previous session', async () => {
    const previous = await axiosAuth('dhannan8@4shared.com')
    const previousCookie = previous.defaults.headers.Cookie as string
    assert.equal((await previous.get('/api/auth/me')).data.email, 'dhannan8@4shared.com')
    const { cookies } = await follow(loginPath({ email: 'dmeadus0@answers.com' }), previousCookie)
    assert.equal((await me(cookies)).email, 'dmeadus0@answers.com')
  })

  test('finds the email trimmed', async () => {
    const { cookies } = await follow(loginPath({ email: ' dmeadus0@answers.com ' }))
    assert.equal((await me(cookies)).email, 'dmeadus0@answers.com')
  })

  test('defaults to the site\'s own page and the default account', async () => {
    const { location, cookies } = await follow(loginPath({ email: 'ccherryholme1@icio.us' }))
    assert.equal(location, directoryUrl + '/me')
    assert.equal((await me(cookies)).email, 'ccherryholme1@icio.us')
  })

  test('refuses an organization the user is not a member of', async () => {
    assert.equal((await hop(loginPath({ email: 'dmeadus0@answers.com', org: 'test_sd_ihMQiGTaY' }))).status, 400)
  })

  test('refuses a department the user is not a member of', async () => {
    assert.equal((await hop(loginPath({ email: 'dmeadus0@answers.com', org: 'test_sd_KWqAGZ4mG', dep: 'nope' }))).status, 400)
  })

  test('refuses a department without its organization', async () => {
    assert.equal((await hop(loginPath({ email: 'dmeadus0@answers.com', dep: 'dep1' }))).status, 400)
  })

  test('a link of the back office lands on a page of a secondary site', async () => {
    // a portal-like site whose people log in on the back office: they are main-site users, unknown to the site itself
    const site2Url = `http://127.0.0.1:${process.env.NGINX_PORT2}`
    const config = await getServerConfig()
    await axios().post('/api/sites',
      { _id: 'test_sd_login_site', owner: { type: 'organization', id: 'test_sd_KWqAGZ4mG', name: 'org' }, host: `127.0.0.1:${process.env.NGINX_PORT2}` },
      { params: { key: config.secretKeys.sites } })
    const adminAx = await axiosAuth({ email: 'admin@test.com', adminMode: true })
    await adminAx.patch('/api/sites/test_sd_login_site', { authMode: 'onlyBackOffice' })
    await testEnvAx.post('/clear-site-cache')

    const { first, location, cookies } = await follow(loginPath({ email: 'dmeadus0@answers.com', redirect: site2Url + '/simple-directory/me' }))
    assert.equal(new URL(first.location!).origin, site2Url, 'the session is created on the secondary site')
    assert.equal(location, site2Url + '/simple-directory/me')
    assert.ok(cookies.some(c => c.startsWith('id_token=')))
  })

  test('refuses a missing or unknown email', async () => {
    assert.equal((await hop(loginPath({}))).status, 400)
    assert.equal((await hop(loginPath({ email: 'nobody@example.org' }))).status, 404)
  })

  test('refuses adminMode to a non-superadmin', async () => {
    assert.equal((await hop(loginPath({ email: 'dmeadus0@answers.com', adminMode: 'true' }))).status, 403)
  })

  test('grants adminMode to a superadmin, only when asked', async () => {
    // admin@test.com is a seeded superadmin (dev/resources, config admins)
    const asked = await follow(loginPath({ email: 'admin@test.com', adminMode: 'true' }))
    assert.equal(tokenPayload(asked.cookies).adminMode, 1)
    const plain = await follow(loginPath({ email: 'admin@test.com' }))
    assert.ok(!tokenPayload(plain.cookies).adminMode)
  })

  test('never lands outside the registered sites', async () => {
    // prepareCallbackUrl refuses a redirect to a site it does not know, before any session
    assert.equal((await hop(loginPath({ email: 'dmeadus0@answers.com', redirect: 'https://other.example/' }))).status, 400)
  })
})
