import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { axios, testEnvAx, createUser, deleteAllEmails, waitForMail, getServerConfig } from '../support/axios.ts'

test.describe('users api', () => {
  test.beforeEach(async () => {
    await testEnvAx.delete('/')
    await deleteAllEmails()
  })

  test('should create a user', { tag: '@smoke' }, async () => {
    const config = await getServerConfig()
    const ax = await axios()

    const token = (await ax.get('/api/auth/anonymous-action')).data

    // create user via API and wait for confirmation mail via SSE
    const mail = await waitForMail(
      () => ax.post('/api/users', { email: 'user@test.com', password: 'Test1234', token }),
      (m) => m.to === 'user@test.com' && m.link?.includes('token_callback')
    )

    await assert.rejects(ax(mail.link), (res: any) => {
      assert.equal(res.status, 302)
      // redirect to login page on the createOrga step
      assert.ok(res.headers.location.startsWith(config.publicUrl + '/login?step=createOrga'))

      // auto login of the created user
      assert.ok(res.headers.location)
      assert.ok(res.headers['set-cookie'].find((c: string) => c.startsWith('id_token=')))
      assert.ok(res.headers['set-cookie'].find((c: string) => c.startsWith('id_token_sign=')))
      return true
    })

    const { ax: adminAx } = await createUser('admin@test.com', true)
    let users = (await adminAx.get('/api/users?allFields=true&size=100')).data
    assert.ok(users.count >= 2)
    assert.ok(users.results.find((u: any) => u.email === 'user@test.com'))
    assert.ok(users.results.find((u: any) => u.email === 'admin@test.com'))
    users = (await adminAx.get('/api/users?q=user%40test.com')).data
    assert.ok(users.results.length >= 1)
  })

  test('should refuse a password login on an unconfirmed account and resend the confirmation mail', async () => {
    const ax = await axios()
    const token = (await ax.get('/api/auth/anonymous-action')).data
    const email = 'unconfirmed@test.com'

    // register but never open the confirmation link
    await waitForMail(
      () => ax.post('/api/users', { email, password: 'Test1234', token }),
      (m) => m.to === email && m.link?.includes('token_callback')
    )

    // a correct password must not be reported as bad credentials, and a fresh confirmation link is sent
    const mail = await waitForMail(
      () => assert.rejects(ax.post('/api/auth/password', { email, password: 'Test1234' }), (err: any) => {
        assert.equal(err.status, 403)
        assert.ok(err.data.includes('confirm'), err.data)
        return true
      }),
      (m) => m.to === email && m.link?.includes('token_callback')
    )

    // a wrong password is still refused as bad credentials, without any mail
    await assert.rejects(ax.post('/api/auth/password', { email, password: 'Wrong1234' }), { status: 400 })

    // the resent link confirms the account and opens a session
    await assert.rejects(ax(mail.link), (res: any) => {
      assert.equal(res.status, 302)
      assert.ok(res.headers['set-cookie'].find((c: string) => c.startsWith('id_token=')))
      return true
    })
    const callbackUrl = (await ax.post('/api/auth/password', { email, password: 'Test1234' })).data
    assert.ok(callbackUrl.includes('token_callback'))
  })

  test('should send an email to confirm new password', async () => {
    const config = await getServerConfig()
    const ax = await axios()
    const { user } = await createUser('user2@test.com')

    const mail = await waitForMail(
      () => ax.post('/api/auth/action', { email: 'user2@test.com', action: 'changePassword', target: config.publicUrl + '/login' }),
      (m) => m.to === 'user2@test.com' && m.link?.includes('action_token')
    )
    const actionToken = (new URL(mail.link)).searchParams.get('action_token')

    // not strong enough
    await assert.rejects(ax.post(
      `/api/users/${user.id}/password`,
      { password: 'test' },
      { params: { action_token: actionToken } }
    ), { status: 400 })

    // not changed
    await assert.rejects(ax.post(
      `/api/users/${user.id}/password`,
      { password: 'TestPasswd01' },
      { params: { action_token: actionToken } }
    ), { status: 400 })

    // actually change password
    await ax.post(
      `/api/users/${user.id}/password`,
      { password: 'TestPassword01' },
      { params: { action_token: actionToken } }
    )
    const loginRes = (await ax.post('/api/auth/password', { email: 'user2@test.com', password: 'TestPassword01' })).data
    assert.ok(loginRes.includes('token_callback'))
  })

  test('should retarget password renewal to the account-main when requested from a non-standalone secondary site', async () => {
    const config = await getServerConfig()
    const anonymousAx = await axios()
    const { user, ax } = await createUser('user3@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test' })).data
    const owner = { type: 'organization', id: org.id, name: org.name }

    // default authMode is onlyBackOffice → non-standalone secondary site
    const secondaryUrl = `http://127.0.0.1:${process.env.NGINX_PORT2}`
    await anonymousAx.post('/api/sites',
      { _id: 'test_site', owner, host: '127.0.0.1:' + process.env.NGINX_PORT2, theme: { primaryColor: '#FF00FF' } },
      { params: { key: config.secretKeys.sites } })

    const mail = await waitForMail(
      () => anonymousAx.post(`${secondaryUrl}/simple-directory/api/auth/action`, { email: 'user3@test.com', action: 'changePassword', target: `${secondaryUrl}/simple-directory/login` }),
      (m) => m.to === 'user3@test.com' && m.link?.includes('action_token')
    )

    // link in the email must point at the account-main (operator back-office), not the secondary site
    assert.ok(mail.link.startsWith(config.publicUrl + '/simple-directory/login'), `expected link to start with ${config.publicUrl}/simple-directory/login, got ${mail.link}`)

    const actionToken = (new URL(mail.link)).searchParams.get('action_token')
    assert.ok(actionToken)

    // token must not be a changeHost token: /host must reject it
    await assert.rejects(ax.post(
      `/api/users/${user.id}/host`,
      { host: '127.0.0.1:' + process.env.NGINX_PORT2 },
      { params: { action_token: actionToken } }
    ), { status: 401 })

    // token carries action=changePassword and a redirect back to the secondary site
    const payload = JSON.parse(Buffer.from(actionToken.split('.')[1], 'base64url').toString())
    assert.equal(payload.action, 'changePassword')
    assert.equal(payload.redirect, `${secondaryUrl}/simple-directory/login`)

    // renewal itself succeeds on the account-main
    await ax.post(
      `/api/users/${user.id}/password`,
      { password: 'TestPassword01' },
      { params: { action_token: actionToken } }
    )
    const loginRes = (await ax.post('/api/auth/password', { email: 'user3@test.com', password: 'TestPassword01' })).data
    assert.ok(loginRes.includes('token_callback'))
  })

  test('should still offer changeHost when renewing from a standalone secondary site', async () => {
    const config = await getServerConfig()
    const anonymousAx = await axios()
    const { ax: adminAx } = await createUser('admin@test.com', true)
    const { user, ax } = await createUser('user3c@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test-standalone' })).data
    const owner = { type: 'organization', id: org.id, name: org.name }

    await anonymousAx.post('/api/sites',
      { _id: 'test_site_standalone', owner, host: '127.0.0.1:' + process.env.NGINX_PORT2, theme: { primaryColor: '#FF00FF' } },
      { params: { key: config.secretKeys.sites } })

    // flip the site to standalone (onlyLocal) so its users live there
    await adminAx.patch('/api/sites/test_site_standalone', { authMode: 'onlyLocal' })
    await testEnvAx.post('/clear-site-cache')

    const mail = await waitForMail(
      () => anonymousAx.post(`http://127.0.0.1:${process.env.NGINX_PORT2}/simple-directory/api/auth/action`, { email: 'user3c@test.com', action: 'changePassword', target: config.publicUrl + '/login' }),
      (m) => m.to === 'user3c@test.com' && m.link?.includes('action_token')
    )
    const actionToken = (new URL(mail.link)).searchParams.get('action_token')
    assert.ok(actionToken)

    // token must be a changeHost one: /password rejects it and /host accepts it
    await assert.rejects(ax.post(
      `/api/users/${user.id}/password`,
      { password: 'TestPassword01' },
      { params: { action_token: actionToken } }
    ), { status: 401 })

    await ax.post(
      `/api/users/${user.id}/host`,
      { host: '127.0.0.1:' + process.env.NGINX_PORT2 },
      { params: { action_token: actionToken } }
    )
  })

  test('should clear SAML identities when changing host', async () => {
    const config = await getServerConfig()
    const anonymousAx = await axios()
    const { ax: adminAx } = await createUser('admin@test.com', true)
    const { user, ax } = await createUser('user-saml-host@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test-standalone-saml' })).data
    const owner = { type: 'organization', id: org.id, name: org.name }

    // the user carries a saml2 identity bound to the source site's providers
    await testEnvAx.patch('/user/' + encodeURIComponent('user-saml-host@test.com'), { saml2: { 'test-provider': { sub: 'abc' } } })

    await anonymousAx.post('/api/sites',
      { _id: 'test_site_saml', owner, host: '127.0.0.1:' + process.env.NGINX_PORT2, theme: { primaryColor: '#FF00FF' } },
      { params: { key: config.secretKeys.sites } })
    await adminAx.patch('/api/sites/test_site_saml', { authMode: 'onlyLocal' })
    await testEnvAx.post('/clear-site-cache')

    const mail = await waitForMail(
      () => anonymousAx.post(`http://127.0.0.1:${process.env.NGINX_PORT2}/simple-directory/api/auth/action`, { email: 'user-saml-host@test.com', action: 'changePassword', target: config.publicUrl + '/login' }),
      (m) => m.to === 'user-saml-host@test.com' && m.link?.includes('action_token')
    )
    const actionToken = (new URL(mail.link)).searchParams.get('action_token')
    assert.ok(actionToken)

    await ax.post(
      `/api/users/${user.id}/host`,
      { host: '127.0.0.1:' + process.env.NGINX_PORT2 },
      { params: { action_token: actionToken } }
    )

    // the SSO identities were bound to the previous site, they must be gone after the host change
    const patched = (await adminAx.get(`/api/users/${user.id}`)).data
    assert.equal(patched.saml2, undefined)
  })

  test('should notify the owner of an account when a superadmin plans its deletion', async () => {
    const { ax: adminAx } = await createUser('admin@test.com', true)
    const { user } = await createUser('planned-deletion@test.com')
    const isDeletionMail = (m: any) => m.subject?.includes('Suppression de compte') || m.subject?.includes('deletion')

    const mail = await waitForMail(() => adminAx.patch('/api/users/' + user.id, { plannedDeletion: '2099-01-01' }), isDeletionMail)
    assert.equal(mail.to, 'planned-deletion@test.com')
    assert.equal(mail.user, user.name)
    assert.equal(new URL(mail.link).searchParams.get('email'), 'planned-deletion@test.com')

    // the account of a site logs in on its site, not where the superadmin is
    const host = '127.0.0.1:' + process.env.NGINX_PORT2
    await testEnvAx.patch('/user/planned-deletion@test.com', { host })
    const siteMail = await waitForMail(() => adminAx.patch('/api/users/' + user.id, { plannedDeletion: '2099-01-02' }), isDeletionMail)
    assert.equal(new URL(siteMail.link).host, host)
  })

  test('should count the login attempts on an email whatever its case', async () => {
    const attempts = (await getServerConfig()).authRateLimit.attempts
    const variants = ['case-limit@test.com', 'Case-Limit@test.com']
    const statuses = await Promise.all(Array.from({ length: attempts + 1 }, (_, i) => axios().post('/api/auth/password',
      { email: variants[i % 2], password: 'TestPasswd01' },
      { headers: { 'x-forwarded-for': `9.9.${i >> 8}.${i & 255}` }, validateStatus: () => true }).then((res: any) => res.status)))
    assert.equal(statuses.filter(s => s === 429).length, 1)
  })

  test('should accept the configured superadmin whatever the case of the email', async () => {
    const res = await axios().post('/api/auth/password', { email: '_Superadmin@test.com', password: 'Test1234' })
    assert.ok(res.data.includes('token_callback'))
  })

  test('should force a user to change their password after delay', async () => {
    const ax = await axios()
    await createUser('user4@test.com')
    let loginRes = (await ax.post('/api/auth/password', { email: 'user4@test.com', password: 'TestPasswd01' })).data
    assert.ok(loginRes.includes('token_callback'))

    // half a day later, still ok
    await testEnvAx.patch('/user/' + encodeURIComponent('user4@test.com'), { 'passwordUpdate.last': new Date(Date.now() - 1000 * 60 * 60 * 24 * 0.5).toISOString() })
    loginRes = (await ax.post('/api/auth/password', { email: 'user4@test.com', password: 'TestPasswd01' })).data
    assert.ok(loginRes.includes('token_callback'))

    // 2 days later, need to change password
    await testEnvAx.patch('/user/' + encodeURIComponent('user4@test.com'), { 'passwordUpdate.last': new Date(Date.now() - 1000 * 60 * 60 * 24 * 2).toISOString() })
    await assert.rejects(ax.post('/api/auth/password', { email: 'user4@test.com', password: 'TestPasswd01' }), { status: 400 })
  })
})
