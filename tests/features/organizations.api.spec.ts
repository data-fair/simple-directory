import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { testEnvAx, maildevAx, createUser, axiosAuth, deleteAllEmails, waitForMail, getServerConfig, axios } from '../support/axios.ts'
import jwt, { type JwtPayload } from 'jsonwebtoken'
import { MongoClient } from 'mongodb'

test.describe('organizations api', () => {
  test.beforeEach(async () => {
    await deleteAllEmails()
    await testEnvAx.delete('/')
    await testEnvAx.patch('/config', { multiRoles: false })
  })

  test('should create an organization', { tag: '@smoke' }, async () => {
    const { ax, user } = await createUser('test-org@test.com')
    const createdOrg = (await ax.post('/api/organizations', { name: 'test' })).data
    assert.equal(createdOrg.name, 'test')
    const freshUser = (await ax.get('/api/users/' + user.id)).data
    assert.equal(freshUser.organizations.length, 1)
    assert.equal(freshUser.organizations[0].id, createdOrg.id)
    assert.equal(freshUser.organizations[0].name, 'test')
    assert.equal(freshUser.organizations[0].role, 'admin')
  })

  test('should create an organization with departments', async () => {
    const { ax } = await createUser('test-org2@test.com')
    const createdOrg = (await ax.post('/api/organizations', { name: 'test', departments: [{ id: 'dep1', name: 'Department 1' }] })).data
    assert.equal(createdOrg.name, 'test')
    // list endpoint should not expose departments (select: id, name only)
    const listedOrg = (await ax.get('/api/organizations?id=' + createdOrg.id)).data.results[0]
    assert.ok(listedOrg)
    assert.ok(!listedOrg.departments)
    // detail endpoint should expose departments
    ax.setOrg(createdOrg.id)
    const detailedOrg = (await ax.get('/api/organizations/' + createdOrg.id)).data
    assert.equal(detailedOrg.departments.length, 1)
  })

  test('should count departments and refuse new ones beyond the limit', async () => {
    const { ax } = await createUser('test-dep-limits@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test dep limits', departments: [{ id: 'dep1', name: 'Department 1' }] })).data
    ax.setOrg(org.id)
    const { ax: adminAx } = await createUser('admin@test.com', true)

    // without a limit pushed by the limits service, departments are unlimited
    let limits = (await ax.get(`/api/limits/organization/${org.id}`)).data
    assert.deepEqual(limits.store_nb_departments, { limit: -1, consumption: 1 })

    await adminAx.post(`/api/limits/organization/${org.id}`, {
      lastUpdate: new Date().toISOString(),
      store_nb_members: { limit: 0, consumption: 0 },
      store_nb_departments: { limit: 2, consumption: 0 }
    })
    await ax.patch(`/api/organizations/${org.id}`, { departments: [{ id: 'dep1', name: 'Department 1' }, { id: '', name: 'Department 2' }] })
    limits = (await ax.get(`/api/limits/organization/${org.id}`)).data
    assert.deepEqual(limits.store_nb_departments, { limit: 2, consumption: 2 })
    await assert.rejects(
      ax.patch(`/api/organizations/${org.id}`, { departments: [{ id: 'dep1', name: 'Department 1' }, { id: 'department-2', name: 'Department 2' }, { id: '', name: 'Department 3' }] }),
      { status: 429 }
    )

    // 0 means none: an organization over its quota can still rename and remove its departments
    await adminAx.post(`/api/limits/organization/${org.id}`, {
      lastUpdate: new Date().toISOString(),
      store_nb_members: { limit: 0, consumption: 0 },
      store_nb_departments: { limit: 0, consumption: 0 }
    })
    await ax.patch(`/api/organizations/${org.id}`, { departments: [{ id: 'dep1', name: 'Renamed' }, { id: 'department-2', name: 'Department 2' }] })
    await ax.patch(`/api/organizations/${org.id}`, { departments: [{ id: 'dep1', name: 'Renamed' }] })
    await assert.rejects(
      ax.patch(`/api/organizations/${org.id}`, { departments: [{ id: 'dep1', name: 'Renamed' }, { id: '', name: 'Department 2' }] }),
      { status: 429 }
    )
    const orgInfo = (await ax.get(`/api/organizations/${org.id}`)).data
    assert.deepEqual(orgInfo.departments.map((d: any) => d.id), ['dep1'])
  })

  test('should refuse to create an organization with more departments than its limit', async () => {
    const { ax } = await createUser('test-dep-create-limits@test.com')
    const { quotas } = await getServerConfig()
    const departments = [{ id: 'dep1', name: 'Department 1' }, { id: 'dep2', name: 'Department 2' }]
    await testEnvAx.patch('/config', { quotas: { ...quotas, defaultMaxNbDepartments: 2 } })
    try {
      await assert.rejects(
        ax.post('/api/organizations', { name: 'test dep create limits', departments: [...departments, { id: 'dep3', name: 'Department 3' }] }),
        { status: 429 }
      )
      const org = (await ax.post('/api/organizations', { name: 'test dep create limits', departments })).data
      assert.equal(org.departments.length, 2)
    } finally {
      await testEnvAx.patch('/config', { quotas })
    }
  })

  test('should always generate the id of a new organization', async () => {
    const { ax } = await createUser('test-org-id@test.com')
    const { ax: adminAx } = await createUser('admin@test.com', true)
    for (const client of [ax, adminAx]) {
      await assert.rejects(client.post('/api/organizations', { id: 'test_org_id', name: 'test org id' }), { status: 400 })
    }
    assert.ok((await ax.post('/api/organizations', { name: 'test org id' })).data.id)
  })

  test('should count partners, pending invitations included, and refuse new ones beyond the limit', async () => {
    const { ax } = await createUser('test-partner-limits@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test partner limits' })).data
    ax.setOrg(org.id)
    const { ax: adminAx } = await createUser('admin@test.com', true)

    let limits = (await ax.get(`/api/limits/organization/${org.id}`)).data
    assert.deepEqual(limits.store_nb_partners, { limit: -1, consumption: 0 })

    await adminAx.post(`/api/limits/organization/${org.id}`, {
      lastUpdate: new Date().toISOString(),
      store_nb_members: { limit: 0, consumption: 0 },
      store_nb_partners: { limit: 1, consumption: 0 }
    })
    await ax.post(`/api/organizations/${org.id}/partners`, { name: 'Partner 1', contactEmail: 'test-partner-limits1@test.com' })
    limits = (await ax.get(`/api/limits/organization/${org.id}`)).data
    assert.deepEqual(limits.store_nb_partners, { limit: 1, consumption: 1 })
    await assert.rejects(
      ax.post(`/api/organizations/${org.id}/partners`, { name: 'Partner 2', contactEmail: 'test-partner-limits2@test.com' }),
      { status: 429 }
    )
    // re-inviting the same contact replaces the pending invitation, it does not consume a new slot
    await ax.post(`/api/organizations/${org.id}/partners`, { name: 'Partner 1', contactEmail: 'Test-Partner-Limits1@test.com' })
    const orgInfo = (await ax.get(`/api/organizations/${org.id}`)).data
    assert.equal(orgInfo.partners.length, 1)

    // an expired invitation can no longer be accepted, it frees its slot
    const mongoClient = await MongoClient.connect((await getServerConfig()).mongo.url)
    try {
      await mongoClient.db().collection('organizations').updateOne({ _id: org.id } as any, { $set: { 'partners.0.createdAt': new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString() } })
    } finally {
      await mongoClient.close()
    }
    limits = (await ax.get(`/api/limits/organization/${org.id}`)).data
    assert.deepEqual(limits.store_nb_partners, { limit: 1, consumption: 0 })
    await ax.post(`/api/organizations/${org.id}/partners`, { name: 'Partner 2', contactEmail: 'test-partner-limits2@test.com' })
    limits = (await ax.get(`/api/limits/organization/${org.id}`)).data
    assert.deepEqual(limits.store_nb_partners, { limit: 1, consumption: 1 })
    // re-inviting the expired contact would take a slot again, it is refused while the quota is full
    await assert.rejects(
      ax.post(`/api/organizations/${org.id}/partners`, { name: 'Partner 1', contactEmail: 'test-partner-limits1@test.com' }),
      { status: 429 }
    )
  })

  test('should invite a new partner in an organization', async () => {
    const config = await getServerConfig()

    const { ax } = await createUser('test-partners1@test.com')
    const org = (await ax.post('/api/organizations', { name: 'Org 1' })).data
    ax.setOrg(org.id)

    const mail = await waitForMail(
      () => ax.post(`/api/organizations/${org.id}/partners`, { name: 'Org 2', contactEmail: 'test-partners2@test.com' })
    )
    assert.ok(mail.link.startsWith(config.publicUrl + '/login?step=partnerInvitation&partner_invit_token='))
    const token = new URL(mail.link).searchParams.get('partner_invit_token')
    assert.ok(token)
    const tokenPayload = jwt.decode(token) as JwtPayload
    assert.equal(tokenPayload.o, org.id)
    assert.equal(tokenPayload.n, 'Org 2')
    assert.equal(tokenPayload.e, 'test-partners2@test.com')

    let orgInfo = (await ax.get('/api/organizations/' + org.id)).data
    assert.equal(orgInfo.partners.length, 1)
    assert.ok(orgInfo.partners[0].partnerId)
    assert.ok(!orgInfo.partners[0].id)
    // the contact email is still stored while the invitation is pending
    assert.equal(orgInfo.partners[0].contactEmail, 'test-partners2@test.com')

    const { ax: ax2 } = await createUser('test-partners2@test.com')
    const org2 = (await ax2.post('/api/organizations', { name: 'Org 2' })).data
    const axOrg2 = await axiosAuth({ email: 'test-partners2@test.com', org: org2.id })

    await axOrg2.post(`/api/organizations/${org.id}/partners/_accept`, { id: org2.id, contactEmail: 'test-partners2@test.com', token })

    orgInfo = (await ax.get('/api/organizations/' + org.id)).data
    assert.equal(orgInfo.partners.length, 1)
    assert.equal(orgInfo.partners[0].id, org2.id)
    assert.ok(orgInfo.partners[0].partnerId)
    // once the invitation workflow is finished, the contact email is no longer stored
    assert.ok(!orgInfo.partners[0].contactEmail)

    const userPartners = (await axOrg2.get(`/api/organizations/${org.id}/partners/_user-partners`)).data
    assert.equal(userPartners.length, 1)
    assert.equal(userPartners[0].id, org2.id)
    assert.equal(userPartners[0].name, org2.name)
  })

  test('should sync partner entries when the partner organization is renamed or deleted', async () => {
    const { ax: adminAx } = await createUser('admin@test.com', true)
    const { ax } = await createUser('test-partners-sync@test.com')
    const host = (await ax.post('/api/organizations', { name: 'Host org' })).data
    const partner = (await adminAx.post('/api/organizations', { name: 'Partner org' })).data
    await adminAx.post(`/api/organizations/${host.id}/partners/_create`, { id: partner.id })

    ax.setOrg(host.id)
    let hostInfo = (await ax.get('/api/organizations/' + host.id)).data
    assert.equal(hostInfo.partners.length, 1)
    assert.equal(hostInfo.partners[0].name, 'Partner org')

    await adminAx.patch('/api/organizations/' + partner.id, { name: 'Renamed partner' })
    hostInfo = (await ax.get('/api/organizations/' + host.id)).data
    assert.equal(hostInfo.partners[0].name, 'Renamed partner')

    await adminAx.delete('/api/organizations/' + partner.id)
    hostInfo = (await ax.get('/api/organizations/' + host.id)).data
    assert.equal(hostInfo.partners.length, 0)
  })

  test('should invite a partner with a redirect on a secondary site', async () => {
    const config = await getServerConfig()

    const { ax: adminAx } = await createUser('admin@test.com', true)
    const anonymousAx = await axios()
    const { ax } = await createUser('test-partners3@test.com')
    const org = (await ax.post('/api/organizations', { name: 'Org 3' })).data
    ax.setOrg(org.id)
    const owner = { type: 'organization', id: org.id, name: org.name }

    const mainHost = '127.0.0.1:' + process.env.NGINX_PORT2
    const secondaryHost = '127.0.0.1:' + process.env.NGINX_PORT3

    // the 2 sites get distinct branding so that we can tell which one the invitation mail was themed with
    await anonymousAx.post('/api/sites',
      { _id: 'test_partners_main', owner, host: mainHost, theme: { primaryColor: '#FF0000' } },
      { params: { key: config.secretKeys.sites } })
    const mainSite = (await adminAx.patch('/api/sites/test_partners_main',
      { isAccountMain: true, mails: { from: 'main@test.com', contact: 'main-contact@test.com' } })).data
    // this second site defaults to onlyOtherSite pointing at the main site
    await anonymousAx.post('/api/sites',
      { _id: 'test_partners_secondary', owner, host: secondaryHost, theme: { primaryColor: '#00FF00' } },
      { params: { key: config.secretKeys.sites } })
    const secondarySite = (await adminAx.patch('/api/sites/test_partners_secondary',
      { mails: { from: 'secondary@test.com', contact: 'secondary-contact@test.com' } })).data
    assert.notEqual(secondarySite.theme.colors.primary, mainSite.theme.colors.primary)
    await testEnvAx.post('/clear-site-cache')

    const mail = await waitForMail(
      () => ax.post(`/api/organizations/${org.id}/partners`, { name: 'Org 4', contactEmail: 'test-partners4@test.com', redirect: `http://${secondaryHost}/me/account` })
    )
    assert.ok(mail.link.startsWith(`http://${secondaryHost}/simple-directory/login?step=partnerInvitation&partner_invit_token=`))
    assert.equal(new URL(mail.link).searchParams.get('redirect'), `http://${secondaryHost}/me/account`)
    assert.ok(mail.subject.includes(secondaryHost))
    assert.ok(!mail.subject.includes(mainHost))
    assert.ok(mail.text.includes(secondaryHost))
    assert.ok(!mail.text.includes(mainHost))
    // the mail is themed with the secondary site, not with the site holding the accounts
    assert.equal(mail['theme.colors.primary'], secondarySite.theme.colors.primary)
    assert.equal(mail.contact, 'secondary-contact@test.com')

    const token = new URL(mail.link).searchParams.get('partner_invit_token')
    const { ax: ax2 } = await createUser('test-partners4@test.com')
    const org2 = (await ax2.post('/api/organizations', { name: 'Org 4' })).data
    const axOrg2 = await axiosAuth({ email: 'test-partners4@test.com', org: org2.id })

    await axOrg2.post(`/api/organizations/${org.id}/partners/_accept`, { id: org2.id, contactEmail: 'test-partners4@test.com', token })

    const orgInfo = (await ax.get('/api/organizations/' + org.id)).data
    assert.equal(orgInfo.partners.length, 1)
    assert.equal(orgInfo.partners[0].id, org2.id)
  })

  test('should let a superadmin manually create and delete a partnership', async () => {
    // org A owned by a normal user
    const { ax } = await createUser('test-screate-owner@test.com')
    const org = (await ax.post('/api/organizations', { name: 'Org A' })).data
    ax.setOrg(org.id)

    // org B owned by another normal user
    const { ax: axB } = await createUser('test-screate-partner@test.com')
    const orgB = (await axB.post('/api/organizations', { name: 'Org B' })).data

    // superadmin client
    const adminAx = await createUser('admin@test.com', true)

    // a normal org admin must NOT be able to use the superadmin endpoint
    await assert.rejects(
      ax.post(`/api/organizations/${org.id}/partners/_create`, { id: orgB.id }),
      (res: any) => res.status === 403
    )

    // superadmin creates an already-established partnership, no email sent
    await deleteAllEmails()
    await adminAx.ax.post(`/api/organizations/${org.id}/partners/_create`, { id: orgB.id })
    assert.equal((await maildevAx.get('/email')).data.length, 0)

    let orgInfo = (await ax.get(`/api/organizations/${org.id}`)).data
    assert.equal(orgInfo.partners.length, 1)
    assert.equal(orgInfo.partners[0].id, orgB.id)
    assert.equal(orgInfo.partners[0].name, 'Org B')
    assert.ok(orgInfo.partners[0].partnerId)
    // an established partnership does not store a contact email
    assert.ok(!orgInfo.partners[0].contactEmail)

    // creating the same partnership again is rejected
    await assert.rejects(
      adminAx.ax.post(`/api/organizations/${org.id}/partners/_create`, { id: orgB.id }),
      (res: any) => res.status === 400
    )

    // superadmin deletes it (not a member of org A)
    await adminAx.ax.delete(`/api/organizations/${org.id}/partners/${orgInfo.partners[0].partnerId}`)
    orgInfo = (await ax.get(`/api/organizations/${org.id}`)).data
    assert.equal(orgInfo.partners.length, 0)
  })

  test('should invite a user in orga and change his role', async () => {
    await getServerConfig()
    await testEnvAx.patch('/config', { alwaysAcceptInvitation: true })

    const { ax } = await createUser('test-owner1@test.com')
    const { ax: axMember, user: memberUser } = await createUser('test-member1@test.com')

    const org = (await ax.post('/api/organizations', { name: 'test' })).data
    ax.setOrg(org.id)
    await ax.post('/api/invitations', { id: org.id, name: org.name, email: 'test-member1@test.com', role: 'user' })

    const members = (await ax.get(`/api/organizations/${org.id}/members`)).data.results
    const newMember = members.find((m: any) => m.email === 'test-member1@test.com')
    assert.equal(newMember.role, 'user')

    // a simple member can list the members but not export them
    await axMember.post('/api/auth/keepalive')
    axMember.setOrg(org.id)
    assert.equal((await axMember.get(`/api/organizations/${org.id}/members`)).status, 200)
    await assert.rejects(axMember.get(`/api/organizations/${org.id}/members`, { params: { format: 'csv' } }), { status: 403 })
    assert.ok((await ax.get(`/api/organizations/${org.id}/members`, { params: { format: 'csv' } })).data.includes('test-member1@test.com'))

    // the member cannot change his own role as a simple user
    await assert.rejects(
      axMember.patch(`/api/organizations/${org.id}/members/${memberUser.id}`, { role: 'admin' }),
      { status: 403 })
    // the admin can
    await ax.patch(`/api/organizations/${org.id}/members/${memberUser.id}`, { role: 'admin' })
    const patchedMembers = (await ax.get(`/api/organizations/${org.id}/members`)).data.results
    const patchedMember = patchedMembers.find((m: any) => m.email === 'test-member1@test.com')
    assert.equal(patchedMember.role, 'admin')

    await testEnvAx.patch('/config', { alwaysAcceptInvitation: false })
  })

  test('should invite a user in orga in multiple departments', async () => {
    await getServerConfig()
    await testEnvAx.patch('/config', { alwaysAcceptInvitation: true })

    const { ax } = await createUser('test-owner2@test.com')

    const org = (await ax.post('/api/organizations', { name: 'test', departments: [{ id: 'dep1', name: 'Department 1' }, { id: 'dep2', name: 'Department 2' }] })).data
    ax.setOrg(org.id)
    await ax.post('/api/invitations', { id: org.id, name: org.name, department: 'dep1', email: 'test-member2@test.com', role: 'user' })

    let members = (await ax.get(`/api/organizations/${org.id}/members`)).data.results
    const newMember = members.find((m: any) => m.email === 'test-member2@test.com')
    assert.equal(newMember.department, 'dep1')
    assert.equal(newMember.departmentName, 'Department 1')
    assert.equal(newMember.role, 'user')

    await ax.post('/api/invitations', { id: org.id, name: org.name, department: 'dep2', email: 'test-member2@test.com', role: 'admin' })
    members = (await ax.get(`/api/organizations/${org.id}/members`)).data.results
    let newMembers = members.filter((m: any) => m.email === 'test-member2@test.com')
    assert.equal(newMembers.length, 2)
    assert.equal(newMembers[0].department, 'dep1')
    assert.equal(newMembers[0].departmentName, 'Department 1')
    assert.equal(newMembers[0].role, 'user')
    assert.equal(newMembers[1].department, 'dep2')
    assert.equal(newMembers[1].departmentName, 'Department 2')
    assert.equal(newMembers[1].role, 'admin')

    // empty filters (a cleared select in the UI) are ignored instead of matching nothing
    const allCount = (await ax.get(`/api/organizations/${org.id}/members`)).data.count
    assert.equal((await ax.get(`/api/organizations/${org.id}/members?role=&department=`)).data.count, allCount)
    assert.equal((await ax.get(`/api/organizations/${org.id}/members?role`)).data.count, allCount)

    await ax.delete(`/api/organizations/${org.id}/members/${newMembers[0].id}?department=dep2`)
    members = (await ax.get(`/api/organizations/${org.id}/members`)).data.results
    newMembers = members.filter((m: any) => m.email === 'test-member2@test.com')
    assert.equal(newMembers.length, 1)
    assert.equal(newMembers[0].department, 'dep1')
    assert.equal(newMembers[0].role, 'user')

    await assert.rejects(ax.patch(`/api/organizations/${org.id}/members/${newMembers[0].id}?dep=dep2`, { role: 'config', department: 'dep2' }), { status: 400 })
    await ax.patch(`/api/organizations/${org.id}/members/${newMembers[0].id}?department=dep1`, { role: 'admin', department: 'dep1' })
    members = (await ax.get(`/api/organizations/${org.id}/members`)).data.results
    newMembers = members.filter((m: any) => m.email === 'test-member2@test.com')
    assert.equal(newMembers.length, 1)
    assert.equal(newMembers[0].department, 'dep1')
    assert.equal(newMembers[0].role, 'admin')

    await assert.rejects(ax.post('/api/invitations', { id: org.id, name: org.name, email: 'test-member2@test.com', role: 'user' }), { status: 400 })
    await assert.rejects(ax.post('/api/invitations', { id: org.id, name: org.name, department: 'dep1', email: 'test-owner2@test.com', role: 'user' }), { status: 400 })
    await assert.rejects(ax.post('/api/invitations', { id: org.id, name: org.name, department: 'baddep', email: 'test-member2@test.com', role: 'user' }), { status: 404 })

    await testEnvAx.patch('/config', { alwaysAcceptInvitation: false })
  })

  test('should patch host and path of an organization', async () => {
    const { ax } = await createUser('test-org-host@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test host' })).data
    ax.setOrg(org.id)
    await assert.rejects(ax.patch(`/api/organizations/${org.id}`, { host: 'other-site.localhost' }), { status: 403 })
    await assert.rejects(ax.patch(`/api/organizations/${org.id}`, { path: '/other' }), { status: 403 })
    await ax.patch(`/api/organizations/${org.id}`, { name: 'renamed' })

    const { ax: adminAx } = await createUser('admin@test.com', true)
    const patched = (await adminAx.patch(`/api/organizations/${org.id}`, { host: 'other-site.localhost', path: '/other' })).data
    assert.equal(patched.host, 'other-site.localhost')
    assert.equal(patched.path, '/other')
  })

  test('should keep the admin role in the roles list of an organization', async () => {
    const { ax } = await createUser('test-org-roles@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test roles' })).data
    ax.setOrg(org.id)
    const roles = (await ax.get(`/api/organizations/${org.id}/roles`)).data
    await assert.rejects(ax.patch(`/api/organizations/${org.id}`, { roles: ['user'] }), { status: 400 })
    assert.deepEqual((await ax.get(`/api/organizations/${org.id}/roles`)).data, roles)
    await assert.rejects(ax.post('/api/organizations', { name: 'test roles 2', roles: ['user'] }), { status: 400 })

    // organization admins keep managing the other roles
    const patched = (await ax.patch(`/api/organizations/${org.id}`, { roles: [...roles, 'reader'] })).data
    assert.deepEqual(patched.roles, [...roles, 'reader'])
    const created = (await ax.post('/api/organizations', { name: 'test roles 3', roles: ['admin', 'user'] })).data
    assert.deepEqual(created.roles, ['admin', 'user'])

    const { ax: adminAx } = await createUser('admin@test.com', true)
    await assert.rejects(adminAx.patch(`/api/organizations/${org.id}`, { roles: ['user'] }), { status: 400 })
  })

  test('should reserve the roles labels to superadmins when organizations cannot manage them', async () => {
    const { ax } = await createUser('test-org-roles-labels@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test roles labels' })).data
    ax.setOrg(org.id)
    await testEnvAx.patch('/config', { manageRolesLabels: false })
    try {
      await assert.rejects(ax.patch(`/api/organizations/${org.id}`, { rolesLabels: { admin: 'Boss' } }), { status: 403 })
      await assert.rejects(ax.post('/api/organizations', { name: 'test roles labels 2', rolesLabels: { admin: 'Boss' } }), { status: 403 })
      const { ax: adminAx } = await createUser('admin@test.com', true)
      await adminAx.patch(`/api/organizations/${org.id}`, { rolesLabels: { admin: 'Boss' } })
    } finally {
      await testEnvAx.patch('/config', { manageRolesLabels: true })
    }
    await ax.patch(`/api/organizations/${org.id}`, { rolesLabels: { admin: 'Gestionnaire' } })
  })

  test('should let a department admin export the members of their department only', async () => {
    await getServerConfig()
    await testEnvAx.patch('/config', { alwaysAcceptInvitation: true })
    const { ax: owner } = await createUser('test-owner-depexport@test.com')
    await createUser('test-depadmin-depexport@test.com')
    await createUser('test-member1-depexport@test.com')
    await createUser('test-member2-depexport@test.com')
    const org = (await owner.post('/api/organizations', { name: 'test', departments: [{ id: 'dep1', name: 'Department 1' }, { id: 'dep2', name: 'Department 2' }] })).data
    owner.setOrg(org.id)
    await owner.post('/api/invitations', { id: org.id, name: org.name, department: 'dep1', email: 'test-depadmin-depexport@test.com', role: 'admin' })
    await owner.post('/api/invitations', { id: org.id, name: org.name, department: 'dep1', email: 'test-member1-depexport@test.com', role: 'user' })
    await owner.post('/api/invitations', { id: org.id, name: org.name, department: 'dep2', email: 'test-member2-depexport@test.com', role: 'user' })

    const depAdmin = await axiosAuth({ email: 'test-depadmin-depexport@test.com', org: org.id, dep: 'dep1' })
    depAdmin.setOrg(org.id, 'dep1')

    const csv: string = (await depAdmin.get(`/api/organizations/${org.id}/members`, { params: { format: 'csv', department: 'dep1' } })).data
    assert.equal(csv.replace(/^\uFEFF/, '').split('\n')[0], 'name;email;role;department;departmentName')
    assert.ok(csv.includes('test-member1-depexport@test.com;user;dep1;Department 1'))
    assert.ok(!csv.includes('test-member2-depexport@test.com'))

    await assert.rejects(depAdmin.get(`/api/organizations/${org.id}/members`, { params: { format: 'csv' } }), { status: 403 })
    await assert.rejects(depAdmin.get(`/api/organizations/${org.id}/members`, { params: { format: 'csv', department: 'dep2' } }), { status: 403 })
    await assert.rejects(depAdmin.get(`/api/organizations/${org.id}/members`, { params: { format: 'csv', department: 'dep1,dep2' } }), { status: 403 })

    // the organization admin exports every department
    const fullCsv: string = (await owner.get(`/api/organizations/${org.id}/members`, { params: { format: 'csv' } })).data
    assert.ok(fullCsv.includes('test-member1-depexport@test.com') && fullCsv.includes('test-member2-depexport@test.com'))
  })

  test('should patch the department of a member', async () => {
    await getServerConfig()
    await testEnvAx.patch('/config', { alwaysAcceptInvitation: true })
    const { ax: owner } = await createUser('test-owner-depmove@test.com')
    const { user: depAdminUser } = await createUser('test-depadmin-depmove@test.com')
    const { user: memberUser } = await createUser('test-member-depmove@test.com')
    const org = (await owner.post('/api/organizations', { name: 'test', departments: [{ id: 'dep1', name: 'Department 1' }, { id: 'dep2', name: 'Department 2' }] })).data
    owner.setOrg(org.id)
    await owner.post('/api/invitations', { id: org.id, name: org.name, department: 'dep1', email: 'test-depadmin-depmove@test.com', role: 'admin' })
    await owner.post('/api/invitations', { id: org.id, name: org.name, department: 'dep1', email: 'test-member-depmove@test.com', role: 'user' })

    const depAdmin = await axiosAuth({ email: 'test-depadmin-depmove@test.com', org: org.id, dep: 'dep1' })
    depAdmin.setOrg(org.id, 'dep1')

    // department changes are made by the organization admin
    await assert.rejects(depAdmin.patch(`/api/organizations/${org.id}/members/${depAdminUser.id}?department=dep1`, { role: 'admin' }), { status: 403 })
    await assert.rejects(depAdmin.patch(`/api/organizations/${org.id}/members/${memberUser.id}?department=dep1`, { role: 'admin' }), { status: 403 })
    await assert.rejects(depAdmin.patch(`/api/organizations/${org.id}/members/${memberUser.id}?department=dep1`, { role: 'admin', department: 'dep2' }), { status: 403 })

    // role changes inside the department
    await depAdmin.patch(`/api/organizations/${org.id}/members/${memberUser.id}?department=dep1`, { role: 'admin', department: 'dep1' })

    const members = (await owner.get(`/api/organizations/${org.id}/members`)).data.results
    assert.deepEqual(
      members.map((m: any) => [m.email, m.role, m.department ?? null]).sort(),
      [
        ['test-depadmin-depmove@test.com', 'admin', 'dep1'],
        ['test-member-depmove@test.com', 'admin', 'dep1'],
        ['test-owner-depmove@test.com', 'admin', null]
      ]
    )

    // department change by the organization admin
    await owner.patch(`/api/organizations/${org.id}/members/${memberUser.id}?department=dep1`, { role: 'user', department: 'dep2' })

    await testEnvAx.patch('/config', { alwaysAcceptInvitation: false })
  })

  test('multi-roles: changing a membership to a role the member already has merges them', async () => {
    await testEnvAx.patch('/config', { alwaysAcceptInvitation: true, multiRoles: true })
    try {
      const { ax } = await createUser('test-owner-mr1@test.com')
      const { ax: axMember, user: member } = await createUser('test-member-mr1@test.com')
      const org = (await ax.post('/api/organizations', { name: 'test' })).data
      ax.setOrg(org.id)
      await ax.post('/api/invitations', { id: org.id, name: org.name, email: member.email, role: 'user' })
      await ax.post('/api/invitations', { id: org.id, name: org.name, email: member.email, role: 'admin' })

      await ax.patch(`/api/organizations/${org.id}/members/${member.id}`, { role: 'admin' }, { params: { role: 'user' } })
      const memberships = (await axMember.get(`/api/users/${member.id}`)).data.organizations.filter((o: any) => o.id === org.id)
      assert.deepEqual(memberships.map((o: any) => o.role), ['admin'])
    } finally {
      await testEnvAx.patch('/config', { alwaysAcceptInvitation: false, multiRoles: false })
    }
  })

  test('multi-roles: moving a membership to another department keeps the other memberships', async () => {
    await testEnvAx.patch('/config', { alwaysAcceptInvitation: true, multiRoles: true })
    try {
      const { ax } = await createUser('test-owner-mr2@test.com')
      const { ax: axMember, user: member } = await createUser('test-member-mr2@test.com')
      // the member administers an organization of their own
      const ownOrg = (await axMember.post('/api/organizations', { name: 'own' })).data
      const org = (await ax.post('/api/organizations', { name: 'test', departments: [{ id: 'dep1', name: 'Department 1' }, { id: 'dep2', name: 'Department 2' }] })).data
      ax.setOrg(org.id)
      await ax.post('/api/invitations', { id: org.id, name: org.name, department: 'dep1', email: member.email, role: 'user' })

      await ax.patch(`/api/organizations/${org.id}/members/${member.id}`, { role: 'user', department: 'dep2' }, { params: { role: 'user', department: 'dep1' } })
      const memberships = (await axMember.get(`/api/users/${member.id}`)).data.organizations
        .map((o: any) => `${o.id}/${o.department ?? ''}/${o.role}`).sort()
      assert.deepEqual(memberships, [`${org.id}/dep2/user`, `${ownOrg.id}//admin`].sort())
    } finally {
      await testEnvAx.patch('/config', { alwaysAcceptInvitation: false, multiRoles: false })
    }
  })

  test('should send emails based on roles and departments', async () => {
    await getServerConfig()
    await testEnvAx.patch('/config', { alwaysAcceptInvitation: true })

    const { ax } = await createUser('owner@test.com')

    const org = (await ax.post('/api/organizations', { name: 'test', departments: [{ id: 'dep1', name: 'Department 1' }, { id: 'dep2', name: 'Department 2' }] })).data
    ax.setOrg(org.id)
    await ax.post('/api/invitations', { id: org.id, name: org.name, department: 'dep1', email: 'user1dep1@test.com', role: 'user' })
    await ax.post('/api/invitations', { id: org.id, name: org.name, department: 'dep1', email: 'admin1dep1@test.com', role: 'admin' })
    await ax.post('/api/invitations', { id: org.id, name: org.name, department: 'dep2', email: 'user1dep2@test.com', role: 'user' })
    await ax.post('/api/invitations', { id: org.id, name: org.name, department: 'dep2', email: 'admin1dep2@test.com', role: 'admin' })
    await ax.post('/api/invitations', { id: org.id, name: org.name, email: 'user1@test.com', role: 'user' })
    await ax.post('/api/invitations', { id: org.id, name: org.name, email: 'admin1@test.com', role: 'admin' })

    const members = (await ax.get(`/api/organizations/${org.id}/members`)).data.results

    const sendEmails = async (to: any, subject: string) => {
      await deleteAllEmails()
      const res = await ax.post('/api/mails',
        { to, subject, text: '' },
        { params: { key: 'testkey' } }
      )
      assert.equal(res.status, 200)
      await new Promise(resolve => setTimeout(resolve, 50))
      return ((await maildevAx.get('/email')).data).filter((m: any) => m.subject === subject)
    }

    let emails = await sendEmails(
      [{ type: 'user', id: members.find((m: any) => m.email === 'admin1@test.com').id }],
      'test-email-user'
    )
    assert.equal(emails.length, 1)
    assert.equal(emails[0].envelope.to[0].address, 'admin1@test.com')

    emails = await sendEmails(
      [{ type: 'organization', id: org.id }],
      'test-email-root-users'
    )
    assert.equal(emails.length, 1)
    assert.equal(emails[0].to.length, 3)
    assert.ok(emails[0].to.find((t: any) => t.address === 'owner@test.com'))
    assert.ok(emails[0].to.find((t: any) => t.address === 'user1@test.com'))
    assert.ok(emails[0].to.find((t: any) => t.address === 'admin1@test.com'))

    emails = await sendEmails(
      [{ type: 'organization', id: org.id, role: 'admin' }],
      'test-email-root-admin'
    )
    assert.equal(emails.length, 1)
    assert.equal(emails[0].to.length, 2)
    assert.ok(emails[0].to.find((t: any) => t.address === 'owner@test.com'))
    assert.ok(emails[0].to.find((t: any) => t.address === 'admin1@test.com'))

    emails = await sendEmails(
      [{ type: 'organization', id: org.id, department: '*' }],
      'test-email-all-deps'
    )
    assert.equal(emails.length, 1)
    assert.equal(emails[0].to.length, 7)

    emails = await sendEmails(
      [{ type: 'organization', id: org.id, department: 'dep1', role: 'admin' }],
      'test-email-admin-dep1'
    )
    assert.equal(emails.length, 1)
    assert.equal(emails[0].to.length, 1)
    assert.ok(emails[0].to.find((t: any) => t.address === 'admin1dep1@test.com'))

    const membersEmail1 = (await ax.get(`/api/organizations/${org.id}/members`, {
      params: { email: 'owner@test.com' }
    })).data.results
    assert.equal(membersEmail1.length, 1)

    const membersEmail2 = (await ax.get(`/api/organizations/${org.id}/members`, {
      params: { email: 'owner@test.com,admin1@test.com' }
    })).data.results
    assert.equal(membersEmail2.length, 2)

    const memberEmails3Insensitive = (await ax.get(`/api/organizations/${org.id}/members`, {
      params: { email: 'Owner@Test.com,admin1@' }
    })).data.results
    assert.equal(memberEmails3Insensitive.length, 1)

    const memberEmails3Insensitive2 = (await ax.get(`/api/organizations/${org.id}/members`, {
      params: { email: 'Owner@Test.com,admin1@test.COM' }
    })).data.results
    assert.equal(memberEmails3Insensitive2.length, 2)
  })

  test('should recompute the member count of an organization when a member is deleted', async () => {
    const { ax, user } = await createUser('nb-members@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test nb members' })).data
    ax.setOrg(org.id)

    // reading the limits is what creates the denormalized counter
    const limits = (await ax.get(`/api/limits/organization/${org.id}`)).data
    assert.equal(limits.store_nb_members.consumption, 1)

    const adminAx = await createUser('admin@test.com', true)
    await adminAx.ax.delete(`/api/users/${user.id}`)

    const orgLimits = (await adminAx.ax.get('/api/limits', { params: { type: 'organization', id: org.id } })).data.results[0]
    assert.equal(orgLimits.store_nb_members.consumption, 0)

    // the creator is deleted above, so DELETE /api/test-env cannot scope this org by created.id
    // any more -- drop it here, or it accumulates across runs and pollutes name-based org searches
    await adminAx.ax.delete(`/api/organizations/${org.id}`)
  })

  test('should recompute the member count of an organization when the cleanup cron deletes a member', async () => {
    const { ax } = await createUser('nb-members-cron@test.com')
    const org = (await ax.post('/api/organizations', { name: 'test nb members cron' })).data
    ax.setOrg(org.id)

    const limits = (await ax.get(`/api/limits/organization/${org.id}`)).data
    assert.equal(limits.store_nb_members.consumption, 1)

    // a planned deletion in the past makes the cron hard-delete the user on its next run
    await testEnvAx.patch('/user/nb-members-cron@test.com', { plannedDeletion: '2020-01-01' })
    await testEnvAx.post('/run-user-cleanup')

    const adminAx = await createUser('admin@test.com', true)
    const orgLimits = (await adminAx.ax.get('/api/limits', { params: { type: 'organization', id: org.id } })).data.results[0]
    assert.equal(orgLimits.store_nb_members.consumption, 0)

    // the creator is deleted above, so DELETE /api/test-env cannot scope this org by created.id
    // any more -- drop it here, or it accumulates across runs and pollutes name-based org searches
    await adminAx.ax.delete(`/api/organizations/${org.id}`)
  })
})
