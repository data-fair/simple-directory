import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { axios } from '../support/axios.ts'

test.describe('api docs', () => {
  test('api docs declare the oauth token url', async () => {
    const res = await axios().get('/api/api-docs.json')
    assert.equal(res.data.components.securitySchemes.oauth2.flows.clientCredentials.tokenUrl, '/simple-directory/api/oauth/token')
    assert.equal(res.data.paths['/api/auth/nhi-token'].post.deprecated, true)
  })

  test('api docs declare the oauth authorization code flow', async () => {
    const res = await axios().get('/api/api-docs.json')
    const flows = res.data.components.securitySchemes.oauth2.flows
    assert.equal(flows.authorizationCode.authorizationUrl, '/simple-directory/api/oauth/authorize')
    assert.equal(flows.authorizationCode.tokenUrl, '/simple-directory/api/oauth/token')
    assert.equal(flows.authorizationCode.refreshUrl, '/simple-directory/api/oauth/token')
    assert.deepEqual(flows.authorizationCode.scopes, flows.clientCredentials.scopes)
  })

  test('api docs offer the session as an agent tool to any scoped token', async () => {
    const res = await axios().get('/api/api-docs.json')
    const op = res.data.paths['/api/auth/my-session'].get
    assert.equal(op['x-agent'].name, 'get_session')
    assert.equal(op['x-agent'].annotations.readOnlyHint, true)
    // an oauth2 requirement with no scope: every scoped token holds it (the scope gate lets any scope through)
    assert.ok(op.security.some((r: any) => Array.isArray(r.oauth2) && r.oauth2.length === 0))
    // no header or cookie parameter would become a tool input
    assert.equal(op.parameters, undefined)
  })
})
