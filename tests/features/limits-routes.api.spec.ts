import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { axios } from '../support/axios.ts'

test('the auth routes answer under /api/auth only', async () => {
  const ax = axios()
  assert.equal((await ax.get('/api/auth/providers')).status, 200)
  await assert.rejects(ax.get('/api/limits/providers'), { status: 404 })
  await assert.rejects(ax.post('/api/limits/password', { email: 'nobody@test.com', password: 'TestPasswd01' }), { status: 404 })
})
