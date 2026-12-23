<template lang="html">
  <v-container
    fluid
    data-iframe-height
  >
    <v-row class="mb-4 mx-0">
      <h2 class="text-title-large">
        {{ $t('common.sites') }} <span v-if="sites.data.value">({{ $n(sites.data.value.count) }})</span>
        <site-post @created="sites.refresh()" />
      </h2>
    </v-row>

    <v-data-table
      v-if="sites"
      :headers="headers"
      :items="sites.data.value?.results"
      :loading="sites.loading.value"
      :items-per-page="10000"
      item-key="id"
      class="border-sm"
      density="compact"
      hide-default-footer
    >
      <template
        v-if="sites.error.value"
        #no-data
      >
        <v-alert
          :text="getErrorMsg(sites.error.value)"
          color="error"
          variant="outlined"
          class="my-4"
        />
      </template>
      <template #item="props">
        <tr>
          <td v-if="props.item.theme.logo">
            <img
              :src="props.item.theme.logo.startsWith('/') ? `${protocol}//${props.item.host}${props.item.theme.logo}` : props.item.theme.logo"
              style="max-height: 100%"
            >
          </td>
          <td
            v-else
            :style="`min-width:50px;background-color:${props.item.theme.colors.primary}`"
          />
          <td>
            <a
              :href="`${protocol}//${props.item.host}${props.item.path ?? ''}`"
              target="blank"
              class="text-primary"
            >{{ `${props.item.host}${props.item.path ?? ''}` }}</a>
            <v-chip
              v-if="isMainSiteDoc(props.item)"
              size="x-small"
              color="primary"
              class="ml-2"
            >
              {{ $t('pages.admin.sites.mainSite') }}
            </v-chip>
          </td>
          <td>{{ props.item._id }}</td>
          <td>
            <router-link
              :to="`/organization/${props.item.owner.id}`"
              class="text-primary"
            >
              {{ props.item.owner.name }}
            </router-link>
          </td>
          <td>{{ props.item.authMode }}</td>
          <td>
            <v-btn
              v-for="authProvider of (props.item.authProviders || [])"
              :key="authProvider.type + ':' + authProvider.id"
              :color="authProvider.color as string"
              size="small"
              variant="flat"
              class="pl-0 pr-2 mr-2 mb-1 text-none text-white"
              style="cursor:default"
              rounded
            >
              <v-avatar
                :style="`left:-1px;top:-1px;background-color: ${$vuetify.theme.current.colors.surface};`"
                size="28"
                class="elevation-1"
              >
                <v-icon
                  v-if="authProvider.icon"
                  :color="authProvider.color as string"
                  size="25"
                >
                  {{ authProvider.icon }}
                </v-icon>
                <v-img
                  v-else-if="authProvider.img"
                  :src="authProvider.img as string"
                  :alt="authProvider.title as string"
                />
              </v-avatar>
              &nbsp;{{ authProvider.title }}
            </v-btn>
          </td>
          <td>
            <v-btn
              :title="$t('common.editTitle', {name: props.item.host})"
              :aria-label="$t('common.editTitle', {name: props.item.host})"
              :to="`/admin/sites/${props.item._id}`"
              :icon="mdiPencil"
              variant="text"
            />
            <confirm-menu
              yes-color="warning"
              @confirm="deleteSite.execute(props.item)"
            >
              <template #activator="{props: activatorProps}">
                <v-btn
                  :title="$t('common.delete')"
                  :aria-label="$t('common.delete')"
                  v-bind="activatorProps"
                  variant="text"
                  color="warning"
                  icon
                >
                  <v-icon :icon="mdiDelete" />
                </v-btn>
              </template>
            </confirm-menu>
            <v-btn
              :title="$t('pages.admin.sites.loginOnSite')"
              :aria-label="$t('pages.admin.sites.loginOnSite')"
              :icon="mdiLoginVariant"
              variant="text"
              @click="siteRedirect(props.item)"
            />
            <v-menu v-if="allWarnings(props.item).length">
              <template #activator="{props: colorWarningsMenuProps}">
                <v-btn
                  :title="$t('pages.admin.sites.colorWarnings')"
                  :aria-label="$t('pages.admin.sites.colorWarnings')"
                  :icon="mdiThemeLightDark"
                  color="warning"
                  class="mx-2"
                  variant="text"
                  v-bind="colorWarningsMenuProps"
                />
              </template>
              <v-list class="border-sm">
                <v-list-item
                  v-for="(warning, i) of allWarnings(props.item)"
                  :key="i"
                >
                  <v-list-item-title>
                    {{ warning }}
                  </v-list-item-title>
                </v-list-item>
              </v-list>
            </v-menu>
          </td>
        </tr>
      </template>
    </v-data-table>
  </v-container>
</template>

<script setup lang="ts">
import { getErrorMsg } from '@data-fair/lib-vue/ui-notif.js'

type SiteWithColorWarnings = Site & { colorWarnings: string[], mainSiteWarnings?: string[] }

const allWarnings = (site: SiteWithColorWarnings) => [...site.colorWarnings, ...(site.mainSiteWarnings ?? [])]

const { t } = useI18n()
const sites = useFetch<{ count: number, results: SiteWithColorWarnings[] }>($apiPath + '/sites', { query: { showAll: true } })
const protocol = window.location.protocol
const { isMainSiteDoc } = useStore()

const deleteSite = useAsyncAction(async (site: Site) => {
  await $fetch(`sites/${site._id}`, { method: 'DELETE' })
  sites.refresh()
})

const headers: { title: string, value?: string, sortable?: boolean }[] = [
  { title: '', value: 'theme.primaryColor', sortable: false },
  { title: t('common.host'), value: 'host' },
  { title: t('common.id'), value: '_id', sortable: false },
  { title: t('common.organization'), value: 'owner', sortable: false },
  { title: t('common.authMode'), value: 'authMode', sortable: false },
  { title: t('common.authProviders'), value: 'authProviders', sortable: false },
  { title: '', sortable: false }
]

const siteRedirect = (site: Site) => {
  $fetch<string>('auth/site_redirect', { method: 'POST', body: { redirect: `${window.location.protocol}//${site.host}` } })
    .then((res) => {
      window.location.replace(res)
    })
}
</script>

<style lang="css">
</style>
