import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { axiosAuth, testEnvAx, passwordLogin, directoryUrl } from '../support/axios.ts'

const cookieUrl = new URL(directoryUrl).origin

test.describe('Session management', () => {
  test.beforeEach(async () => {
    await testEnvAx.delete('/')
    await testEnvAx.post('/seed')
  })

  test('Create session for known user', { tag: '@smoke' }, async () => {
    const ax = await axiosAuth('dmeadus0@answers.com')
    const res = await ax.get('/api/auth/me')
    assert.equal(res.status, 200)
    assert.equal(res.data.email, 'dmeadus0@answers.com')
  })

  test('Create session for known user, insensitive to email case', async () => {
    const ax = await axiosAuth('dmeadus0@answers.com')
    const res = await ax.get('/api/auth/me')
    assert.equal(res.status, 200)
    assert.equal(res.data.email, 'dmeadus0@answers.com')
  })

  test('Do not create session for unknown user', async () => {
    await assert.rejects(axiosAuth('notauser@test.com'), () => true)
  })

  // TODO: cookie manipulation doesn't work through nginx
  test.skip('Store a user sessions info', async () => {
    const ax = await axiosAuth('dmeadus0@answers.com')
    let user = (await ax.get('/api/users/test_sd_dmeadus0')).data
    assert.equal(user.email, 'dmeadus0@answers.com')
    assert.equal(user.sessions.length, 1)
    const session1 = user.sessions[0]

    // another connection with same user should create a second session
    await axiosAuth('dmeadus0@answers.com')
    user = (await ax.get('/api/users/test_sd_dmeadus0')).data
    assert.equal(user.sessions.length, 2)
    const sessionAlt = user.sessions[1]
    assert.ok(session1.id === user.sessions[0].id)
    assert.ok(session1.id !== sessionAlt.id)

    // reconnecting should automatically close previous sessions
    await passwordLogin(ax, 'dmeadus0@answers.com', 'TestPasswd01')
    user = (await ax.get('/api/users/test_sd_dmeadus0')).data
    assert.equal(user.sessions.length, 2)
    const session2 = user.sessions[1]
    assert.ok(session1.id !== session2.id)
    assert.ok(sessionAlt.id !== session2.id)
    assert.ok(sessionAlt.id === user.sessions[0].id)

    // deleting session should make it unusable
    const adminAx = await axiosAuth({ email: 'admin@test.com', adminMode: true })
    await adminAx.delete('/api/users/test_sd_dmeadus0/sessions/' + session2.id)
    user = (await ax.get('/api/users/test_sd_dmeadus0')).data
    assert.equal(user.sessions.length, 1)
    await assert.rejects(ax.post('/api/auth/keepalive'), { status: 401 })
    await assert.rejects(ax.get('/api/users/test_sd_dmeadus0'), { status: 401 })

    // failing to send exchange token should be a 401
    await passwordLogin(ax, 'dmeadus0@answers.com', 'TestPasswd01')
    user = (await ax.get('/api/users/test_sd_dmeadus0')).data
    assert.equal(user.sessions.length, 2)
    await ax.post('/api/auth/keepalive')
    ax.cookieJar.setCookie('id_token_ex=; Path=/simple-directory/', cookieUrl)
    await assert.rejects(ax.post('/api/auth/keepalive'), { status: 401 })
  })

  test('Toggle admin mode', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com', adminMode: true })
    const res = await ax.get('/api/users?allFields=true')
    assert.equal(res.status, 200)
    let me = (await ax.get('/api/auth/me')).data
    assert.ok(me.adminMode)
    await ax.delete('/api/auth/adminmode')
    me = (await ax.get('/api/auth/me')).data
    assert.ok(!me.adminMode)
    await assert.rejects(ax.get('/api/users?allFields=true'), { status: 403 })
  })

  test('Toggle asAdmin mode', async () => {
    const ax = await axiosAuth({ email: 'admin@test.com', adminMode: true })
    await ax.post('/api/auth/asadmin', { id: 'test_sd_dmeadus0' })
    let me = (await ax.get('/api/auth/me')).data
    assert.equal(me.id, 'test_sd_dmeadus0')
    assert.equal(me.asAdmin?.id, 'test_sd_superadmin')
    assert.ok(!me.adminMode)
    await ax.post('/api/auth/keepalive')
    await ax.post('/api/auth/keepalive')
    me = (await ax.get('/api/auth/me')).data
    assert.equal(me.id, 'test_sd_dmeadus0')
    await ax.delete('/api/auth/asadmin')
    me = (await ax.get('/api/auth/me')).data
    assert.equal(me.id, 'test_sd_superadmin')
    assert.ok(me.adminMode)
  })
})
