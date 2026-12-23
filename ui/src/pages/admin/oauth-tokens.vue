<template lang="html">
  <v-container
    fluid
    data-iframe-height
  >
    <v-row class="mb-4 mx-0">
      <h2 class="text-title-large">
        {{ $t('common.oauthTokens') }} <span v-if="oauthTokens.data.value">({{ $n(oauthTokens.data.value?.count) }})</span>
      </h2>
    </v-row>

    <v-data-table
      v-if="oauthTokens"
      :headers="headers"
      :items="oauthTokens.data.value?.results"
      :loading="oauthTokens.loading.value"
      :items-per-page="10000"
      class="elevation-1"
      item-key="id"
      hide-default-footer
    >
      <template
        v-if="oauthTokens.error.value"
        #no-data
      >
        <v-alert
          :text="getErrorMsg(oauthTokens.error.value)"
          color="error"
          variant="outlined"
          class="my-4"
        />
      </template>
      <template #item="props">
        <tr>
          <td>
            {{ JSON.stringify(props.item) }}
          </td>
        </tr>
      </template>
    </v-data-table>
  </v-container>
</template>

<script setup lang="ts">
import { getErrorMsg } from '@data-fair/lib-vue/ui-notif.js'

const oauthTokens = useFetch<{ count: number, results: any[] }>($apiPath + '/oauth-tokens')

const headers = [
  { text: '', value: 'json', sortable: false }
]

</script>

<style lang="css">
</style>
