<template lang="html">
  <v-container
    fluid
    data-iframe-height
  >
    <v-row class="mt-3 mx-0">
      <h2 class="text-title-large mb-3">
        {{ $t('common.users') }}
        <site-users-csv-btn />
      </h2>
    </v-row>
    <site-users />
  </v-container>
</template>
