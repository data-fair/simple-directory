import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import { urlUnder } from '../../api/src/utils/url-under.ts'

test.describe('urlUnder', () => {
  test('accepts the base and what is below it', () => {
    assert.ok(urlUnder('https://sd.example.com', 'https://sd.example.com'))
    assert.ok(urlUnder('https://sd.example.com/', 'https://sd.example.com'))
    assert.ok(urlUnder('https://sd.example.com/data-fair/?a=1', 'https://sd.example.com'))
    assert.ok(urlUnder('https://sd.example.com/simple-directory', 'https://sd.example.com/simple-directory'))
    assert.ok(urlUnder('https://sd.example.com/simple-directory/login?redirect=x', 'https://sd.example.com/simple-directory/'))
  })

  test('refuses an url that only shares a string prefix', () => {
    assert.ok(!urlUnder('https://sd.example.com.other.tld/', 'https://sd.example.com'))
    assert.ok(!urlUnder('https://sd.example.com:8443/', 'https://sd.example.com'))
    assert.ok(!urlUnder('http://localhost:60510/', 'http://localhost:6051'))
    assert.ok(!urlUnder('https://sd.example.com/simple-directory2/login', 'https://sd.example.com/simple-directory'))
    assert.ok(!urlUnder('https://sd.example.com@other.tld/simple-directory/login', 'https://sd.example.com/simple-directory'))
    assert.ok(!urlUnder('http://sd.example.com/', 'https://sd.example.com'))
  })

  test('refuses what is not an absolute url', () => {
    assert.ok(!urlUnder('/simple-directory/login', 'https://sd.example.com'))
    assert.ok(!urlUnder('', 'https://sd.example.com'))
    assert.ok(!urlUnder('https://sd.example.com/', ''))
  })
})
