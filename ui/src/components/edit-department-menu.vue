<template>
  <v-menu
    v-model="menu"
    :close-on-content-click="false"
  >
    <template #activator="{props}">
      <v-btn
        :title="$t('pages.organization.editDepartment', {departmentLabel})"
        :aria-label="$t('pages.organization.editDepartment', {departmentLabel})"
        :icon="mdiPencil"
        variant="text"
        v-bind="props"
      />
    </template>

    <v-card
      v-if="editDepartment"
      :width="500"
      data-iframe-height
    >
      <v-card-title>
        {{ $t('pages.organization.confirmEditDepartmentTitle', {name: department.name, departmentLabel}) }}
      </v-card-title>
      <v-card-text>
        <p>{{ $t('common.id') }} = {{ department.id }}</p>
        <load-avatar
          v-if="orga && $uiConfig.avatars.orgs"
          ref="avatar"
          :owner="{type: 'organization', id: orga.id, department: department.id}"
          :department-name="department.name"
          :disabled="$uiConfig.readonly"
          class="mb-4"
          hide-validate
        />

        <v-text-field
          v-model="editDepartment.name"
          :label="$t('common.name')"
          :rules="[v => !!v || $t('common.required')]"
          name="name"
          density="compact"
          variant="outlined"
          required
        />
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn
          :disabled="loading"
          variant="text"
          @click="menu = false"
        >
          {{ $t('common.confirmCancel') }}
        </v-btn>
        <v-btn
          :disabled="loading"
          color="primary"
          variant="flat"
          @click="confirmEdit.execute()"
        >
          {{ $t('common.confirmOk') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-menu>
</template>

<script setup lang="ts">
import type LoadAvatar from './load-avatar.vue'
import debugModule from 'debug'

const loadAvatarDebug = debugModule('sd:load-avatar')

type Department = { id: string, name: string }

const { orga, department, departmentLabel } = defineProps({
  orga: { type: Object as () => Organization, required: true },
  department: { type: Object as () => Department, required: true },
  departmentLabel: { type: String, required: true }
})
const emit = defineEmits(['change'])

const { patchOrganization } = useStore()
const { t } = useI18n()

const menu = ref(false)
const editDepartment = ref<Department>()
const avatar = ref<InstanceType<typeof LoadAvatar>>()

watch(menu, () => {
  if (!menu.value) return
  editDepartment.value = JSON.parse(JSON.stringify(department))
})

const loading = ref(false)

const confirmEdit = useAsyncAction(async () => {
  loading.value = true
  const departments = (orga.departments ?? []).map(d => d.id === editDepartment.value?.id ? editDepartment.value : d)
  await patchOrganization.execute(orga.id, { departments }, t('common.modificationOk'))
  loadAvatarDebug('confirm edit department, load avatar ?', avatar.value)
  await avatar.value?.validate()
  emit('change')
  menu.value = false
  loading.value = false
})
</script>

<style lang="css" scoped>
</style>
