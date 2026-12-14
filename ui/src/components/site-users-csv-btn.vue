<template>
  <v-btn
    :href="csvUrl"
    :title="$t('common.downloadCsv')"
    :aria-label="$t('common.downloadCsv')"
    color="primary"
    class="mx-2"
    size="small"
    icon
  >
    <v-icon :icon="mdiFileTable" />
  </v-btn>
</template>

<script setup lang="ts">
const csvUrl = $apiPath + '/users?' + new URLSearchParams({ format: 'csv', size: '10000', sort: 'email', host: window.location.host, ...($sitePath ? { path: $sitePath } : {}) }).toString()
</script>
