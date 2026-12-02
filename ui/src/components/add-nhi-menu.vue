<template>
  <v-menu
    v-model="menu"
    :close-on-content-click="false"
  >
    <template #activator="{props}">
      <v-fab
        :title="$t('pages.organization.addNhi')"
        :icon="mdiPlus"
        size="small"
        color="admin"
        class="mx-2"
        v-bind="props"
      />
    </template>

    <v-card
      :width="500"
      :loading="!editNhi"
      data-iframe-height
    >
      <v-card-title>
        {{ $t('pages.organization.addNhi') }}
      </v-card-title>
      <v-card-text v-if="disableCreate">
        <v-alert
          :value="true"
          type="warning"
          variant="outlined"
        >
          {{ $t('pages.organization.disableInvite') }}
        </v-alert>
      </v-card-text>
      <template v-else-if="editNhi">
        <v-card-text>
          <v-form
            ref="createForm"
            @submit.prevent
          >
            <v-text-field
              v-model="editNhi.name"
              :label="$t('common.name')"
              :rules="[v => !!v || '']"
              hide-details="auto"
              class="mb-2"
              name="name"
              density="compact"
              variant="outlined"
              autocomplete="off"
              required
            />
            <v-select
              v-model="editNhi.role"
              :items="roleItems"
              :label="$t('common.role')"
              :rules="[v => !!v || '']"
              hide-details="auto"
              class="mb-2"
              name="role"
              density="compact"
              variant="outlined"
              required
            />
            <v-select
              v-if="$uiConfig.manageDepartments && orga.departments && orga.departments.length"
              v-model="editNhi.department"
              :items="orga.departments"
              :label="orga.departmentLabel || $t('common.department')"
              class="mb-2"
              item-value="id"
              item-title="name"
              name="department"
              density="compact"
              variant="outlined"
              hide-details
              clearable
            />
            <v-text-field
              v-model="editNhi.provider.issuer"
              :label="$t('pages.organization.nhiIssuer')"
              :hint="$t('pages.organization.nhiKeyBindingHint')"
              :rules="[v => !!v || !editNhi.subject || '']"
              hide-details="auto"
              class="mb-2"
              name="issuer"
              density="compact"
              variant="outlined"
              autocomplete="off"
              persistent-hint
            />
            <v-text-field
              v-model="editNhi.subject"
              :label="$t('pages.organization.nhiSubject')"
              :rules="[v => !!v || !editNhi.provider.issuer || '']"
              hide-details="auto"
              class="mb-2"
              name="subject"
              density="compact"
              variant="outlined"
              autocomplete="off"
            />
            <v-textarea
              v-model="jwks"
              :label="$t('pages.organization.nhiJwks')"
              class="mb-2"
              name="jwks"
              rows="4"
              density="compact"
              variant="outlined"
              hide-details
            />
            <v-combobox
              v-model="allowedIps"
              :label="$t('pages.organization.nhiAllowedIps')"
              :hint="$t('pages.organization.nhiAllowedIpsHint')"
              hide-details="auto"
              class="mb-2"
              name="allowedIps"
              density="compact"
              variant="outlined"
              persistent-hint
              multiple
              chips
              closable-chips
              clearable
            />
            <v-checkbox
              v-model="ipBinding"
              :label="$t('pages.organization.nhiIpBinding')"
              :hint="$t('pages.organization.nhiIpBindingHint')"
              hide-details="auto"
              class="mb-2"
              name="ipBinding"
              density="compact"
              persistent-hint
            />
            <v-autocomplete
              v-model="scopes"
              :items="scopeItems"
              :label="$t('pages.organization.nhiScopes')"
              :hint="$t('pages.organization.nhiScopesHint')"
              hide-details="auto"
              name="scopes"
              density="compact"
              variant="outlined"
              item-props
              persistent-hint
              multiple
              chips
              closable-chips
              clearable
            />
          </v-form>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn
            variant="text"
            @click="menu = false"
          >
            {{ $t('common.confirmCancel') }}
          </v-btn>
          <v-btn
            color="admin"
            variant="flat"
            @click="confirmCreate.execute()"
          >
            {{ $t('common.confirmOk') }}
          </v-btn>
        </v-card-actions>
      </template>
    </v-card>
  </v-menu>
</template>

<script setup lang="ts">
import type { VForm } from 'vuetify/components'

const { sendUiNotif } = useUiNotif()
const { t } = useI18n()

const { orga, disableCreate } = defineProps({
  orga: { type: Object as () => Organization, required: true },
  // NHIs consume a member slot, so the members quota gates their creation too
  disableCreate: { type: Boolean, default: false }
})
const { roleItems } = useRoleLabels(() => orga)
const { scopeItems } = usePlatformScopes()
const emit = defineEmits(['change'])

const menu = ref(false)
const createForm = ref<InstanceType<typeof VForm>>()
const newNhi = () => ({ name: '', role: '', department: undefined as string | undefined, subject: '', provider: { issuer: '' } })
const editNhi = ref(newNhi())
const jwks = ref('')
const allowedIps = ref<string[]>([])
const ipBinding = ref(false)
const scopes = ref<string[]>([])

watch(menu, () => {
  if (!menu.value) return
  editNhi.value = newNhi()
  jwks.value = ''
  allowedIps.value = []
  ipBinding.value = false
  scopes.value = []
  createForm.value?.reset()
})

const confirmCreate = useAsyncAction(async () => {
  await createForm.value?.validate()
  if (!createForm.value?.isValid) return

  const body: any = { name: editNhi.value.name, role: editNhi.value.role }
  // the key binding comes whole or not at all (an account for OAuth applications only)
  if (editNhi.value.provider.issuer) {
    body.subject = editNhi.value.subject
    body.provider = { issuer: editNhi.value.provider.issuer }
  }
  if (editNhi.value.department) body.department = editNhi.value.department
  const ips = allowedIps.value.map(ip => ip.trim()).filter(ip => !!ip)
  if (ips.length) body.allowedIps = ips
  if (ipBinding.value) body.ipBinding = true
  if (scopes.value.length) body.scopes = scopes.value
  if (body.provider && jwks.value.trim()) {
    try {
      body.provider.jwks = JSON.parse(jwks.value)
    } catch (err: any) {
      sendUiNotif({ type: 'error', msg: t('pages.organization.nhiJwksInvalid', { message: err.message }) })
      return
    }
  }

  menu.value = false
  await $fetch(`organizations/${orga.id}/nhis`, { method: 'POST', body })
  emit('change')
})
</script>

<style lang="css" scoped>
</style>
