import { strict as assert } from 'node:assert'
import { test } from '@playwright/test'
import jwt from 'jsonwebtoken'
import { MongoClient } from 'mongodb'
import { RateLimiterMongo } from 'rate-limiter-flexible'
import { axios, createUser, deleteAllEmails, testEnvAx, devApiUrl, directoryUrl, getServerConfig, uploadAvatar, testPng } from '../support/axios.ts'
import { jwks, issuer, subject, audience, signAssertion, nhiBody, unbindNhi } from '../support/nhi.ts'

test.beforeEach(async () => {
  await deleteAllEmails()
  await testEnvAx.delete('/')
  await testEnvAx.patch('/config', { platformScopesUrl: `${devApiUrl}/api/test-env/platform-scopes` })
  await testEnvAx.put('/platform-scopes', { scopes: { datasets: 'All dataset scopes', 'datasets:read': 'Read datasets', 'datasets:write': 'Write datasets' } })
})

test.afterAll(async () => {
  await testEnvAx.patch('/config', { platformScopesUrl: '' })
})

test('org admin manages NHIs, member listing excludes them by default', async () => {
  const { ax } = await createUser('nhi-admin@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI org' })).data
  ax.setOrg(org.id)

  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data
  assert.ok(nhi.id.startsWith('nhi-'))
  assert.equal(nhi.name, 'My agent')

  const list = (await ax.get(`/api/organizations/${org.id}/nhis`)).data
  assert.equal(list.count, 1)
  assert.equal(list.results[0].subject, subject)

  // default member listing excludes NHIs
  const members = (await ax.get(`/api/organizations/${org.id}/members`)).data
  assert.equal(members.count, 1) // only the human admin
  // explicit types include them
  const nhiMembers = (await ax.get(`/api/organizations/${org.id}/members`, { params: { types: 'nhi' } })).data
  assert.equal(nhiMembers.count, 1)
  assert.equal(nhiMembers.results[0].id, nhi.id)

  await ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { name: 'Renamed agent', role: 'admin' })
  const patched = (await ax.get(`/api/organizations/${org.id}/nhis`)).data.results[0]
  assert.equal(patched.name, 'Renamed agent')
  assert.equal(patched.role, 'admin')

  await ax.delete(`/api/organizations/${org.id}/nhis/${nhi.id}`)
  assert.equal((await ax.get(`/api/organizations/${org.id}/nhis`)).data.count, 0)
})

test('non-admin members cannot manage NHIs, bad role rejected', async () => {
  const { ax } = await createUser('nhi-admin2@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI org 2' })).data
  ax.setOrg(org.id)
  await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ role: 'nosuchrole' })), (err: any) => err.status === 400)
  const anonymous = axios()
  await assert.rejects(anonymous.post(`/api/organizations/${org.id}/nhis`, nhiBody()), (err: any) => err.status === 401 || err.status === 403)

  // a genuine authenticated non-admin (plain 'user' role) member is also forbidden
  const { ax: axMember } = await createUser('nhi-member2@test.com')
  await testEnvAx.patch('/config', { alwaysAcceptInvitation: true })
  await ax.post('/api/invitations', { id: org.id, name: org.name, email: 'nhi-member2@test.com', role: 'user' })
  await testEnvAx.patch('/config', { alwaysAcceptInvitation: false })

  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data
  await assert.rejects(axMember.post(`/api/organizations/${org.id}/nhis`, nhiBody({ subject: subject + '-member' })), (err: any) => err.status === 403)
  await assert.rejects(axMember.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { name: 'renamed by member' }), (err: any) => err.status === 403)
  await assert.rejects(axMember.delete(`/api/organizations/${org.id}/nhis/${nhi.id}`), (err: any) => err.status === 403)

  // belt-and-suspenders: test-env cleanup also sweeps nhi-* ids now, but delete
  // explicitly here too rather than relying on it.
  await ax.delete(`/api/organizations/${org.id}/nhis/${nhi.id}`)
})

test('two NHIs can coexist in the same org (regression: email-less users must not collide on a unique index)', async () => {
  const { ax } = await createUser('nhi-admin3@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI org 3' })).data
  ax.setOrg(org.id)

  const nhi1 = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ subject: subject + '-1' }))).data
  const nhi2 = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ subject: subject + '-2' }))).data
  assert.notEqual(nhi1.id, nhi2.id)

  const list = (await ax.get(`/api/organizations/${org.id}/nhis`)).data
  assert.equal(list.count, 2)
  assert.deepEqual(list.results.map((r: any) => r.id).sort(), [nhi1.id, nhi2.id].sort())

  await ax.delete(`/api/organizations/${org.id}/nhis/${nhi1.id}`)
  await ax.delete(`/api/organizations/${org.id}/nhis/${nhi2.id}`)
  assert.equal((await ax.get(`/api/organizations/${org.id}/nhis`)).data.count, 0)
})

