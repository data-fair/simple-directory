import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { axios, axiosAuth, testEnvAx } from '../support/axios.ts'
import { initMongo, closeMongo } from '../support/unit.ts'

test.describe('health', () => {
  test.beforeEach(async () => {
    await testEnvAx.delete('/')
  })

  test('ping answers ok without cache', async () => {
    const res = await axios().get('/api/ping')
    assert.equal(res.status, 200)
    assert.equal(res.data, 'ok')
    assert.match(String(res.headers['cache-control']), /no-store/)
  })

  test('admin status lists the own dependencies of the service', async () => {
    await assert.rejects(axios().get('/api/admin/status'), (err: any) => err.status === 401)
    const ax = await axiosAuth({ email: '_superadmin@test.com', password: 'Test1234', adminMode: true })
    const res = await ax.get('/api/admin/status')
    assert.equal(res.data.status, 'ok')
    assert.deepEqual(res.data.details.map((d: any) => d.name), ['mongodb', 'smtp'])
  })
})

test.describe('ldap health check', () => {
  test.beforeAll(async () => {
    // the LDAP storage prefills its cache in mongo
    await initMongo()
  })
  test.afterAll(async () => {
    await closeMongo()
  })

  test('connects and binds, fails on an unreachable directory', async () => {
    // imported here, once support/axios.ts has set the config directory
    const config = (await import('../../api/src/config.ts')).default
    const ldapStorage = await import('../../api/src/storages/ldap.ts')
    const ldapConfig = JSON.parse(JSON.stringify(config.storage.ldap))
    const storage = await ldapStorage.init(ldapConfig)
    await storage.checkConnection()
    const unreachable = new ldapStorage.LdapStorage({ ...ldapConfig, url: 'ldap://localhost:1' })
    await assert.rejects(unreachable.checkConnection())
  })
})
