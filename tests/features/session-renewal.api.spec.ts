import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { axiosAuth, testEnvAx, directoryUrl } from '../support/axios.ts'
import type { AxiosAuthInstance } from '@data-fair/lib-node/axios-auth.js'

const cookieUrl = new URL(directoryUrl).origin

const readIdToken = (ax: AxiosAuthInstance) => {
  const cookie = ax.cookieJar.getCookiesSync(directoryUrl + '/').find(c => c.key === 'id_token')
  assert.ok(cookie, 'missing id_token cookie')
  return cookie.value
}

const decodePayload = (token: string) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())

// the id_token cookie is readable and writable by the browser: rewrite its claims
const editIdToken = (ax: AxiosAuthInstance, edit: (payload: any) => void) => {
  const [header, body] = readIdToken(ax).split('.')
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString())
  edit(payload)
  ax.cookieJar.setCookieSync(`id_token=${header}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}; Path=/`, cookieUrl)
}

const readSetIdToken = (res: any) => {
  const setCookies: string[] = res.headers['set-cookie'] ?? []
  const idCookie = setCookies.find((c: string) => c.startsWith('id_token='))
  assert.ok(idCookie, 'missing id_token set-cookie header')
  return decodePayload(idCookie.match(/^id_token=([^;]+)/)![1])
}

test.describe('Session renewal', () => {
  test.beforeEach(async () => {
    await testEnvAx.delete('/')
    await testEnvAx.post('/seed')
  })

  test('a renewal refused for an unverified session ends no session of the user it names', async () => {
    const victim1 = await axiosAuth('dhannan8@4shared.com') as AxiosAuthInstance
    const victim2 = await axiosAuth('dhannan8@4shared.com') as AxiosAuthInstance
    const ax = await axiosAuth('dmeadus0@answers.com') as AxiosAuthInstance
    editIdToken(ax, p => { p.id = 'test_sd_dhannan8' })
    const unsigned = (payload: any) => [{ alg: 'RS256', typ: 'JWT' }, payload].map(p => Buffer.from(JSON.stringify(p)).toString('base64url')).join('.') + '.x'
    for (const session of [{ $ne: '' }, 'unknown']) {
      ax.cookieJar.setCookieSync(`id_token_ex=${unsigned({ session, user: 'test_sd_dhannan8', exp: Math.floor(Date.now() / 1000) + 600 })}; Path=/simple-directory/`, cookieUrl)
      await assert.rejects(ax.post('/api/auth/keepalive'), { status: 401 })
    }
    await victim1.post('/api/auth/keepalive')
    await victim2.post('/api/auth/keepalive')
  })

  test('renewal takes privileges from the stored user, not from the cookie claims', async () => {
    const ax = await axiosAuth('dmeadus0@answers.com') as AxiosAuthInstance
    editIdToken(ax, p => { p.isAdmin = 1; p.adminMode = 1 })
    const res = await ax.post('/api/auth/keepalive')
    const payload = readSetIdToken(res)
    assert.ok(!payload.adminMode)
    assert.ok(!payload.isAdmin)
    const me = (await ax.get('/api/auth/me')).data
    assert.ok(!me.adminMode)
    await assert.rejects(ax.get('/api/users?allFields=true'), { status: 403 })
  })

  test('renewal keeps the admin mode only of a session that was granted it', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com' }) as AxiosAuthInstance
    assert.ok(!(await ax.get('/api/auth/me')).data.adminMode)
    editIdToken(ax, p => { p.adminMode = 1 })
    const payload = readSetIdToken(await ax.post('/api/auth/keepalive'))
    assert.ok(!payload.adminMode)

    const adminAx = await axiosAuth({ email: 'admin@test.com', adminMode: true }) as AxiosAuthInstance
    assert.equal(readSetIdToken(await adminAx.post('/api/auth/keepalive')).adminMode, 1)
  })

  test('renewal keeps only the account switch that was made by the server', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com' }) as AxiosAuthInstance
    editIdToken(ax, p => {
      p.id = 'test_sd_dmeadus0'
      p.asAdmin = { id: 'test_sd_superadmin', name: 'Super Admin' }
    })
    await assert.rejects(ax.post('/api/auth/keepalive'), { status: 401 })
  })

  test('renewal of a switched session cannot change the target account', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com', adminMode: true }) as AxiosAuthInstance
    await ax.post('/api/auth/asadmin', { id: 'test_sd_dmeadus0' })
    assert.equal((await ax.get('/api/auth/me')).data.id, 'test_sd_dmeadus0')
    editIdToken(ax, p => { p.id = 'test_sd_ccherryholme1' })
    await assert.rejects(ax.post('/api/auth/keepalive'), { status: 401 })
  })

  test('renewal of a switched session takes the names from the stored users', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com', adminMode: true }) as AxiosAuthInstance
    await ax.post('/api/auth/asadmin', { id: 'test_sd_dmeadus0' })
    const switched = decodePayload(readIdToken(ax))
    editIdToken(ax, p => { p.name = 'Someone Else'; p.asAdmin = { ...p.asAdmin, name: 'Another Admin' } })
    const payload = readSetIdToken(await ax.post('/api/auth/keepalive'))
    assert.equal(payload.name, switched.name)
    assert.equal(payload.asAdmin.name, switched.asAdmin.name)
  })

  test('renewal of a switched session keeps the organization of the superadmin only if they are a member', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com', adminMode: true }) as AxiosAuthInstance
    await ax.post('/api/auth/asadmin', { id: 'test_sd_dmeadus0' })
    editIdToken(ax, p => { p.asAdminOrg = { id: 'test_sd_KWqAGZ4mG', name: 'Not a member', role: 'admin' } })
    const payload = readSetIdToken(await ax.post('/api/auth/keepalive'))
    assert.ok(!payload.asAdminOrg)
  })

  test('leaving a switch restores the admin mode only in the session that made the switch', async () => {
    // a session of the superadmin without admin mode
    const normalAx = await axiosAuth({ email: 'admin@test.com' }) as AxiosAuthInstance
    // another one, with admin mode, switched to an account
    const adminAx = await axiosAuth({ email: 'admin@test.com', adminMode: true }) as AxiosAuthInstance
    await adminAx.post('/api/auth/asadmin', { id: 'test_sd_dmeadus0' })
    // the switched id_token carried into the session without admin mode
    for (const key of ['id_token', 'id_token_sign']) {
      const cookie = adminAx.cookieJar.getCookiesSync(directoryUrl + '/').find(c => c.key === key)
      assert.ok(cookie)
      normalAx.cookieJar.setCookieSync(`${key}=${cookie.value}; Path=/`, cookieUrl)
    }
    await assert.rejects(normalAx.delete('/api/auth/asadmin'), { status: 401 })
    assert.ok(!(await normalAx.get('/api/auth/me').catch(() => ({ data: {} }))).data.adminMode)

    // the session that made the switch gets its admin mode back
    await adminAx.delete('/api/auth/asadmin')
    assert.ok((await adminAx.get('/api/auth/me')).data.adminMode)
  })
})