test('nhi token exchange issues a short-lived org session', async () => {
  const { ax } = await createUser('nhi-admin3@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI org 3' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data

  const agentAx = axios()
  const res = await agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion() })
  assert.equal(res.data.token_type, 'Bearer')
  assert.ok(res.data.expires_in > 0 && res.data.expires_in <= 10 * 60)
  const payload = jwt.decode(res.data.access_token) as any
  assert.equal(payload.nhi, 1)
  assert.equal(payload.id, nhi.id)
  // NHIs carry a deterministic synthetic email derived from the public URL host, stored on the
  // record (so downstream email-keyed permission filters always see a real value) — the payload
  // reflecting it proves it is stored, not fabricated at token time.
  const publicHost = new URL((await getServerConfig()).publicUrl).hostname
  assert.equal(payload.email, `${nhi.id}@nhi.${publicHost}`)
  assert.equal(payload.isAdmin, undefined)
  assert.equal(payload.organizations.length, 1)
  assert.equal(payload.organizations[0].id, org.id)
  // nhi-token access token now carries iss aud sub jti client_id (RFC 9068)
  assert.equal(payload.iss, directoryUrl)
  assert.equal(payload.aud, audience)
  assert.equal(payload.sub, nhi.id)
  assert.equal(payload.client_id, nhi.id)
  assert.equal(typeof payload.jti, 'string')

  const setCookieHeaders = res.headers['set-cookie']!
  // the cookie token stays a session token, without RFC 9068 claims
  // (the id_token cookie holds header.payload, the signature is in id_token_sign)
  const cookieToken = setCookieHeaders.find(c => c.startsWith('id_token='))!.split(';')[0].slice('id_token='.length)
  const cookiePayload = JSON.parse(Buffer.from(cookieToken.split('.')[1], 'base64url').toString())
  assert.equal(cookiePayload.id, nhi.id)
  assert.equal(cookiePayload.aud, undefined)
  assert.equal(cookiePayload.client_id, undefined)
  const cookies = setCookieHeaders.join(';')
  assert.ok(cookies.includes('id_token='))
  assert.ok(cookies.includes('id_token_org=' + org.id))
  // a stale id_token_ex cookie (e.g. left over from a prior human session in the same browser)
  // is actively cleared (empty deletion cookie), but no new SIGNED exchange token is ever issued
  const idTokenExHeader = setCookieHeaders.find(c => c.startsWith('id_token_ex='))
  assert.ok(idTokenExHeader, 'expected an id_token_ex clearing cookie')
  assert.equal(idTokenExHeader!.split(';')[0], 'id_token_ex=')

  // the session works against the API (cookie flow, same as a browser context would use)
  const me = await agentAx.get(`/api/organizations/${org.id}`, { headers: { cookie: res.headers['set-cookie']!.map(c => c.split(';')[0]).join('; ') } })
  assert.equal(me.data.id, org.id)

  // keepalive is inert, not destructive: it cannot renew the session (no exchange token exists)
  // but it must not log it out either. Every SPA in the stack keepalives on page load, so a
  // logout here would destroy the session on the NHI's first page view — see the guard in
  // tokens/service.ts. It must answer 204 and leave the cookies alone.
  const nhiCookie = res.headers['set-cookie']!.map(c => c.split(';')[0]).join('; ')
  const ka = await agentAx.post('/api/auth/keepalive', null, { headers: { cookie: nhiCookie } })
  assert.equal(ka.status, 204)
  for (const c of ka.headers['set-cookie'] ?? []) {
    assert.ok(!/^id_token(_sign|_org)?=(;|$)/.test(c), `keepalive must not clear ${c.split('=')[0]}`)
  }
  // and the session still works afterwards — the real regression this guards against
  const after = await agentAx.get(`/api/organizations/${org.id}`, { headers: { cookie: nhiCookie } })
  assert.equal(after.data.id, org.id)
})

// Count near-white pixels in the badge region of a 100x100 avatar PNG. The robot badge is a
// 36px white glyph composited bottom-center at +32+58 (staying inside the circle mask avatars
// are displayed with), so its body lands squarely in the sampled region x[40,60) y[74,92); a
// human initials avatar keeps that region in plain background color (centered initials stay
// above y~72, and the robot avatar's initials are additionally shifted up).
const whiteBadgePixels = async (png: Buffer) => {
  const sharp = (await import('sharp')).default
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  let count = 0
  for (let y = 74; y < Math.min(92, info.height); y++) {
    for (let x = 40; x < Math.min(60, info.width); x++) {
      const idx = (y * info.width + x) * info.channels
      if (data[idx] >= 255 * 0.94 && data[idx + 1] >= 255 * 0.94 && data[idx + 2] >= 255 * 0.94) count++
    }
  }
  return count
}

