import { test, expect } from '../support/e2e-fixtures.ts'
import { strict as assert } from 'node:assert'
import { axios, getServerConfig, testEnvAx, waitForMail } from '../support/axios.ts'

test.describe('Login page', () => {
  test('the continue button of a logged in step leads to a registered site with the session', async ({ page, appUrl, loginAs }) => {
    const host2 = '127.0.0.1:' + process.env.NGINX_PORT2
    const config = await getServerConfig()
    await (await axios()).post('/api/sites', {
      _id: 'test_continue_site',
      owner: { type: 'organization', id: 'test_continue_org', name: 'Continue org' },
      host: host2,
      theme: { primaryColor: '#FF00FF' }
    }, { params: { key: config.secretKeys.sites } })
    await testEnvAx.post('/clear-site-cache')

    await loginAs('test-continue@test.com')
    const target = `http://${host2}/simple-directory/me`
    await page.goto(appUrl('/login?step=plannedDeletion&redirect=' + encodeURIComponent(target)))
    await page.getByRole('link', { name: /continu/i }).or(page.getByRole('button', { name: /continu/i })).first().click()
    await page.waitForURL(target)

    const me = await page.request.get(`http://${host2}/simple-directory/api/auth/me`)
    expect(me.status()).toBe(200)
    expect((await me.json()).email).toBe('test-continue@test.com')
  })

  test('the continue button of a logged in step follows a redirect only where a login redirect is allowed', async ({ page, appUrl, loginAs }) => {
    await loginAs('test-redirect@test.com')
    const offSite: string[] = []
    await page.route('https://other.example/**', (route) => { offSite.push(route.request().url()); return route.abort() })

    await page.goto(appUrl('/login?step=plannedDeletion&redirect=' + encodeURIComponent('https://other.example/x')))
    const meUrl = new URL(appUrl('/me'), page.url()).href
    await page.getByRole('link', { name: /continu/i }).or(page.getByRole('button', { name: /continu/i })).first().click()
    // refused by the server: the default page instead
    await page.waitForURL(meUrl)
    assert.deepEqual(offSite, [])

    await page.goto(appUrl('/login?step=plannedDeletion&redirect=' + encodeURIComponent(meUrl)))
    await page.getByRole('link', { name: /continu/i }).or(page.getByRole('button', { name: /continu/i })).first().click()
    await page.waitForURL(meUrl)
  })

  test('renders login form', async ({ page, appUrl }) => {
    await page.goto(appUrl('/login'))
    // The login page has delayedRendering that waits for auth providers to load
    await expect(page.locator('input[name="email"]')).toBeVisible({ timeout: 10_000 })
    await expect(page.locator('input[name="password"]')).toBeVisible()
  })

  test('login with email and password', { tag: '@smoke' }, async ({ page, appUrl }) => {
    await testEnvAx.post('/seed')

    await page.goto(appUrl('/login'))
    await expect(page.locator('input[name="email"]')).toBeVisible({ timeout: 10_000 })
    // the form is v-show-hidden until the auth providers load, and vuetify's autofocus
    // (useAutofocus) focuses the email field 50ms AFTER it intersects -- so it is visible
    // before that focus lands. Wait for it: landing mid-fill steals focus back from the
    // password field and the keystrokes get appended to the email address instead.
    await expect(page.locator('input[name="email"]')).toBeFocused()
    await page.locator('input[name="email"]').fill('dmeadus0@answers.com')
    await page.locator('input[name="password"]').fill('TestPasswd01')
    await page.locator('input[name="password"]').press('Enter')

    // After login, should redirect away from login page
    await page.waitForURL(/\/simple-directory\/(?!login)/, { timeout: 10_000 })
    // Verify we're authenticated by checking the /me page
    await page.goto(appUrl('/me'))
    await expect(page.locator('input[name="email"]')).toHaveValue('dmeadus0@answers.com', { timeout: 10_000 })
  })

  test('login with wrong password shows error', async ({ page, appUrl }) => {
    await testEnvAx.post('/seed')

    await page.goto(appUrl('/login'))
    await expect(page.locator('input[name="email"]')).toBeVisible({ timeout: 10_000 })
    // the form is v-show-hidden until the auth providers load, and vuetify's autofocus
    // (useAutofocus) focuses the email field 50ms AFTER it intersects -- so it is visible
    // before that focus lands. Wait for it: landing mid-fill steals focus back from the
    // password field and the keystrokes get appended to the email address instead.
    await expect(page.locator('input[name="email"]')).toBeFocused()
    await page.locator('input[name="email"]').fill('dmeadus0@answers.com')
    await page.locator('input[name="password"]').fill('WrongPassword1')
    await page.locator('input[name="password"]').press('Enter')

    // Should show an error alert
    await expect(page.locator('.v-alert')).toBeVisible({ timeout: 10_000 })
  })

  test('superadmin is offered admin mode at login and can accept', async ({ page, appUrl }) => {
    await testEnvAx.post('/seed')

    await page.goto(appUrl('/login'))
    await expect(page.locator('input[name="email"]')).toBeVisible({ timeout: 10_000 })
    // the form is v-show-hidden until the auth providers load, and vuetify's autofocus
    // (useAutofocus) focuses the email field 50ms AFTER it intersects -- so it is visible
    // before that focus lands. Wait for it: landing mid-fill steals focus back from the
    // password field and the keystrokes get appended to the email address instead.
    await expect(page.locator('input[name="email"]')).toBeFocused()
    await page.locator('input[name="email"]').fill('admin@test.com')
    await page.locator('input[name="password"]').fill('TestPasswd01')
    await page.locator('input[name="password"]').press('Enter')

    // the admin mode proposal step appears (no redirect yet)
    const acceptBtn = page.getByRole('button', { name: /mode administration|admin mode/i })
    await expect(acceptBtn).toBeVisible({ timeout: 10_000 })
    // a click while the step still slides in can miss the button
    await expect(page.locator('.v-window-x-transition-enter-active')).toHaveCount(0)
    await acceptBtn.click()

    // accepted: logged in (no 2FA configured on the seeded admin in the dev env)
    await page.waitForURL(/\/simple-directory\/(?!login)/, { timeout: 10_000 })
  })

  test('superadmin can decline admin mode and get a normal session', async ({ page, appUrl }) => {
    await testEnvAx.post('/seed')

    await page.goto(appUrl('/login'))
    await expect(page.locator('input[name="email"]')).toBeVisible({ timeout: 10_000 })
    // the form is v-show-hidden until the auth providers load, and vuetify's autofocus
    // (useAutofocus) focuses the email field 50ms AFTER it intersects -- so it is visible
    // before that focus lands. Wait for it: landing mid-fill steals focus back from the
    // password field and the keystrokes get appended to the email address instead.
    await expect(page.locator('input[name="email"]')).toBeFocused()
    await page.locator('input[name="email"]').fill('admin@test.com')
    await page.locator('input[name="password"]').fill('TestPasswd01')
    await page.locator('input[name="password"]').press('Enter')

    const declineBtn = page.getByRole('button', { name: /session normale|normal session/i })
    await expect(declineBtn).toBeVisible({ timeout: 10_000 })
    // a click while the step still slides in can miss the button
    await expect(page.locator('.v-window-x-transition-enter-active')).toHaveCount(0)
    await declineBtn.click()

    await page.waitForURL(/\/simple-directory\/(?!login)/, { timeout: 10_000 })
  })

  test('create new user account', async ({ page, appUrl }) => {
    // Navigate directly to the create user step via URL param
    await page.goto(appUrl('/login?step=createUser'))

    // the email field is focused twice, by its autofocus attribute then by Vuetify 50 ms after it
    // shows: the second one can send the password to the email field, so fill until the values hold
    const email = page.locator('input[name="createuser-email"]')
    const password = page.locator('input[name="newUserPassword"]')
    const password2 = page.locator('input[name="newUserPassword2"]')
    await expect(email).toBeFocused({ timeout: 10_000 })
    await expect(async () => {
      await email.fill('newuser@test.com')
      await password.fill('TestPasswd01')
      await password2.fill('TestPasswd01')
      await expect(email).toHaveValue('newuser@test.com', { timeout: 500 })
      await expect(password).toHaveValue('TestPasswd01', { timeout: 500 })
      await expect(password2).toHaveValue('TestPasswd01', { timeout: 500 })
    }).toPass({ timeout: 10_000 })

    // Start listening for confirmation email before submitting
    const mailPromise = waitForMail(
      () => password2.press('Enter'),
      (m) => m.to === 'newuser@test.com'
    )

    const mail = await mailPromise
    expect(mail.to).toBe('newuser@test.com')
    expect(mail.link).toContain('token_callback')
  })
})
