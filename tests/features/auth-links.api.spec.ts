import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { axios, testEnvAx, waitForMail, getServerConfig } from '../support/axios.ts'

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