test('nhi automatic avatar carries a robot badge', async () => {
  const { ax, user } = await createUser('nhi-avatar@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI avatar org' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data

  const nhiRes = await ax.get(`/api/avatars/user/${nhi.id}/avatar.png`, { responseType: 'arraybuffer' })
  assert.equal(nhiRes.headers['content-type'], 'image/png')
  const nhiWhite = await whiteBadgePixels(Buffer.from(nhiRes.data))
  assert.ok(nhiWhite > 40, `expected a white robot badge in the corner, found ${nhiWhite} white pixels`)

  const humanRes = await ax.get(`/api/avatars/user/${user.id}/avatar.png`, { responseType: 'arraybuffer' })
  const humanWhite = await whiteBadgePixels(Buffer.from(humanRes.data))
  assert.ok(humanWhite < 5, `human avatar must not carry the badge, found ${humanWhite} white pixels in the corner`)
})

test('org admin can upload a custom avatar for an NHI, but not for a human member', async () => {
  const upload = (ax: any, userId: string) => uploadAvatar(ax, `/api/avatars/user/${userId}/avatar.png`)

  const { ax } = await createUser('nhi-avatar-admin@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI avatar upload org' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data

  // the org admin manages the NHI, its avatar included
  assert.equal((await upload(ax, nhi.id)).status, 201)
  const got = (await ax.get(`/api/avatars/user/${nhi.id}/avatar.png`, { responseType: 'arraybuffer' })).data
  assert.deepEqual(Buffer.from(got), testPng)

  // a plain member of the org cannot, and the extension is NHI-only: the org admin
  // still cannot push an avatar onto a human member
  const { ax: axMember, user: member } = await createUser('nhi-avatar-member@test.com')
  await testEnvAx.patch('/config', { alwaysAcceptInvitation: true })
  await ax.post('/api/invitations', { id: org.id, name: org.name, email: 'nhi-avatar-member@test.com', role: 'user' })
  await testEnvAx.patch('/config', { alwaysAcceptInvitation: false })
  await assert.rejects(upload(axMember, nhi.id), (err: any) => err.status === 403)
  await assert.rejects(upload(ax, member.id), (err: any) => err.status === 403)
})

test('an NHI is excluded from email-based auth despite its stored synthetic email', async () => {
  const { ax } = await createUser('nhi-admin-authpath@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI authpath org' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data
  const publicHost = new URL((await getServerConfig()).publicUrl).hostname
  const nhiEmail = `${nhi.id}@nhi.${publicHost}`
  // getUserByEmail excludes NHIs, so their stored email is never an authentication path:
  // a password login using it is rejected as unknown credentials, minting no session
  const anon = axios()
  await assert.rejects(anon.post('/api/auth/password', { email: nhiEmail, password: 'irrelevant' }), (err: any) => err.status === 400)
})

test('nhi session exp is capped by the assertion exp', async () => {
  const { ax } = await createUser('nhi-admin4@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI org 4' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data
  const agentAx = axios()
  const res = await agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion({}, { expiresIn: '30s' }) })
  assert.ok(res.data.expires_in <= 30)
})

test('nhi session exp is also capped by jwtDurations.nhiToken', async () => {
  // asserted against the running server's effective config (already in seconds) so the test
  // stays correct if the dev/test config ever overrides the default 30m nhiToken duration
  const nhiTokenSeconds = (await getServerConfig()).jwtDurations.nhiToken
  assert.ok(nhiTokenSeconds > 0)
  const { ax } = await createUser('nhi-admin4b@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI org 4b' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data
  const agentAx = axios()
  const res = await agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion({}, { expiresIn: '2h' }) })
  assert.ok(res.data.expires_in <= nhiTokenSeconds)
})

test('nhi token exchange is scoped to the main site and to sites owned by the nhi org', async () => {
  const config = await getServerConfig()
  const { ax } = await createUser('nhi-admin6@test.com')
  const orgA = (await ax.post('/api/organizations', { name: 'NHI org 6a' })).data
  const orgB = (await ax.post('/api/organizations', { name: 'NHI org 6b' })).data
  ax.setOrg(orgA.id)
  const nhi = (await ax.post(`/api/organizations/${orgA.id}/nhis`, nhiBody())).data

  const siteAHost = `127.0.0.1:${process.env.NGINX_PORT2}`
  const siteBHost = `127.0.0.1:${process.env.NGINX_PORT3}`
  const anonymousAx = axios()
  await anonymousAx.post('/api/sites',
    { _id: 'test_nhi_site_a', owner: { type: 'organization', id: orgA.id, name: orgA.name }, host: siteAHost },
    { params: { key: config.secretKeys.sites } })
  await anonymousAx.post('/api/sites',
    { _id: 'test_nhi_site_b', owner: { type: 'organization', id: orgB.id, name: orgB.name }, host: siteBHost },
    { params: { key: config.secretKeys.sites } })
  await testEnvAx.post('/clear-site-cache')

  const agentAx = axios()
  // a site owned by another organization cannot mint a session for this NHI (same uniform 401)
  await assert.rejects(agentAx.post(`http://${siteBHost}/simple-directory/api/auth/nhi-token`,
    { client_id: nhi.id, assertion: signAssertion({ aud: `http://${siteBHost}` }) }), (err: any) => err.status === 401)

  // a site owned by the NHI's own organization is accepted
  const res = await agentAx.post(`http://${siteAHost}/simple-directory/api/auth/nhi-token`,
    { client_id: nhi.id, assertion: signAssertion({ aud: `http://${siteAHost}` }) })
  assert.equal(res.data.token_type, 'Bearer')
  const payload = jwt.decode(res.data.access_token) as any
  assert.equal(payload.id, nhi.id)
  assert.equal(payload.siteOwner.type, 'organization')
  assert.equal(payload.siteOwner.id, orgA.id)
})

// creates a human org admin, an NHI in that org, and exchanges the NHI a session — returns an
// axios instance carrying the NHI session cookies alongside the created nhi/org and the admin's ax
const nhiSession = async (adminEmail: string, orgName: string) => {
  const { ax } = await createUser(adminEmail)
  const org = (await ax.post('/api/organizations', { name: orgName })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ role: 'admin' }))).data
  const agentAx = axios()
  const res = await agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion() })
  const cookie = res.headers['set-cookie']!.map((c: string) => c.split(';')[0]).join('; ')
  const nhiAx = axios({ headers: { cookie } })
  return { nhiAx, nhi, org, adminAx: ax }
}

