import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { unverifiedActorFields } from '../../api/src/utils/log-fields.ts'

test.describe('log fields', () => {
  test('a session that was only decoded is no actor', () => {
    const fields = unverifiedActorFields({ user: { id: 'u1', name: 'Claimed Name' } } as any)
    assert.deepEqual(fields, {
      userId: undefined,
      userName: undefined,
      accountKey: undefined,
      accountDep: undefined,
      accountName: undefined,
      claimedUserId: 'u1'
    })
    // over the context of the session middleware, every actor field is emptied
    assert.deepEqual(
      { ...{ ip: '1.2.3.4', userId: 'u1', userName: 'Claimed Name', accountKey: 'organization.o1', accountName: 'Not Mine' }, ...fields },
      { ip: '1.2.3.4', userId: undefined, userName: undefined, accountKey: undefined, accountDep: undefined, accountName: undefined, claimedUserId: 'u1' }
    )
  })
})
