import { test, expect } from '../support/e2e-fixtures.ts'
import { axios, axiosAuth, createUser, getServerConfig, testEnvAx } from '../support/axios.ts'

// The departments and partners sections of the organization page follow the quotas of the organization, the same
// on the main back-office and on another site: a limit of 0 hides a section, unless the organization already has
// entries in it.
test.describe('Departments and partners sections follow the quotas', () => {
  const host2 = '127.0.0.1:' + process.env.NGINX_PORT2
  const siteDirectoryUrl = `http://${host2}/simple-directory`
  let org: any

  const pushLimits = async (departments: number, partners: number) => {
    const config = await getServerConfig()
    await (await axios()).post(`/api/limits/organization/${org.id}`, {
      lastUpdate: new Date().toISOString(),
      store_nb_members: { limit: -1, consumption: 0 },
      store_nb_departments: { limit: departments, consumption: 0 },
      store_nb_partners: { limit: partners, consumption: 0 }
    }, { params: { key: config.secretKeys.limits } })
  }

  const departmentsHeading = (page: any) => page.getByRole('heading', { name: /Départements/ })
  const partnersHeading = (page: any) => page.getByRole('heading', { name: /Organisations partenaires/ })

  test.beforeEach(async () => {
    const adminAx = await axiosAuth({ email: '_superadmin@test.com', password: 'Test1234', adminMode: true })
    org = (await adminAx.post('/api/organizations', { name: 'test_quota_sections_org' })).data
  })

  test('on the main back-office, a limit of 0 hides the sections and a positive one shows them', async ({ page, appUrl }) => {
    await createUser('quota-admin@test.com')
    await testEnvAx.patch('/user/quota-admin@test.com', { organizations: [{ id: org.id, name: org.name, role: 'admin' }] })
    await pushLimits(0, 0)

    const res = await (await axios()).post('/api/auth/password', { email: 'quota-admin@test.com', password: 'TestPasswd01', org: org.id })
    await page.goto(res.data)
    await page.goto(appUrl(`/organization/${org.id}`))
    await expect(page.getByRole('heading', { name: /Membres/ }).first()).toBeVisible({ timeout: 15_000 })
    await expect(departmentsHeading(page)).toHaveCount(0)
    await expect(partnersHeading(page)).toHaveCount(0)
    await expect(page.locator('#df-navigation-right-target').getByText('Départements')).toHaveCount(0)

    await pushLimits(2, 1)
    await page.reload()
    await expect(departmentsHeading(page)).toBeVisible({ timeout: 15_000 })
    await expect(partnersHeading(page)).toBeVisible()
  })

  test('on another site, the quotas unlock the sections for the admin of an organization that does not own it', async ({ page }) => {
    // the site belongs to another organization
    const config = await getServerConfig()
    const adminAx = await axiosAuth({ email: '_superadmin@test.com', password: 'Test1234', adminMode: true })
    const siteOwner = (await adminAx.post('/api/organizations', { name: 'test_quota_sections_site_owner' })).data
    await (await axios()).post('/api/sites',
      { _id: 'test_quota_sections', owner: { type: 'organization', id: siteOwner.id, name: siteOwner.name }, host: host2, theme: { primaryColor: '#FF00FF' } },
      { params: { key: config.secretKeys.sites } })
    // its own accounts, so the admin of the organization signs up on it
    await adminAx.patch('/api/sites/test_quota_sections', { authMode: 'onlyLocal' })
    await testEnvAx.post('/clear-site-cache')

    await createUser('quota-site-admin@test.com', false, 'TestPasswd01', siteDirectoryUrl)
    await testEnvAx.patch('/user/quota-site-admin@test.com', { organizations: [{ id: org.id, name: org.name, role: 'admin' }] })
    await pushLimits(2, 1)

    const res = await (await axios()).post(`${siteDirectoryUrl}/api/auth/password`, { email: 'quota-site-admin@test.com', password: 'TestPasswd01', org: org.id })
    await page.goto(res.data)
    await page.waitForURL(new RegExp(host2))
    await page.goto(`${siteDirectoryUrl}/organization/${org.id}`)
    await expect(departmentsHeading(page)).toBeVisible({ timeout: 15_000 })
    await expect(partnersHeading(page)).toBeVisible()

    // a quota lowered to 0 keeps the existing departments visible, so they can still be removed
    await adminAx.patch(`/api/organizations/${org.id}`, { departments: [{ id: 'dep1', name: 'Department 1' }] })
    await pushLimits(0, 0)
    await page.reload()
    await expect(departmentsHeading(page)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Department 1')).toBeVisible()
    await expect(partnersHeading(page)).toHaveCount(0)
  })
})
