<template lang="html">
  <v-container
    fluid
    data-iframe-height
  >
    <v-row class="mb-4 mx-0">
      <h2 class="text-title-large">
        {{ $t('common.users') }}
        <site-users-csv-btn />
      </h2>
    </v-row>
    <site-users />
  </v-container>
</template>