test('nhi sessions are rejected on self-management, invitations, org creation and 2FA', async () => {
  const { nhiAx, nhi, org } = await nhiSession('nhi-admin6@test.com', 'NHI org 6')
  const is403 = (err: any) => err.status === 403
  await assert.rejects(nhiAx.patch(`/api/users/${nhi.id}`, { firstName: 'Hack' }), is403)
  await assert.rejects(nhiAx.delete(`/api/users/${nhi.id}`), is403)
  await assert.rejects(nhiAx.post('/api/invitations', { id: org.id, name: org.name, email: 'invited@test.com', role: 'user' }), is403)
  await assert.rejects(nhiAx.post('/api/organizations', { name: 'Escaped org' }), is403)
  await assert.rejects(nhiAx.post('/api/2fa', { email: 'invited@test.com', password: 'TestPasswd01' }), is403)
  // authenticated callers bypass the anti-bot token on user self-registration, so the guard here
  // is load-bearing, not just belt-and-suspenders
  await assert.rejects(nhiAx.post('/api/users', { email: 'nhi-self-register@test.com', password: 'TestPasswd01' }), is403)
  // the members route is not the sanctioned surface for NHI role changes (the nhis PATCH route is)
  await assert.rejects(nhiAx.patch(`/api/organizations/${org.id}/members/${nhi.id}`, { role: 'user' }), is403)
  // guard fires before any plannedDeletion state check, so no superadmin setup is needed here
  await assert.rejects(nhiAx.delete(`/api/users/${nhi.id}/plannedDeletion`), is403)
})

test('an nhi admin of its organization cannot manage identities, members and partners', async () => {
  const { nhiAx, nhi, org, adminAx } = await nhiSession('nhi-admin-guard@test.com', 'NHI guarded org')
  const admin = (await adminAx.get('/api/auth/me')).data
  const orgPath = `/api/organizations/${org.id}`
  const isNhiRefusal = (err: any) => err.status === 403 && err.data.includes('non-human identities')

  assert.equal((await nhiAx.get(`${orgPath}/nhis`)).data.results.length, 1)
  await assert.rejects(nhiAx.post(`${orgPath}/nhis`, { name: 'Other', role: 'admin' }), isNhiRefusal)
  await assert.rejects(nhiAx.patch(`${orgPath}/nhis/${nhi.id}`, { allowedIps: null }), isNhiRefusal)
  await assert.rejects(nhiAx.delete(`${orgPath}/nhis/${nhi.id}`), isNhiRefusal)
  await assert.rejects(nhiAx.delete(`${orgPath}/nhis/${nhi.id}/oauth-grants?clientId=any`), isNhiRefusal)
  await assert.rejects(nhiAx.delete(`${orgPath}/members/${admin.id}`), isNhiRefusal)
  await assert.rejects(nhiAx.post(`${orgPath}/partners`, { name: 'Partner', contactEmail: 'nhi-partner@test.com' }), isNhiRefusal)
  await assert.rejects(nhiAx.post(`${orgPath}/partners/_accept`, { id: org.id, contactEmail: 'nhi-partner@test.com', token: 'none' }), isNhiRefusal)
  await assert.rejects(nhiAx.delete(`${orgPath}/partners/any`), isNhiRefusal)
  await assert.rejects(nhiAx.delete(orgPath), isNhiRefusal)
  // the other settings of the organization stay open to its admins, NHIs included
  await assert.rejects(nhiAx.patch(orgPath, { '2FA': { roles: [] } }), isNhiRefusal)
  assert.equal((await nhiAx.patch(orgPath, { description: 'Edited by an agent' })).status, 200)
  assert.equal((await adminAx.get(orgPath)).data.id, org.id)
})

test('superadmin flows exclude NHIs', async () => {
  const { nhi } = await nhiSession('nhi-admin7@test.com', 'NHI org 7')
  const { ax: superAx } = await createUser('admin@test.com', true)
  await assert.rejects(superAx.post('/api/auth/asadmin', { id: nhi.id }), (err: any) => err.status === 403)
})

test('nhi token exchange failures are a uniform 401', async () => {
  const { ax } = await createUser('nhi-admin5@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI org 5' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data
  const agentAx = axios()
  const is401 = (err: any) => err.status === 401
  await assert.rejects(agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion({ sub: 'system:serviceaccount:agents:other' }) }), is401)
  await assert.rejects(agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion({ aud: 'https://other.example.com' }) }), is401)
  await assert.rejects(agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion({}, { expiresIn: '-1m' }) }), is401)
  await assert.rejects(agentAx.post('/api/auth/nhi-token', { client_id: 'nhi-unknown000', assertion: signAssertion() }), is401)
  // a human user id is not exchangeable
  const { user: humanUser } = await createUser('human@test.com')
  await assert.rejects(agentAx.post('/api/auth/nhi-token', { client_id: humanUser.id, assertion: signAssertion() }), is401)
})

