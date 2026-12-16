import type { User, UserWritable, Organization, Site, Member, Partner, ServerSession } from '#types'
import type { OrganizationPost } from '#doc/organizations/post-req/index.ts'
import type { PatchMemberBody } from '#doc/organizations/patch-member-req/index.ts'
import type { UserRef } from '@data-fair/lib-express'
import type { TwoFA, Password } from '#services'

export type FindMembersParams = {
  q?: string,
  ids?: string[],
  roles?: string[],
  departments?: string[],
  size: number,
  skip: number,
  sort?: any,
  emails?: string[],
  emailConfirmed?: boolean,
  types?: ('user' | 'nhi')[]
}

export type FindOrganizationsParams = {
  q?: string,
  ids?: string[],
  size: number,
  skip: number,
  sort?: any,
  creator?: string,
  select?: string[],
  host?: string,
  // null: only the records without a path (a site at the root of its host), not every path of the host
  path?: string | null
}

export type FindUsersParams = {
  q?: string,
  ids?: string[],
  size: number,
  skip: number,
  sort?: any,
  select?: string[],
  host?: string,
  // null: only the records without a path (a site at the root of its host), not every path of the host
  path?: string | null,
  emails?: string[],
}

export interface SdStorageFactory {
  init(conf: any, org?: Organization): Promise<SdStorage>
  readonly?: boolean
}

export interface SdStorage {
  init(conf: any, org?: Organization): Promise<SdStorage>

  readonly?: boolean

  initializing?: boolean

  findUsers (params: FindUsersParams): Promise<{ count: number, results: User[], fromCache?: string }>
  getUser(userId: string): Promise<User | undefined>
  createUser(user: UserWritable, byUser?: { id: string, name: string }, site?: Site): Promise<User>
  getUserByEmail(email: string, site?: Site): Promise<User | undefined>
  updateLogged(userId: string): Promise<void>
  confirmEmail(userId: string): Promise<void>
  deleteUser(userId: string): Promise<void>
  patchUser (userId: string, patch: any, byUser?: { id: string, name: string }): Promise<User>
  findInactiveUsers (): Promise<User[]>
  findUsersToDelete (): Promise<User[]>
  addUserSession (userId: string, serverSession: ServerSession): Promise<void>
  // sessions are always stored in mongo, even for the readonly storages, so this is
  // implemented by all of them contrary to the user level updateLogged
  updateUserSession (userId: string, serverSessionId: string, patch: Partial<ServerSession>): Promise<void>
  deleteUserSession (userId: string, serverSessionId: string): Promise<void>
  deleteUserSessions (userId: string): Promise<void>

  getOrganization(ordId: string): Promise<Organization | undefined>
  createOrganization(org: OrganizationPost & { id?: string }, user: UserRef): Promise<Organization>
  findOrganizations(params: FindOrganizationsParams): Promise<{ count: number, results: Organization[], fromCache?: string }>
  patchOrganization(orgId: string, patch: any, user: UserRef): Promise<Organization>
  deleteOrganization(orgId: string): Promise<void>

  getPassword?(userId: string): Promise<Password | undefined>
  checkPassword?(userId: string, password: string): Promise<boolean>
  required2FA(user: User): Promise<boolean>
  get2FA(userId: string): Promise<TwoFA | undefined>
  set2FA(userId: string, twoFA: TwoFA): Promise<void>

  addMember (orga: Organization, user: UserRef, role: string, department?: string | null, readOnly?: boolean): Promise<void>
  findMembers (organizationId: string, params: FindMembersParams): Promise<{ count: number, results: Member[], fromCache?: string }>
  removeMember (orgId: string, userId: string, department?: string, role?: string): Promise<void>
  patchMember(orgId: string, userId: string, department: string | null | undefined, role: string | null | undefined, patch: PatchMemberBody): Promise<void>

  addPartner (orgId: string, partner: Partner): Promise<void>
  deletePartner (orgId: string, partnerId: string): Promise<void>
  validatePartner (orgId: string, partnerId: string, partner: Organization): Promise<void>
}
