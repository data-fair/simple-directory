<template>
  <v-container
    v-if="invit"
    class="pa-0"
    fluid
  >
    <v-alert
      :value="true"
      color="info"
      variant="outlined"
      density="compact"
      class="mb-2"
    >
      <p>
        {{ $t('pages.partnerInvitation.msg1', {name: invit.on, partnerName: invit.n, email: invit.e}) }}
      </p>

      <p class="mb-0">
        {{ $t('pages.partnerInvitation.msg2', {partnerName: invit.n}) }}
      </p>
    </v-alert>

    <template v-if="user && !sameEmail(user.email, invit.e)">
      <p class="my-4">
        {{ $t('pages.partnerInvitation.diffEmail', {userName: user.name, userEmail: user.email}) }}
      </p>
      <p>
        <v-btn
          :text="$t('common.loginSignin')"
          :href="loginUrl(undefined, {email: invit.e})"
          variant="flat"
          color="primary"
          class="text-uppercase"
        />
      </p>
    </template>

    <template v-if="!user">
      <p class="my-4">
        {{ $t('pages.partnerInvitation.noUser1') }}
      </p>
      <p>
        <v-btn
          :text="$t('common.login')"
          :href="loginUrl(undefined, {email: invit.e})"
          variant="flat"
          color="primary"
          class="text-uppercase"
        />
      </p>
      <p class="my-4">
        {{ $t('pages.partnerInvitation.noUser2') }}
      </p>
      <p>
        <v-btn
          :text="$t('common.signin')"
          :href="loginUrl(undefined, {email: invit.e, step: 'createUser'})"
          variant="flat"
          color="primary"
          class="text-uppercase"
        />
      </p>
    </template>

    <template v-if="user">
      <p
        v-if="otherUserOrgs?.length === 0"
        class="mt-4"
      >
        {{ $t('pages.partnerInvitation.noOrg') }}
      </p>
      <p
        v-else
        class="mt-4"
      >
        {{ $t('pages.partnerInvitation.org') }}
      </p>

      <p>
        <v-checkbox
          v-for="userOrg in otherUserOrgs"
          :key="userOrg.id"
          :model-value="!!(selectedUserOrg && selectedUserOrg.id === userOrg.id)"
          :label="userOrg.name"
          :disabled="userOrg.role !== 'admin' || !!userOrg.department"
          color="primary"
          @update:model-value="v => toggleSelectedUserOrg(userOrg, v as boolean)"
        />
        <v-checkbox
          v-model="createNewOrg"
          :label="$t('pages.partnerInvitation.createOrg')"
          color="primary"
          @update:model-value="selectedUserOrg = null"
        />
      </p>
      <p v-if="selectedUserOrg">
        <v-btn
          color="primary"
          @click="acceptPartnerInvitation.execute(selectedUserOrg)"
        >
          {{ $t('pages.partnerInvitation.acceptAs', {name: selectedUserOrg.name}) }}
        </v-btn>
      </p>
      <p v-if="createNewOrg">
        <v-text-field
          v-model="createOrganizationName"
          :label="$t('pages.partnerInvitation.newOrgName')"
          class="create-org-name"
          density="compact"
          variant="outlined"
        >
          <template #append>
            <v-btn
              variant="flat"
              color="primary"
              @click="createOrga.execute()"
            >
              {{ $t('pages.partnerInvitation.create') }}
            </v-btn>
          </template>
        </v-text-field>
      </p>
    </template>
  </v-container>
</template>

<script setup lang="ts">
import type { OrganizationMembership } from '@data-fair/lib-vue/session'
import type { Organization, ShortenedPartnerInvitation } from '@sd/api/types'
import { jwtDecode } from 'jwt-decode'
import { sameEmail } from '@sd/shared/same-email'

const reactiveSearchParams = useReactiveSearchParams()
const { user, loginUrl, switchOrganization } = useSession()
const { mainPublicUrl } = useStore()

const createOrganizationName = ref('')
const selectedUserOrg = ref<OrganizationMembership | null>(null)
const createNewOrg = ref(false)

const token = reactiveSearchParams.partner_invit_token
const invit = token ? jwtDecode(token) as ShortenedPartnerInvitation : undefined
// one entry per organization: only an admin of the organization itself (not of a department) can accept
const otherUserOrgs = computed(() => {
  if (!invit) return []
  const byId = new Map<string, NonNullable<typeof user.value>['organizations'][number]>()
  for (const o of user.value?.organizations ?? []) {
    if (o.id === invit.o) continue
    if (!byId.has(o.id) || (o.role === 'admin' && !o.department)) byId.set(o.id, o)
  }
  return [...byId.values()]
})
if (invit) {
  createOrganizationName.value = invit.n
  if (otherUserOrgs.value?.length === 0) createNewOrg.value = true
}

const createOrga = useAsyncAction(async () => {
  if (!createOrganizationName.value) return
  const orga = await $fetch<Organization>('organizations', { method: 'POST', body: { name: createOrganizationName.value } })
  if (!user.value?.organizations.length) {
    await $fetch('users/' + user.value?.id, { method: 'PATCH', body: { defaultOrg: orga.id, ignorePersonalAccount: true } })
  }
  acceptPartnerInvitation.execute(orga)
})

const acceptPartnerInvitation = useAsyncAction(async (org: Organization) => {
  if (!invit) return
  await $fetch(`organizations/${invit.o}/partners/_accept`, { method: 'POST', body: { id: org.id, contactEmail: invit.e, token } })
  goToRedirect.execute(org.id)
})

const toggleSelectedUserOrg = (userOrg: OrganizationMembership, toggle: boolean) => {
  if (toggle) selectedUserOrg.value = userOrg
  else selectedUserOrg.value = null
  createNewOrg.value = false
}

const goToRedirect = useAsyncAction(async (org: string) => {
  let redirect = reactiveSearchParams.redirect
  if (mainPublicUrl.host !== new URL(redirect).host) {
    redirect = await $fetch('auth/site_redirect', { method: 'POST', body: { redirect, org } })
  } else {
    switchOrganization(org, undefined, undefined, false)
  }
  window.location.href = redirect
})

</script>

<style lang="css">
.create-org-name .v-input__append{
  margin-top: 2px;
}
</style>
