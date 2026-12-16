import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { sameEmail } from '../../shared/same-email.ts'

test('two emails are the same whatever their case', () => {
  assert.ok(sameEmail('Jane@Test.com', 'jane@test.com'))
  assert.ok(!sameEmail('jane@test.com', 'john@test.com'))
  assert.ok(!sameEmail(undefined, 'jane@test.com'))
  assert.ok(!sameEmail(undefined, undefined))
})