test('nhi provider is validated at create and patch time', async () => {
  const { ax } = await createUser('nhi-admin-validate@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI validate org' })).data
  ax.setOrg(org.id)
  const is400 = (err: any) => err.status === 400

  // malformed issuer url is rejected even where insecure issuers are allowed (dev/test)
  await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ provider: { issuer: 'not a url', jwks } })), is400)
  // inline jwks that jose cannot parse as a JWKS
  await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ provider: { issuer, jwks: { keys: 'garbage' } } })), is400)
  // no inline jwks and unreachable issuer -> discovery must fail fast at creation
  await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ provider: { issuer: 'https://issuer-does-not-exist.invalid' } })), is400)

  // discovery happy path against the dev mock OIDC provider
  const mockIssuer = `http://localhost:${process.env.MOCK_OIDC_PORT1 || '8998'}`
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ provider: { issuer: mockIssuer } }))).data
  assert.equal(nhi.nhi.provider.issuer, mockIssuer)

  // patch with a broken provider is rejected, and the record is left unchanged
  await assert.rejects(ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { provider: { issuer, jwks: { keys: 'garbage' } } }), is400)
  const unchanged = (await ax.get(`/api/organizations/${org.id}/nhis`)).data.results.find((r: any) => r.id === nhi.id)
  assert.equal(unchanged.provider.issuer, mockIssuer)
  // patch that does not touch the provider performs no provider validation
  await ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { name: 'Renamed validated agent' })
})

test('NHIs consume a member slot in the organization limits', async () => {
  const { ax } = await createUser('nhi-limits@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI limits org' })).data
  ax.setOrg(org.id)
  const { ax: adminAx } = await createUser('admin@test.com', true)
  const getConsumption = async () => (await ax.get(`/api/limits/organization/${org.id}`)).data.store_nb_members.consumption

  // reading the limits is what creates the denormalized counter
  assert.equal(await getConsumption(), 1)

  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data
  assert.equal(await getConsumption(), 2)

  // a full org refuses another NHI, like it refuses another invitation
  await adminAx.post(`/api/limits/organization/${org.id}`, { store_nb_members: { limit: 2, consumption: 2 }, lastUpdate: new Date().toISOString() })
  await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ name: 'Second agent' })), { status: 429 })
  assert.equal((await ax.get(`/api/organizations/${org.id}/nhis`)).data.count, 1)

  // deleting the NHI frees its slot
  await ax.delete(`/api/organizations/${org.id}/nhis/${nhi.id}`)
  assert.equal(await getConsumption(), 1)
  await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ name: 'Second agent' }))
  assert.equal(await getConsumption(), 2)
})

test('nhi token exchange is restricted to the declared allowedIps', async () => {
  const { ax } = await createUser('nhi-ips@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI ips org' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ allowedIps: ['9.9.9.9', '10.4.0.0/16'] }))).data

  const agentAx = axios()
  // the dev nginx appends to x-forwarded-for so the entry we set stays first, which is the
  // one reqIp reads (same technique as admin-sessions.api.spec.ts)
  const from = (ip: string) => ({ headers: { 'x-forwarded-for': ip } })
  const exchange = (ip: string) => agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion() }, from(ip))

  assert.equal((await exchange('9.9.9.9')).status, 200)
  assert.equal((await exchange('10.4.2.9')).status, 200) // inside the declared subnet

  // outside production the error handler appends the stack to the body, which differs per throw
  // site; production sends err.message alone, so compare the message line only
  const failure = async (p: Promise<any>) => {
    const err: any = await p.then(() => undefined, (e: any) => e)
    assert.ok(err, 'expected a rejection')
    return { status: err.status, message: String(err.data).split('\n')[0] }
  }
  // a disallowed source is indistinguishable from any other exchange failure: no oracle telling
  // an attacker that this client_id exists and only the address was wrong
  const uniform = await failure(agentAx.post('/api/auth/nhi-token',
    { client_id: nhi.id, assertion: signAssertion({ sub: 'system:serviceaccount:agents:other' }) }, from('9.9.9.9')))
  assert.equal(uniform.status, 401)
  assert.deepEqual(await failure(exchange('8.8.8.8')), uniform)
  assert.deepEqual(await failure(exchange('10.5.2.9')), uniform)
})

test('an nhi without allowedIps is not restricted by ip', async () => {
  const { ax } = await createUser('nhi-ips2@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI ips org 2' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data
  const agentAx = axios()
  const res = await agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion() }, { headers: { 'x-forwarded-for': '8.8.8.8' } })
  assert.equal(res.status, 200)
  // and no binding is applied either, both controls are opt-in and independent
  assert.equal((jwt.decode(res.data.access_token) as any).boundIp, undefined)
})

