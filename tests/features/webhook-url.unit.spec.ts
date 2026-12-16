import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { identityWebhookUrl } from '../../api/src/webhooks/url.ts'

test('the identity id is a single segment of the webhook url', () => {
  assert.equal(identityWebhookUrl('http://service/api/identities', 'organization', 'V1StGXR8_Z5jdHi6B-myT'), 'http://service/api/identities/organization/V1StGXR8_Z5jdHi6B-myT')
  for (const id of ['../user/a', 'a/b', 'a?b', 'a#b', '..\\a']) {
    const { pathname, search, hash } = new URL(identityWebhookUrl('http://service/api/identities', 'organization', id))
    assert.equal(pathname, '/api/identities/organization/' + encodeURIComponent(id))
    assert.equal(search + hash, '')
  }
})
