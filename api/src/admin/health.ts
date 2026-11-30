// the health checks of simple-directory's own dependencies (mails are a side feature: not checked)
import type { HealthCheck } from '@data-fair/lib-express'
import config from '#config'
import mongo from '#mongo'
import storages from '#storages'
import type { LdapStorage } from '../storages/ldap.ts'
import { memoizeCheck } from '../utils/memoize-check.ts'

const mongoCheck: HealthCheck = {
  name: 'mongodb',
  fn: async () => { await mongo.db.command({ ping: 1 }) }
}

// the LDAP directory, when it stores the users: no login without it; memoized, the ping is public
const ldapCheck: HealthCheck = {
  name: 'ldap',
  fn: memoizeCheck(() => (storages.globalStorage as LdapStorage).checkConnection())
}

export const ownChecks = (): HealthCheck[] => config.storage.type === 'ldap' ? [mongoCheck, ldapCheck] : [mongoCheck]
