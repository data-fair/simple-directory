import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import config from '../../api/src/config.ts'
import { axios, axiosAuth, testEnvAx } from '../support/axios.ts'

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

  test('ldap connection check', async () => {
    const ldapStorage = await import('../../api/src/storages/ldap.ts')
    const storage = await ldapStorage.init(JSON.parse(JSON.stringify(config.storage.ldap)))
    await storage.checkConnection()
    const unreachable = new ldapStorage.LdapStorage({ ...JSON.parse(JSON.stringify(config.storage.ldap)), url: 'ldap://localhost:1' })
    await assert.rejects(unreachable.checkConnection())
  })
})