test('allowedIps is validated at create and patch time', async () => {
  const { ax } = await createUser('nhi-ips3@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI ips org 3' })).data
  ax.setOrg(org.id)
  const is400 = (err: any) => err.status === 400
  await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ allowedIps: ['nonsense'] })), is400)
  await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ allowedIps: ['10.4.0.0/33'] })), is400)
  await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ allowedIps: [] })), is400)

  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ allowedIps: ['9.9.9.9'] }))).data
  await assert.rejects(ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { allowedIps: ['nonsense'] }), is400)
  // the rejected patch left the record untouched
  assert.deepEqual((await ax.get(`/api/organizations/${org.id}/nhis`)).data.results[0].allowedIps, ['9.9.9.9'])
})

test('an ipBinding nhi session is refused from another ip', async () => {
  const { ax } = await createUser('nhi-bind@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI bind org' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ ipBinding: true }))).data

  const agentAx = axios()
  const res = await agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion() },
    { headers: { 'x-forwarded-for': '9.9.9.9' } })
  assert.equal((jwt.decode(res.data.access_token) as any).boundIp, '9.9.9.9')
  const bindIdToken = res.headers['set-cookie']!.find((c: string) => c.startsWith('id_token='))!.split(';')[0].slice('id_token='.length)
  assert.equal(JSON.parse(Buffer.from(bindIdToken.split('.')[1], 'base64url').toString()).boundIp, '9.9.9.9')

  const cookie = res.headers['set-cookie']!.map((c: string) => c.split(';')[0]).join('; ')
  // usable from the address the exchange came from...
  const ok = await agentAx.get(`/api/organizations/${org.id}`, { headers: { cookie, 'x-forwarded-for': '9.9.9.9' } })
  assert.equal(ok.data.id, org.id)
  // ...and refused everywhere else, which is what confines a leaked access_token
  await assert.rejects(agentAx.get(`/api/organizations/${org.id}`, { headers: { cookie, 'x-forwarded-for': '8.8.8.8' } }),
    (err: any) => err.status === 401)
})

test('allowedIps and ipBinding can be turned off again by patching', async () => {
  const { ax } = await createUser('nhi-bind2@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI bind org 2' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ allowedIps: ['9.9.9.9'], ipBinding: true }))).data

  await ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { allowedIps: null, ipBinding: false })
  const listed = (await ax.get(`/api/organizations/${org.id}/nhis`)).data.results[0]
  assert.equal(listed.allowedIps, undefined)
  assert.equal(listed.ipBinding, undefined)

  const agentAx = axios()
  const res = await agentAx.post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion() },
    { headers: { 'x-forwarded-for': '8.8.8.8' } })
  assert.equal(res.status, 200)
  assert.equal((jwt.decode(res.data.access_token) as any).boundIp, undefined)
})

test('an unusable client address fails the exchange closed, before any nhi lookup', async () => {
  const { ax } = await createUser('nhi-noip@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI noip org' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ allowedIps: ['9.9.9.9'] }))).data
  const agentAx = axios()

  // reqIp throws when the first X-Forwarded-For entry is not an address, i.e. when the
  // reverse-proxy chain is misconfigured. The address controls must never run without a client
  // address, and the rejection happens before the NHI is even looked up, so a broken proxy
  // cannot become an oracle for which client_ids exist or carry address controls.
  const broken = (clientId: string) => agentAx.post('/api/auth/nhi-token',
    { client_id: clientId, assertion: signAssertion() }, { headers: { 'x-forwarded-for': 'not-an-ip' } })
  const statusOf = async (p: Promise<any>) => (await p.then(() => undefined, (e: any) => e))?.status
  const known = await statusOf(broken(nhi.id))
  assert.ok(known && known >= 400, 'a broken X-Forwarded-For must reject the exchange')
  assert.equal(await statusOf(broken('nhi-unknown000')), known)
})

