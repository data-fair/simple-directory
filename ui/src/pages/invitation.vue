<!-- eslint-disable vue/no-v-html -->
<template>
  <v-container
    class="fill-height d-flex align-center flex-wrap"
    data-iframe-height
  >
    <v-row class="align-center">
      <v-col class="text-center">
        <h3 class="text-display-small">
          {{ $t('pages.invitation.title') }}
        </h3>

        <v-divider class="my-4" />

        <span
          v-if="sameUser"
          class="text-body-large"
          v-html="$t('pages.invitation.msgSameUser', {profileUrl: $sdUrl + '/me'})"
        />
        <span
          v-else
          class="text-body-large"
          v-html="$t('pages.invitation.msgDifferentUser', {loginUrl: $sdUrl + '/login?email=' + encodeURIComponent(email)})"
        />
      </v-col>
    </v-row>
  </v-container>
</template>

<script setup lang="ts">
import { sameEmail } from '@sd/shared/same-email'

const email = useStringSearchParam('email')
const { user } = useSession()
const sameUser = sameEmail(user.value?.email, email.value)
</script>
