import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { axios, testEnvAx, waitForMail, getServerConfig, createUser } from '../support/axios.ts'

const actionMail = async (target: string) => {
  const ax = await axios()
  return waitForMail(
    () => ax.post('/api/auth/action', { email: 'dmeadus0@answers.com', action: 'changePassword', target }),
    (m) => m.to === 'dmeadus0@answers.com' && m.link?.includes('action_token')
  )
}

test.describe('Links of the authentication emails and redirects', () => {
  test.beforeEach(async () => {
    await testEnvAx.delete('/')
    await testEnvAx.post('/seed')
  })

  test('an action link keeps a target on the login page of the current site', async () => {
    const config = await getServerConfig()
    const target = config.publicUrl + '/login?redirect=' + encodeURIComponent(config.publicUrl + '/me')
    const link = new URL((await actionMail(target)).link)
    assert.equal(link.origin + link.pathname, config.publicUrl + '/login')
    assert.equal(link.searchParams.get('redirect'), config.publicUrl + '/me')
    assert.ok(link.searchParams.get('action_token'))
  })

  test('an action link never points outside of the current site', async () => {
    const config = await getServerConfig()
    const publicUrl = new URL(config.publicUrl)
    for (const target of [
      'https://other.example/simple-directory/login',
      `${publicUrl.protocol}//${publicUrl.hostname}.other.example${publicUrl.port ? ':' + publicUrl.port : ''}${publicUrl.pathname}/login`,
      `${publicUrl.origin}0${publicUrl.pathname}/login`,
      `${publicUrl.origin}/other-service/login`
    ]) {
      const link = new URL((await actionMail(target)).link)
      assert.equal(link.origin + link.pathname, config.publicUrl + '/login', `target ${target} was kept`)
    }
  })

  test('a form login redirects only where a login redirect is allowed', async () => {
    const config = await getServerConfig()
    const ax = await axios()
    const form = (redirect: string) => ax.post('/api/auth/password', new URLSearchParams({ email: 'dmeadus0@answers.com', password: 'TestPasswd01' }), {
      params: { redirect },
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      validateStatus: () => true
    })
    const refused = await form('https://other.example/')
    assert.equal(refused.status, 400)
    assert.ok(!refused.headers['set-cookie']?.some((c: string) => c.startsWith('id_token=') && !c.startsWith('id_token=;')))
    const accepted = await form(config.publicUrl + '/me')
    assert.equal(accepted.status, 302)
    assert.equal(accepted.headers.location, config.publicUrl + '/me')
  })

  test('the email of a passwordless login of an unknown address keeps its link on the current site', async () => {
    const config = await getServerConfig()
    const ax = await axios()
    for (const [redirect, expected] of [['https://other.example/', config.publicUrl + '/me'], [config.publicUrl + '/me?x=1', config.publicUrl + '/me?x=1']]) {
      const mail = await waitForMail(
        () => ax.post('/api/auth/passwordless', { email: 'unknown-address@test.com' }, { params: { redirect } }),
        (m) => m.to === 'unknown-address@test.com'
      )
      assert.ok(!JSON.stringify(mail).includes('other.example'), `redirect ${redirect} reached the mail`)
      assert.ok(JSON.stringify(mail).includes(expected), `redirect ${redirect} lost`)
    }
  })

  test('an invitation or a partner invitation only redirects to a known site', async () => {
    const config = await getServerConfig()
    const { ax } = await createUser('test-inviter@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test' })).data
    ax.setOrg(org.id)
    const invitation = { id: org.id, name: org.name, email: 'test-invited@test.com', role: 'user' }
    await assert.rejects(ax.post('/api/invitations', { ...invitation, redirect: 'https://other.example/' }), { status: 400 })
    await assert.rejects(ax.post(`/api/organizations/${org.id}/partners`, { name: 'partner', contactEmail: 'test-partner@test.com', redirect: 'https://other.example/' }), { status: 400 })
    const mail = await waitForMail(() => ax.post('/api/invitations', { ...invitation, redirect: config.publicUrl + '/me' }))
    assert.ok(mail.link && !mail.link.includes('other.example'))
  })

  test('a login redirect is refused on an url that only shares a prefix with the current site', async () => {
    const config = await getServerConfig()
    const ax = await axios()
    const publicUrl = new URL(config.publicUrl)
    await assert.rejects(
      ax.post('/api/auth/password', { email: 'dmeadus0@answers.com', password: 'TestPasswd01' }, { params: { redirect: `${publicUrl.origin}0/` } }),
      { status: 400 }
    )
    const callbackUrl = (await ax.post('/api/auth/password', { email: 'dmeadus0@answers.com', password: 'TestPasswd01' }, { params: { redirect: `${publicUrl.origin}/data-fair/` } })).data
    assert.ok(callbackUrl.includes('token_callback'))
  })
})
