<template>
  <div
    v-if="authProvidersFetch.data.value"
    class="mb-6 mx-0 d-flex flex-wrap"
  >
    <v-btn
      v-if="sitePublic && sitePublic.authMode === 'ssoBackOffice'"
      :color="$uiConfig.theme.colors.primary"
      :href="mainSiteLoginUrl"
      v-bind="btnProps"
    >
      <v-avatar
        :style="`left:-1px;top:-1px;background-color: ${$vuetify.theme.current.colors.surface};`"
        size="29"
        class="elevation-1"
      >
        <v-img
          v-if="$uiConfig.theme.logo"
          :src="$uiConfig.theme.logo"
          alt=""
        />
        <logo v-else />
      </v-avatar>
      &nbsp;{{ mainPublicUrl.host }}
    </v-btn>
    <v-btn
      v-for="authProvider of authProvidersFetch.data.value.filter(p => !p.redirectMode || p.redirectMode.type === 'button')"
      :key="authProvider.type + ':' + authProvider.id"
      :color="authProvider.color"
      :href="providerLoginUrl(authProvider)"
      v-bind="btnProps"
    >
      <v-avatar
        :style="`left:-1px;top:-1px;background-color: ${$vuetify.theme.current.colors.surface};`"
        size="29"
        class="elevation-1"
      >
        <v-img
          v-if="authProvider.img"
          :src="authProvider.img"
          :alt="authProvider.title"
        />
        <v-icon
          v-else
          :alt="authProvider.title"
          :icon="authProvider.icon ?? mdiConnection"
          :color="authProvider.color"
          size="25"
        />
      </v-avatar>
      &nbsp;{{ authProvider.title }}
    </v-btn>
  </div>
</template>

<script lang="ts" setup>
import type { PublicAuthProvider } from '@sd/api/types'

const { authProvidersFetch, sitePublic, mainPublicUrl } = useStore()

const { redirect, email, invitToken, adminMode } = defineProps({
  redirect: { type: String, default: null },
  email: { type: String, required: true },
  invitToken: { type: String, default: null },
  adminMode: { type: Boolean, default: false }
})

const mainSiteLoginUrl = siteLoginUrl(mainPublicUrl.host)

watch(authProvidersFetch.data, (providers) => {
  const alwaysRedirectProvider = providers?.find(p => p.redirectMode?.type === 'always')
  if (alwaysRedirectProvider) {
    window.location.href = providerLoginUrl(alwaysRedirectProvider)
  }
}, { immediate: true })

function providerLoginUrl (authProvider: PublicAuthProvider) {
  if (authProvider.type === 'otherSite' && authProvider.host) {
    return siteLoginUrl(authProvider.host)
  }
  let sdUrl = $sdUrl
  if (authProvider.type === 'otherSiteProvider' && authProvider.host) {
    sdUrl = `${authProvider.host.startsWith('localhost:') ? 'http' : 'https'}://${authProvider.host}/simple-directory`
  }
  const url = new URL(`${sdUrl}/api/auth/${authProvider.type}/${authProvider.id}/login`)
  if (redirect) url.searchParams.append('redirect', redirect)
  if (email) url.searchParams.append('email', email)
  if (invitToken) url.searchParams.append('invit_token', invitToken)
  if (adminMode) url.searchParams.append('adminMode', 'true')
  return url.href
}

function siteLoginUrl (host: string) {
  const url = new URL(`${host.startsWith('localhost:') ? 'http' : 'https'}://${host}/simple-directory/login`)
  if (redirect) url.searchParams.append('redirect', redirect)
  if (email) url.searchParams.append('email', email)
  if (invitToken) url.searchParams.append('invit_token', invitToken)
  if (adminMode) url.searchParams.append('adminMode', 'true')
  return url.href
}

const btnProps = {
  size: 'small' as const,
  rounded: true,
  variant: 'flat' as const,
  class: 'pl-0 pr-3 mr-3 mb-2 text-none text-white'
}
</script>

<style lang="css" scoped>
</style>
