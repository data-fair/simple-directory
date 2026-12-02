<template>
  <v-menu
    v-model="menu"
    :close-on-content-click="false"
  >
    <template #activator="{props}">
      <v-btn
        :icon="mdiSend"
        :title="$t('pages.organization.sendInvitationLink')"
        :aria-label="$t('pages.organization.sendInvitationLink')"
        color="warning"
        variant="text"
        size="small"
        v-bind="props"
      />
    </template>
    <v-card
      v-if="menu"
      :loading="!editPartner || loadingRedirects"
      width="500px"
      data-iframe-height
    >
      <v-card-title>
        {{ $t('pages.organization.sendInvitationLink') }}
      </v-card-title>
      <v-card-text v-if="limitReached">
        <v-alert
          :value="true"
          type="warning"
          variant="outlined"
        >
          {{ $t('errors.maxNbPartners') }}
        </v-alert>
      </v-card-text>
      <template v-else-if="editPartner && !loadingRedirects">
        <v-card-text>
          <v-text-field
            v-model="editPartner.name"
            :label="$t('common.orgName')"
            :rules="[v => !!v || '']"
            hide-details="auto"
            class="mb-2"
            name="name"
            density="compact"
            variant="outlined"
            required
            disabled
          />
          <v-text-field
            v-model="editPartner.contactEmail"
            :label="$t('common.contactEmail')"
            :rules="[v => !!v || '']"
            hide-details="auto"
            class="mb-2"
            name="contactEmail"
            density="compact"
            variant="outlined"
            required
            disabled
          />
          <v-select
            v-if="$uiConfig.manageSites && redirects && redirects.length > 1"
            v-model="editPartner.redirect"
            :label="$t('common.redirectSite')"
            :items="redirects"
            name="host"
            density="compact"
            variant="outlined"
            hide-details
            required
          />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn
            variant="text"
            @click="menu=false"
          >
            {{ $t('common.confirmCancel') }}
          </v-btn>
          <v-btn
            color="warning"
            variant="flat"
            @click="confirmInvitation.execute()"
          >
            {{ $t('common.confirmOk') }}
          </v-btn>
        </v-card-actions>
      </template>
    </v-card>
  </v-menu>
</template>

<script setup lang="ts">
const { orga, partner } = defineProps({
  orga: { type: Object as () => Organization, required: true },
  partner: { type: Object as () => Partner, required: true },
  limitReached: { type: Boolean, default: false }
})
const emit = defineEmits(['change'])

const { redirects, loadingRedirects } = useRedirects({ type: 'organization', id: orga.id })
const { sendUiNotif } = useUiNotif()
const { t } = useI18n()

const menu = ref(false)
const editPartner = ref({ ...partner, redirect: redirects.value?.[0]?.value })

const confirmInvitation = useAsyncAction(async () => {
  menu.value = false
  await $fetch(`organizations/${orga.id}/partners`, { method: 'POST', body: { name: editPartner.value.name, contactEmail: editPartner.value.contactEmail, redirect: editPartner.value.redirect } })
  sendUiNotif({ type: 'success', msg: t('pages.organization.invitePartnerSuccess', { email: partner.contactEmail }) })
  emit('change')
})
</script>

<style>

</style>
