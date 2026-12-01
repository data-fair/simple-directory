// the health checks of simple-directory's own dependencies (the ping shares one evaluation for 5s:
// a burst of public calls does not open one connection per call on the directory or the mail server)
import { warningOnFailure, type HealthCheck } from '@data-fair/lib-express'
import config from '#config'
import mongo from '#mongo'
import storages from '#storages'
import type { LdapStorage } from '../storages/ldap.ts'
import mailsTransport from '../mails/transport.ts'

const mongoCheck: HealthCheck = {
  name: 'mongodb',
  fn: async () => { await mongo.db.command({ ping: 1 }) }
}

// the LDAP directory, when it stores the users: no login without it
const ldapCheck: HealthCheck = {
  name: 'ldap',
  fn: () => (storages.globalStorage as LdapStorage).checkConnection()
}

// the mails (invitations, password resets, confirmations): logins work without them, a failure is a warning
const smtpCheck: HealthCheck = {
  name: 'smtp',
  fn: warningOnFailure('mails transport', () => mailsTransport.verify())
}

export const ownChecks = (): HealthCheck[] => config.storage.type === 'ldap' ? [mongoCheck, ldapCheck, smtpCheck] : [mongoCheck, smtpCheck]
