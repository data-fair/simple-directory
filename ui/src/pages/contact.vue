<template lang="html">
  <v-container
    :fluid="$route.query.fluid === 'true'"
    :class="{'pa-0': $route.query.fluid === 'true'}"
    data-iframe-height
  >
    <h2 class="text-headline-small mb-3">
      {{ $t('pages.contact.title') }}
    </h2>
    <v-form
      ref="form"
      v-model="valid"
      @submit.prevent
    >
      <v-text-field
        v-model="message.from"
        :rules="[v => !!v || $t('common.required'), v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || $t('common.invalidEmail')]"
        :disabled="token.loading.value"
        :label="$t('pages.contact.from')"
        name="email"
        class="mb-4"
        autocomplete="email"
        required
      />
      <v-text-field
        v-model="message.subject"
        :rules="[v => !!v || $t('common.required')]"
        :disabled="token.loading.value"
        :label="$t('pages.contact.subject')"
        name="subject"
        class="mb-4"
        required
      />
      <v-textarea
        v-model="message.text"
        :rules="[v => !!v || $t('common.required')]"
        :disabled="token.loading.value"
        :label="$t('pages.contact.text')"
        name="text"
        class="mb-4"
        required
      />
      <v-row>
        <v-spacer />
        <v-btn
          :disabled="!valid"
          color="primary"
          @click="send.execute()"
        >
          {{ $t('common.send') }}
        </v-btn>
      </v-row>
    </v-form>
  </v-container>
</template>

<script setup lang="ts">
import type { VForm } from 'vuetify/components'

const { t } = useI18n()

const newMessage = { from: '', subject: '', text: '' }

const message = ref({ ...newMessage })
const valid = ref(false)

const token = useFetch<string>($apiPath + '/auth/anonymous-action')

const form = ref<InstanceType<typeof VForm>>()
const send = useAsyncAction(async () => {
  await form.value?.validate()
  if (form.value?.isValid) {
    if (!token.data) return
    await $fetch('mails/contact', { method: 'POST', body: { ...message.value, token: token.data.value } })
    message.value = { ...newMessage }
    form.value?.resetValidation()
  }
}, { success: t('pages.contact.sent') })
</script>

<style lang="css">
</style>