test('only failed nhi token exchanges count against the auth rate limit', async () => {
  const { ax } = await createUser('nhi-ratelimit@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI rate limit org' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data

  const cfg = await getServerConfig()
  const mongoClient = await MongoClient.connect(cfg.mongo.url)
  try {
    const rateLimiter = new RateLimiterMongo({
      storeClient: mongoClient,
      dbName: mongoClient.db().databaseName,
      keyPrefix: 'sd-rate-limiter-auth',
      points: cfg.authRateLimit.attempts,
      duration: cfg.authRateLimit.duration
    })
    const ip = '9.8.7.6'
    const agentAx = axios()
    const exchange = (claims: Record<string, any> = {}) => agentAx.post('/api/auth/nhi-token',
      { client_id: nhi.id, assertion: signAssertion(claims) }, { headers: { 'x-forwarded-for': ip } })
    const statusOf = async (p: Promise<any>) => (await p.then((r: any) => r, (e: any) => e)).status

    // a success leaves both buckets as it found them: consumed then refunded, never below 0
    assert.equal(await statusOf(exchange()), 200)
    assert.equal((await rateLimiter.get(ip))?.consumedPoints, 0)
    assert.equal((await rateLimiter.get('client:' + nhi.id))?.consumedPoints, 0)

    // one attempt short of the limit, successes keep going through
    await rateLimiter.set(ip, cfg.authRateLimit.attempts - 1, cfg.authRateLimit.duration)
    for (let i = 0; i < 3; i++) assert.equal(await statusOf(exchange()), 200)

    // a failure spends the last point for good, after which even a valid assertion is refused
    assert.equal(await statusOf(exchange({ sub: 'system:serviceaccount:agents:other' })), 401)
    assert.equal(await statusOf(exchange()), 429)
  } finally {
    await mongoClient.close()
  }
})

test('a client id never spends the rate limit of an address or an email', async () => {
  await createUser('nhi-ratelimit-victim@test.com')
  const attempts = (await getServerConfig()).authRateLimit.attempts
  const victimIp = '9.8.7.20'
  // each attempt from another address, so that only the client id is limited
  await Promise.all([victimIp, 'nhi-ratelimit-victim@test.com'].flatMap((clientId, c) => Array.from({ length: attempts + 1 }, (_, i) =>
    axios().post('/api/auth/nhi-token', { client_id: clientId, assertion: signAssertion() },
      { headers: { 'x-forwarded-for': `9.${c}.${i >> 8}.${i & 255}` } }).catch(() => {}))))
  const login = await axios().post('/api/auth/password', { email: 'nhi-ratelimit-victim@test.com', password: 'TestPasswd01' },
    { headers: { 'x-forwarded-for': victimIp } })
  assert.equal(login.status, 200)
})

test('NHI maximum scopes are stored, validated against the platform list and removable', async () => {
  const { ax } = await createUser('nhi-scopes1@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI scopes org 1' })).data
  ax.setOrg(org.id)

  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ scopes: ['datasets:read', 'organizations'] }))).data
  let listed = (await ax.get(`/api/organizations/${org.id}/nhis`)).data.results[0]
  assert.deepEqual(listed.scopes, ['datasets:read', 'organizations'])

  // malformed, unlisted (valid name but unknown to the platform), empty
  for (const bad of [['Datasets:read'], ['datasets:'], ['datasets read'], ['datasets:*'], ['datasets:readAdvanced'], ['processings:read'], ['constructor'], []]) {
    await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ subject: subject + '-bad', scopes: bad })), (err: any) => err.status === 400)
    await assert.rejects(ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { scopes: bad }), (err: any) => err.status === 400)
  }

  await ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { scopes: ['datasets'] })
  listed = (await ax.get(`/api/organizations/${org.id}/nhis`)).data.results[0]
  assert.deepEqual(listed.scopes, ['datasets'])

  await ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { scopes: null })
  listed = (await ax.get(`/api/organizations/${org.id}/nhis`)).data.results[0]
  assert.equal(listed.scopes, undefined)
  // the other nhi fields survived the scope patches
  assert.equal(listed.subject, subject)
})

test('an NHI holding a scope the platform no longer lists stays editable, but cannot gain unlisted scopes', async () => {
  const { ax } = await createUser('nhi-scopes-stale@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI scopes stale org' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ scopes: ['datasets:read', 'organizations'] }))).data

  // the platform drops datasets:read
  await testEnvAx.put('/platform-scopes', { scopes: { datasets: 'All dataset scopes', 'datasets:write': 'Write datasets' } })
  await testEnvAx.post('/clear-platform-scopes-cache')

  const url = `/api/organizations/${org.id}/nhis/${nhi.id}`
  // UI style: the full scopes array is always sent
  await ax.patch(url, { name: 'Renamed', scopes: ['datasets:read', 'organizations'] })
  let listed = (await ax.get(`/api/organizations/${org.id}/nhis`)).data.results[0]
  assert.equal(listed.name, 'Renamed')
  await ax.patch(url, { scopes: ['datasets:read'] })
  listed = (await ax.get(`/api/organizations/${org.id}/nhis`)).data.results[0]
  assert.deepEqual(listed.scopes, ['datasets:read'])
  // a newly added unlisted scope is still refused, and so is a malformed one
  await assert.rejects(ax.patch(url, { scopes: ['datasets:read', 'processings:read'] }), (err: any) => err.status === 400)
  await assert.rejects(ax.patch(url, { scopes: ['datasets:read', 'Bad scope'] }), (err: any) => err.status === 400)
})

const exchange = async (nhiId: string, scope?: string, sub: string = subject) =>
  axios().post('/api/auth/nhi-token', { client_id: nhiId, assertion: signAssertion({ sub }), ...(scope !== undefined ? { scope } : {}) })

