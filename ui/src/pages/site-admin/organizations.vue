<template lang="html">
  <v-container
    fluid
    data-iframe-height
  >
    <v-row class="mb-4 mx-0">
      <h2 class="text-title-large">
        {{ $t('common.organizations') }} <span v-if="organizations.data.value">({{ $n(organizations.data.value.count) }})</span>
      </h2>
      <add-organization-menu
        :auto-admin="false"
        mode="icon"
      />
    </v-row>

    <v-row class="mb-4 mx-0">
      <v-text-field
        v-model="q"
        :label="$t('common.search')"
        :append-inner-icon="mdiMagnify"
        name="search"
        variant="solo"
        density="comfortable"
        style="max-width:300px;"
        clearable
        @click:clear="validQ = ''"
        @click:append-inner="validQ = q"
        @keyup.enter="validQ = q"
      />
    </v-row>

    <v-data-table-server
      v-model:page="page"
      v-model:items-per-page="itemsPerPage"
      v-model:sort-by="sortBy"
      :search="validQ"
      :headers="headers"
      :items="organizations.data.value?.results"
      :items-length="organizations.data.value?.count || 0"
      :loading="organizations.loading.value"
      :items-per-page-options="[10, 25, 100]"
      :multi-sort="false"
      :must-sort="true"
      class="border-sm"
      density="compact"
      item-key="id"
    >
      <template
        v-if="organizations.error.value"
        #no-data
      >
        <v-alert
          :text="getErrorMsg(organizations.error.value)"
          color="error"
          variant="outlined"
          class="my-4"
        />
      </template>
      <template #item="props">
        <tr>
          <td v-if="$uiConfig.avatars.orgs">
            <v-avatar
              :size="36"
              :image="$sdUrl + '/api/avatars/organization/' + props.item.id + '/avatar.png'"
              class="ml-2"
            />
          </td>
          <td>{{ props.item.name }}</td>
          <td>{{ props.item.id }}</td>
          <td>{{ props.item.description }}</td>
          <template v-if="!$uiConfig.readonly">
            <td>{{ props.item.created && $d(new Date(props.item.created.date)) }}</td>
            <td>{{ props.item.updated && $d(new Date(props.item.updated.date)) }}</td>
            <td>
              <div class="d-flex">
                <v-btn
                  :title="$t('common.editTitle', {name: props.item.name})"
                  :aria-label="$t('common.editTitle', {name: props.item.name})"
                  :to="`/organization/${props.item.id}`"
                  :icon="mdiPencil"
                  variant="text"
                />
                <confirm-menu
                  :title="$t('common.confirmDeleteTitle', {name: props.item.name})"
                  yes-color="warning"
                  @confirm="deleteOrganization.execute(props.item)"
                >
                  <template #activator="{props: activatorProps}">
                    <v-btn
                      :title="$t('common.delete')"
                      :aria-label="$t('common.delete')"
                      :icon="mdiDelete"
                      color="warning"
                      variant="text"
                      v-bind="activatorProps"
                    />
                  </template>
                  {{ $t('common.confirmDeleteMsg') }}
                </confirm-menu>
              </div>
            </td>
          </template>
          <template v-else>
            <td>
              <div class="d-flex">
                <v-btn
                  :title="$t('common.seeTitle', {name: props.item.name})"
                  :aria-label="$t('common.seeTitle', {name: props.item.name})"
                  :to="`/organization/${props.item.id}`"
                  :icon="mdiEye"
                  variant="text"
                />
              </div>
            </td>
          </template>
        </tr>
      </template>
    </v-data-table-server>
  </v-container>
</template>

<script setup lang="ts">
import { getErrorMsg } from '@data-fair/lib-vue/ui-notif.js'

const { t } = useI18n()
const { site: siteRef } = useSession()

const site = siteRef.value
if (!site) {
  throw new Error('No site')
}

const validQ = useStringSearchParam('q')
const q = ref(validQ.value)
const itemsPerPage = ref(10)
const page = ref(1)
const sortBy = ref<{ key: string, order: 'asc' | 'desc' }[]>([{ key: 'name', order: 'asc' }])
const sort = computed(() => {
  if (!sortBy.value.length) return ''
  return (sortBy.value[0].order === 'desc' ? '-' : '') + sortBy.value[0].key
})
const organizationsQuery = computed(() => ({ q: validQ.value, allFields: true, page: page.value, size: itemsPerPage.value, sort: sort.value, host: window.location.host, path: $sitePath || undefined }))
const organizations = useFetch<{ count: number, results: Organization[] }>($apiPath + '/organizations', { query: organizationsQuery })

const deleteOrganization = useAsyncAction(async (org) => {
  await $fetch(`organizations/${org.id}`, { method: 'DELETE' })
  organizations.refresh()
})

const headers: { title: string, value?: string, sortable?: boolean }[] = []
if ($uiConfig.avatars.orgs) headers.push({ title: '', sortable: false })
headers.push({ title: t('common.name'), value: 'name', sortable: true })
headers.push({ title: t('common.id'), value: 'id', sortable: false })
headers.push({ title: t('common.description'), value: 'description', sortable: false })
if (!$uiConfig.readonly) {
  headers.push({ title: t('common.createdAt'), value: 'created.date', sortable: true })
  headers.push({ title: t('common.updatedAt'), value: 'updated.date', sortable: true })
}
headers.push({ title: '', value: 'actions', sortable: false })

</script>

<style lang="css">
</style>
