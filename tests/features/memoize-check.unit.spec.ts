import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'

test.describe('memoized health check', () => {
  test('a burst of pings shares one call to the dependency, failures included', async () => {
    const { memoizeCheck } = await import('../../api/src/utils/memoize-check.ts')
    let calls = 0
    let fail = false
    const check = memoizeCheck(async () => {
      calls++
      await new Promise(resolve => setTimeout(resolve, 20))
      if (fail) throw new Error('down')
    }, 200)
    await Promise.all([check(), check(), check()])
    assert.equal(calls, 1, 'concurrent calls share one call')
    await check()
    assert.equal(calls, 1, 'a call within the memo time reuses the result')
    await new Promise(resolve => setTimeout(resolve, 250))
    fail = true
    await assert.rejects(check(), /down/)
    await assert.rejects(check(), /down/)
    assert.equal(calls, 2, 'a failure is memoized too: no burst of connections to a failing dependency')
  })

  test('a side dependency that fails is a warning, not an error', async () => {
    const { warningOnFailure } = await import('../../api/src/utils/memoize-check.ts')
    assert.equal(await warningOnFailure('mails transport', async () => {})(), undefined)
    assert.deepEqual(
      await warningOnFailure('mails transport', async () => { throw new Error('ECONNREFUSED') })(),
      { warning: 'mails transport: ECONNREFUSED' }
    )
  })
})