test('nhi token exchange grants scopes within the stored maximum', async () => {
  const { ax } = await createUser('nhi-scopes2@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI scopes org 2' })).data
  ax.setOrg(org.id)
  const unrestricted = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ subject: subject + '-u' }))).data
  const limited = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody({ subject, scopes: ['datasets:read', 'organizations'] }))).data

  // unchanged behavior for an NHI without maximum scopes
  let res = await exchange(unrestricted.id, undefined, subject + '-u')
  const decoded = jwt.decode(res.data.access_token, { complete: true }) as any
  assert.equal(decoded.header.typ, 'at+jwt')
  // every access token comes from the scoped key set, the unrestricted cookie session does not
  assert.ok(decoded.header.kid.startsWith('scoped-'))
  const unrestrictedIdToken = res.headers['set-cookie']!.find((c: string) => c.startsWith('id_token='))!.split(';')[0].slice('id_token='.length)
  assert.ok(!JSON.parse(Buffer.from(unrestrictedIdToken.split('.')[0], 'base64url').toString()).kid.startsWith('scoped-'))
  assert.equal(decoded.payload.scope, undefined)
  // no restriction at all: no scope in the response nor in the cookie session
  assert.equal(res.data.scope, undefined)
  assert.ok(!('scope' in JSON.parse(Buffer.from(unrestrictedIdToken.split('.')[1], 'base64url').toString())))

  // an unrestricted NHI may still ask for less
  res = await exchange(unrestricted.id, 'datasets:read', subject + '-u')
  assert.equal((jwt.decode(res.data.access_token) as any).scope, 'datasets:read')

  // no request: the maximum is granted
  res = await exchange(limited.id)
  assert.equal((jwt.decode(res.data.access_token) as any).scope, 'datasets:read organizations')
  assert.equal(res.data.scope, 'datasets:read organizations')
  // the cookie session carries the same restriction
  // the id_token cookie holds header.payload (the signature is in id_token_sign)
  const idToken = res.headers['set-cookie']!.find((c: string) => c.startsWith('id_token='))!.split(';')[0].slice('id_token='.length)
  assert.equal(JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString()).scope, 'datasets:read organizations')
  // the access token and the cookie session expire together
  assert.equal(JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString()).exp, (jwt.decode(res.data.access_token) as any).exp)
  // a scoped cookie session is signed by the scoped key set too
  assert.ok(JSON.parse(Buffer.from(idToken.split('.')[0], 'base64url').toString()).kid.startsWith('scoped-'))

  // a subset, including through the umbrella
  res = await exchange(limited.id, 'organizations:read')
  assert.equal((jwt.decode(res.data.access_token) as any).scope, 'organizations:read')

  // prefix is not coverage, unknown and malformed scopes are refused
  for (const bad of ['datasets:readAdvanced', 'datasets:write', 'datasets', 'Bad:scope']) {
    await assert.rejects(exchange(limited.id, bad), (err: any) => err.status === 400, bad)
  }
})

test('the nhi access token works as a bearer, a session token does not', async () => {
  const { ax } = await createUser('nhi-scopes3@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI scopes org 3' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data
  const res = await exchange(nhi.id)

  const bearerAx = axios({ headers: { authorization: 'Bearer ' + res.data.access_token } })
  assert.equal((await bearerAx.get(`/api/organizations/${org.id}`)).data.id, org.id)

  const cookieValue = (name: string) => res.headers['set-cookie']!.find((c: string) => c.startsWith(name + '='))!.split(';')[0].slice(name.length + 1)
  const sessionToken = cookieValue('id_token') + '.' + cookieValue('id_token_sign')
  await assert.rejects(axios({ headers: { authorization: 'Bearer ' + sessionToken } }).get(`/api/organizations/${org.id}`), (err: any) => err.status === 401)
})

test('POST /nhis accepts an nhi without key binding, never a half binding', async () => {
  const { ax } = await createUser('nhi-admin-nb1@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI org nb1' })).data
  ax.setOrg(org.id)
  const { provider: _p, subject: _s, ...noBinding } = nhiBody()
  const created = await ax.post(`/api/organizations/${org.id}/nhis`, noBinding)
  assert.equal(created.status, 201)
  assert.equal(created.data.nhi.provider, undefined)
  const { provider: _p2, ...noProvider } = nhiBody()
  await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, noProvider), (err: any) => err.status === 400)
  const { subject: _s2, ...noSubject } = nhiBody()
  await assert.rejects(ax.post(`/api/organizations/${org.id}/nhis`, noSubject), (err: any) => err.status === 400)
})

test('GET /nhis lists an nhi without binding, which cannot be half bound by a patch', async () => {
  const { ax } = await createUser('nhi-admin-nb2@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI org nb2' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, { name: 'Agent', role: 'user', scopes: ['datasets:read'] })).data
  const list = (await ax.get(`/api/organizations/${org.id}/nhis`)).data
  assert.equal(list.count, 1)
  assert.equal(list.results[0].id, nhi.id)
  assert.equal(list.results[0].provider, undefined)
  assert.equal(list.results[0].subject, undefined)
  assert.deepEqual(list.results[0].scopes, ['datasets:read'])
  // other fields stay editable, a binding only comes whole
  await ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { name: 'Renamed', allowedIps: ['10.0.0.0/8'] })
  await assert.rejects(ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { subject: 'x' }), (err: any) => err.status === 400)
  await ax.patch(`/api/organizations/${org.id}/nhis/${nhi.id}`, { subject, provider: { issuer, jwks } })
  assert.equal((await ax.get(`/api/organizations/${org.id}/nhis`)).data.results[0].subject, subject)
})

test('an nhi without key binding is refused by /nhi-token', async () => {
  const { ax } = await createUser('nhi-admin-nb3@test.com')
  const org = (await ax.post('/api/organizations', { name: 'NHI org nb3' })).data
  ax.setOrg(org.id)
  const nhi = (await ax.post(`/api/organizations/${org.id}/nhis`, nhiBody())).data
  await axios().post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion() })
  await unbindNhi(nhi.id)
  await assert.rejects(axios().post('/api/auth/nhi-token', { client_id: nhi.id, assertion: signAssertion() }), (err: any) => err.status === 401)
})
