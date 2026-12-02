<template>
  <v-menu
    v-model="menu"
    :close-on-content-click="false"
  >
    <template #activator="{props}">
      <v-btn
        :title="$t('pages.organization.editMember')"
        :aria-label="$t('pages.organization.editMember')"
        :icon="mdiPencil"
        variant="text"
        density="compact"
        v-bind="props"
      />
    </template>
    <v-card
      v-if="editMember"
      :loading="loading"
      width="500"
      data-iframe-height
    >
      <v-card-title>
        {{ $t('pages.organization.confirmEditMemberTitle', {name: member.name}) }}
      </v-card-title>
      <v-card-text>
        <v-alert
          v-if="member.readOnly"
          type="warning"
          border="start"
          variant="outlined"
          density="compact"
        >
          {{ $t('pages.organization.memberReadOnly') }}
        </v-alert>
        <template v-else>
          <v-select
            v-model="editMember.role"
            :items="roleItems"
            :label="$t('common.role')"
            density="compact"
            variant="outlined"
            class="mb-2"
            hide-details
          />
          <v-autocomplete
            v-if="$uiConfig.manageDepartments && orga.departments && orga.departments.length && !department"
            v-model="editMember.department"
            :items="orga.departments"
            :label="orga.departmentLabel || $t('common.department')"
            item-value="id"
            item-title="name"
            name="department"
            variant="outlined"
            density="compact"
            class="mb-2"
            clearable
            hide-details
          />
          <v-alert
            v-if="isSelf && changed"
            :type="blocked ? 'error' : 'warning'"
            variant="outlined"
            class="mt-4"
          >
            {{ $t(blocked ? 'pages.organization.editMemberLastAdmin' : 'pages.organization.editMemberSelfWarning') }}
          </v-alert>
        </template>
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
          :disabled="member.readOnly || blocked || loading"
          variant="flat"
          color="warning"
          @click="menu = false;$emit('save', editMember)"
        >
          {{ $t('common.confirmOk') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-menu>
</template>

<script setup lang="ts">
const { orga, department, member } = defineProps({
  orga: { type: Object as () => Organization, required: true },
  department: { type: String, default: null },
  member: { type: Object as () => Member, required: true }
})
const { roleItems } = useRoleLabels(() => orga)
defineEmits({ save: (_editMember: Member) => true })

const menu = ref(false)
const editMember = ref<any>()
const { isSelf, isLastAdmin, loading } = useLastAdmin(() => orga, () => member, menu)
const changed = computed(() => editMember.value && (editMember.value.role !== member.role || editMember.value.department !== member.department))
const blocked = computed(() => isLastAdmin.value && changed.value)

watch(menu, () => {
  if (!menu.value) return
  editMember.value = { ...member }
})
</script>

<style lang="css" scoped>
</style>
