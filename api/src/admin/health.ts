// the health checks of simple-directory's own dependencies
import type { HealthCheck } from '@data-fair/lib-express'
import config from '#config'
import mongo from '#mongo'
import storages from '#storages'
import type { LdapStorage } from '../storages/ldap.ts'
import mailsTransport from '../mails/transport.ts'
import { memoizeCheck, warningOnFailure } from '../utils/memoize-check.ts'

const mongoCheck: HealthCheck = {
  name: 'mongodb',
  fn: async () => { await mongo.db.command({ ping: 1 }) }
}

// the LDAP directory, when it stores the users: no login without it; memoized, the ping is public
const ldapCheck: HealthCheck = {
  name: 'ldap',
  fn: memoizeCheck(() => (storages.globalStorage as LdapStorage).checkConnection())
}

// the mails (invitations, password resets, confirmations): logins work without them, a failure is a
// warning; memoized for a minute, a verification opens an SMTP connection
const smtpCheck: HealthCheck = {
  name: 'smtp',
  fn: memoizeCheck(warningOnFailure('mails transport', () => mailsTransport.verify()), 60000)
}

export const ownChecks = (): HealthCheck[] => config.storage.type === 'ldap' ? [mongoCheck, ldapCheck, smtpCheck] : [mongoCheck, smtpCheck]
