<!-- eslint-disable vue/no-v-html -->
<template>
  <v-app-bar
    v-show="!delayedRendering"
    density="comfortable"
    style="background-color: transparent;"
    flat
  >
    <v-spacer />
    <df-lang-switcher :locales="$uiConfig.i18n.locales" />
  </v-app-bar>
  <v-row
    v-show="!delayedRendering"
    class="mt-6 justify-space-around"
    data-iframe-height
  >
    <v-col
      cols="12"
      style="max-width: 500px;"
    >
      <v-row class="justify-center mb-4">
        <v-col cols="auto">
          <img
            v-if="logoUrl"
            :src="logoUrl"
            :alt="sitePublic?.title || siteHost"
            style="max-width:250px;max-height:120px;"
          >
          <logo
            v-else
            style="height:100px"
          />
        </v-col>
      </v-row>
      <v-card
        class="pa-2"
        border="sm"
        rounded="xl"
        elevation="5"
      >
        <v-card-title
          class="text-label-large"
          style="white-space: normal;"
        >
          <h1 :class="{'mb-0': true, 'text-admin': adminMode}">
            {{ stepsTitles[step] || email }}
          </h1>
        </v-card-title>
        <v-window
          v-if="step !== null"
          v-model="step"
        >
          <v-window-item
            v-if="separateEmailPasswordSteps"
            value="preLogin"
          >
            <v-card-text>
              <auth-providers-login-links
                :redirect="redirect"
                :email="email"
              />
              <v-text-field
                id="email"
                v-model="email"
                :autofocus="true"
                :label="$t('pages.login.emailLabel')"
                :error-messages="emailError"
                density="comfortable"
                variant="outlined"
                name="email"
                class="mb-4"
                autocomplete="email"
                rounded
                @keyup.enter="preLogin"
              />
            </v-card-text>
            <v-card-actions>
              <v-spacer />
              <v-btn
                :disabled="!email"
                color="primary"
                variant="flat"
                class="text-uppercase"
                @click="preLogin"
              >
                {{ $t('common.next') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>
          <v-window-item value="login">
            <v-card-text>
              <p
                v-if="adminMode"
                class="text-warning mb-6"
              >
                {{ $t('pages.login.adminMode') }}
              </p>
              <template v-if="!orgStorage && !separateEmailPasswordSteps">
                <auth-providers-login-links
                  :redirect="redirect"
                  :email="email"
                  :admin-mode="adminMode"
                />
              </template>

              <v-form>
                <v-text-field
                  id="email"
                  v-model="email"
                  :autofocus="!email"
                  :label="$t('pages.login.emailLabel')"
                  :error-messages="emailError"
                  :disabled="separateEmailPasswordSteps"
                  density="comfortable"
                  variant="outlined"
                  name="email"
                  class="mb-4"
                  autocomplete="email"
                  rounded
                />
                <p
                  v-if="$uiConfig.passwordless && !adminMode"
                  class="mb-2 text-body-small"
                >
                  {{ $t('pages.login.passwordlessMsg1') }} <a
                    tabindex="0"
                    role="button"
                    class="text-primary"
                    @click="passwordlessAuth.execute()"
                    @keyup.enter="passwordlessAuth.execute()"
                  >{{ $t('pages.login.passwordlessMsg2') }}</a>
                </p>

                <v-text-field
                  id="password"
                  v-model="password"
                  :autofocus="!!email"
                  :label="$t('common.password')"
                  :type="showPassword ? 'text' : 'password'"
                  density="comfortable"
                  variant="outlined"
                  name="password"
                  autocomplete="current-password"
                  class="mt-4"
                  rounded
                  @keyup.enter="passwordAuth.execute()"
                >
                  <template #append-inner>
                    <password-reveal v-model="showPassword" />
                  </template>
                </v-text-field>
                <template v-if="twoFARequired">
                  <v-text-field
                    id="2fa"
                    v-model="twoFACode"
                    :label="$t('pages.login.2FACode')"
                    :error-messages="twoFAError"
                    :autofocus="true"
                    name="2fa"
                    autocomplete="one-time-code"
                    variant="outlined"
                    density="compact"
                    class="mt-4"
                    rounded
                    @keyup.enter="passwordAuth.execute()"
                  >
                    <template #append>
                      <v-tooltip

                        location="right"
                        max-width="400"
                      >
                        <template #activator="{props}">
                          <v-icon
                            v-bind="props"
                            :aria-label="$t('pages.login.2FAInfo')"
                            :icon="mdiInformation"
                            aria-hidden="false"
                            role="img"
                            tabindex="0"
                            color="info"
                          />
                        </template>
                        <div>{{ $t('pages.login.2FAInfo') }}</div>
                      </v-tooltip>
                    </template>
                  </v-text-field>
                </template>
                <df-ui-notif-alert
                  :notif="passwordAuth.notif.value ?? passwordlessAuth.notif.value"
                  :alert-props="{variant: 'text', class: 'pb-0'}"
                />
                <v-checkbox
                  v-if="!adminMode"
                  id="rememberMe"
                  v-model="rememberMe"
                  :label="$t('pages.login.rememberMe')"
                  density="comfortable"
                  color="primary"
                />
              </v-form>
              <v-row
                v-if="!readonly && !$uiConfig.onlyCreateInvited && !adminMode"
                class="ma-0"
              >
                <p class="my-1">
                  <a
                    tabindex="0"
                    role="button"
                    @click="createUserStep"
                    @keyup.enter="createUserStep"
                  >{{ $t('pages.login.createUserMsg2') }}</a>
                </p>
              </v-row>
              <v-row
                v-if="!readonly && !adminMode"
                class="ma-0"
              >
                <p class="my-1">
                  <a
                    :title="$t('pages.login.changePasswordTooltip')"
                    tabindex="0"
                    role="button"
                    @click="changePasswordAction.execute()"
                    @keyup.enter="passwordAuth.execute()"
                  >{{ $t('pages.login.changePassword') }}</a>
                </p>
              </v-row>
              <df-ui-notif-alert
                :notif="changePasswordAction.notif.value"
                :alert-props="{variant: 'text', class: 'pt-0'}"
              />
            </v-card-text>

            <v-card-actions>
              <v-btn
                v-if="separateEmailPasswordSteps"
                variant="text"
                @click="step='preLogin'"
              >
                {{ $t('common.back') }}
              </v-btn>
              <v-spacer />
              <v-btn
                :disabled="!email || !password || passwordAuth.loading.value"
                :color="adminMode ? 'admin' : 'primary'"
                variant="flat"
                class="text-uppercase"
                @click="passwordAuth.execute()"
              >
                {{ $t('common.login') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="adminMode">
            <v-card-text>
              <p class="text-warning mb-6">
                {{ $t('pages.login.adminModePromptMsg') }}
              </p>
            </v-card-text>
            <v-card-actions>
              <v-btn
                :disabled="passwordAuth.loading.value"
                variant="text"
                @click="declineAdminMode"
              >
                {{ $t('pages.login.adminModePromptDecline') }}
              </v-btn>
              <v-spacer />
              <v-btn
                :disabled="passwordAuth.loading.value"
                :loading="passwordAuth.loading.value"
                color="admin"
                variant="flat"
                class="text-uppercase"
                @click="acceptAdminMode"
              >
                {{ $t('pages.login.adminModePromptAccept') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="tos">
            <v-card-text>
              <p
                class="mb-4"
                v-html="sitePublic?.tosMessage || $t('pages.login.tosMsg', {tosUrl: $uiConfig.tosUrl})"
              />
              <v-checkbox
                v-model="tosAccepted"
                :label="$t('pages.login.tosConfirm')"
                color="primary"
              />
            </v-card-text>

            <v-card-actions>
              <v-btn
                variant="text"
                @click="step='login'"
              >
                {{ $t('common.back') }}
              </v-btn>
              <v-spacer />
              <v-btn
                :disabled="!tosAccepted"
                color="primary"
                variant="flat"
                class="text-uppercase"
                @click="step='createUser'"
              >
                {{ $t('common.next') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="createUser">
            <v-card-text>
              <v-alert
                v-if="invitPayload"
                type="info"
                variant="outlined"
                class="mb-6"
              >
                {{ $t('pages.login.createUserInvit', {name: invitPayload.n || invitPayload.id }) }}
              </v-alert>
              <auth-providers-login-links
                :redirect="redirect"
                :email="email"
                :invit-token="invitToken"
              />
              <v-form
                ref="createUserForm"
                class="d-flex flex-column ga-4"
              >
                <df-ui-notif-alert
                  :notif="createUser.notif.value"
                  :alert-props="{variant:'text'}"
                />
                <v-text-field
                  id="createuser-email"
                  v-model="email"
                  :autofocus="true"
                  :label="$t('pages.login.emailLabel')"
                  :rules="[v => !!v || $t('common.required')]"
                  :disabled="!!invitPayload"
                  name="createuser-email"
                  variant="outlined"
                  density="compact"
                  autocomplete="email"
                  required
                  rounded
                />

                <v-text-field
                  v-if="!sitePublic?.reducedPersonalInfoAtCreation"
                  v-model="newUser.firstName"
                  :label="$t('common.firstName')"
                  name="firstname"
                  variant="outlined"
                  density="compact"
                  autocomplete="given-name"
                  rounded
                  @keyup.enter="createUser.execute()"
                />

                <v-text-field
                  v-if="!sitePublic?.reducedPersonalInfoAtCreation"
                  v-model="newUser.lastName"
                  :label="$t('common.lastName')"
                  name="lastname"
                  variant="outlined"
                  density="compact"
                  autocomplete="family-name"
                  rounded
                  @keyup.enter="createUser.execute()"
                />

                <v-text-field
                  id="newUserPassword"
                  v-model="newUser.password"
                  :label="$t('common.password')"
                  :rules="newUserPasswordErrors"
                  :type="showNewUserPassword ? 'text' : 'password'"
                  name="newUserPassword"
                  validate-on="invalid-input"
                  autocomplete="new-password"
                  variant="outlined"
                  density="compact"
                  rounded
                  @keyup.enter="createUser.execute()"
                >
                  <template #append-inner>
                    <password-reveal v-model="showNewUserPassword" />
                  </template>
                </v-text-field>

                <v-text-field
                  v-model="newUserPassword2"
                  :label="$t('pages.login.newPassword2')"
                  :rules="newUserPassword2Errors"
                  :type="showNewUserPassword2 ? 'text' : 'password'"
                  name="newUserPassword2"
                  validate-on="invalid-input"
                  autocomplete="new-password"
                  variant="outlined"
                  density="compact"
                  rounded
                  @keyup.enter="createUser.execute()"
                >
                  <template #append-inner>
                    <password-reveal v-model="showNewUserPassword2" />
                  </template>
                </v-text-field>
              </v-form>
            </v-card-text>

            <v-card-actions>
              <v-btn
                variant="text"
                @click="step='login'"
              >
                {{ $t('common.back') }}
              </v-btn>
              <v-spacer />
              <v-btn
                :disabled="createUser.loading.value"
                color="primary"
                variant="flat"
                class="text-uppercase"
                @click="createUser.execute()"
              >
                {{ $t('pages.login.createUserConfirm') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="createUserConfirmed">
            <v-card-text>
              <p class="mb-2">
                {{ $t('pages.login.createUserConfirmed', {email}) }}
              </p>
              <p class="mb-2 text-body-small">
                {{ $t('common.spamWarning', {email}) }}
              </p>
            </v-card-text>
            <v-card-actions>
              <v-btn
                variant="text"
                @click="step='login'"
              >
                {{ $t('common.back') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="emailConfirmed">
            <v-card-text>
              <p class="mb-2">
                {{ $t('pages.login.passwordlessConfirmed', {email}) }}
              </p>
              <p class="mb-2 text-body-small">
                {{ $t('common.spamWarning', {email}) }}
              </p>
            </v-card-text>
            <v-card-actions>
              <v-btn
                variant="text"
                @click="step='login'"
              >
                {{ $t('common.back') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="changePasswordSent">
            <v-card-text>
              <p class="mb-2">
                {{ $t('pages.login.changePasswordSent', {email}) }}
              </p>
              <p class="mb-2 text-body-small">
                {{ $t('common.spamWarning', {email}) }}
              </p>
            </v-card-text>
            <v-card-actions>
              <v-btn
                variant="text"
                @click="step='login'"
              >
                {{ $t('common.back') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="changePassword">
            <v-card-text>
              <v-form
                ref="changePasswordForm"
                class="d-flex flex-column ga-4"
              >
                <p class="mb-2">
                  {{ $t('pages.login.newPasswordMsg') }}
                </p>

                <v-text-field
                  id="email"
                  v-model="email"
                  :label="$t('pages.login.emailLabel')"
                  name="email"
                  autocomplete="email"
                  style="display:none;"
                />
                <v-text-field
                  id="newPassword"
                  v-model="newPassword"
                  :autofocus="true"
                  :label="$t('pages.login.newPassword')"
                  :rules="newPasswordErrors"
                  :type="showNewPassword ? 'text' : 'password'"
                  name="newPassword"
                  validate-on="invalid-input"
                  autocomplete="new-password"
                  variant="outlined"
                  density="compact"
                  rounded
                >
                  <template #append-inner>
                    <password-reveal v-model="showNewPassword" />
                  </template>
                </v-text-field>
                <v-text-field
                  v-model="newPassword2"
                  :label="$t('pages.login.newPassword2')"
                  :rules="newPassword2Errors"
                  :type="showNewPassword2 ? 'text' : 'password'"
                  name="newPassword2"
                  validate-on="invalid-input"
                  autocomplete="new-password"
                  variant="outlined"
                  density="compact"
                  rounded
                  @keyup.enter="changePassword.execute()"
                >
                  <template #append-inner>
                    <password-reveal v-model="showNewPassword2" />
                  </template>
                </v-text-field>

                <df-ui-notif-alert
                  :notif="changePassword.notif.value"
                  :alert-props="{variant: 'text'}"
                />
              </v-form>
            </v-card-text>
            <v-card-actions>
              <v-spacer />
              <v-btn
                :disabled="!newPassword || newPassword !== newPassword2"
                color="primary"
                variant="flat"
                class="text-uppercase"
                @click="changePassword.execute()"
              >
                {{ $t('common.validate') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="configure2FA">
            <v-card-text>
              <v-alert
                :value="true"
                type="warning"
                variant="outlined"
                class="mb-4"
              >
                {{ $t('errors.2FANotConfigured') }}
              </v-alert>

              <template v-if="qrcode">
                <p class="mb-1">
                  {{ $t('pages.login.configure2FAQRCodeMsg') }}
                </p>
                <v-img
                  v-if="qrcode"
                  :src="qrcode"
                  :alt="$t('pages.login.configure2FAQRCode')"
                  max-width="170"
                  class="my-2"
                />
                <v-text-field
                  v-model="configure2FACode"
                  :label="$t('pages.login.configure2FACode')"
                  :autofocus="true"
                  autocomplete="one-time-code"
                  inputmode="numeric"
                  density="compact"
                  variant="outlined"
                  style="max-width: 210px;"
                  rounded
                  @keyup.enter="validate2FA.execute()"
                />
              </template>
            </v-card-text>

            <v-card-actions>
              <v-btn
                variant="text"
                @click="step='login'"
              >
                {{ $t('common.back') }}
              </v-btn>
              <v-spacer />
              <v-btn
                :disabled="!configure2FACode"
                color="primary"
                variant="flat"
                class="text-uppercase"
                @click="validate2FA.execute()"
              >
                {{ $t('common.validate') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="recovery2FA">
            <v-card-text>
              <v-alert
                :value="true"
                type="warning"
                variant="outlined"
                class="mb-4"
              >
                {{ $t('pages.login.recovery2FAInfo') }}
              </v-alert>

              <p class="mb-2">
                {{ $t('pages.login.recovery2FACode') }}
                <br>
                {{ recovery }}
                <v-btn
                  :title="$t('pages.login.recovery2FADownload')"
                  :aria-label="$t('pages.login.recovery2FADownload')"
                  :icon="mdiDownload"
                  variant="text"
                  class="mx-0"
                  color="warning"
                  @click="downloadRecovery"
                />
              </p>
            </v-card-text>

            <v-card-actions>
              <v-btn
                variant="text"
                @click="step='login'"
              >
                {{ $t('common.back') }}
              </v-btn>
              <v-spacer />
            </v-card-actions>
          </v-window-item>

          <v-window-item value="createOrga">
            <v-card-text>
              <v-alert
                :value="true"
                type="info"
                variant="outlined"
                class="mb-4"
              >
                {{ $t('pages.login.createUserOrganizationHelp') }}
              </v-alert>

              <df-ui-notif-alert
                :notif="createOrga.notif.value"
                :alert-props="{variant:'text'}"
              />

              <v-switch
                v-model="createOrganization.active"
                :label="$t('pages.login.createUserOrganization')"
                class="mb-2"
              />
              <template v-if="createOrganization.active">
                <v-text-field
                  v-model="createOrganization.name"
                  :label="$t('common.organizationName')"
                  :rules="[v => !!v || $t('common.required')]"
                  name="organizationName"
                  autocomplete="organization"
                  variant="outlined"
                  density="compact"
                  required
                  rounded
                />
              </template>
            </v-card-text>

            <v-card-actions>
              <v-spacer />
              <v-btn
                v-if="createOrganization.active"
                color="primary"
                variant="flat"
                class="text-uppercase"
                @click="createOrga.execute()"
              >
                {{ $t('common.validate') }}
              </v-btn>
              <v-btn
                v-else
                color="primary"
                variant="flat"
                @click="goToRedirect"
              >
                {{ $t('common.continue') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="plannedDeletion">
            <v-card-text>
              <cancel-deletion @cancelled="goToRedirect" />
            </v-card-text>

            <v-card-actions>
              <v-spacer />
              <v-btn
                color="primary"
                variant="flat"
                class="text-uppercase"
                @click="goToRedirect"
              >
                {{ $t('common.continue') }}
              </v-btn>
            </v-card-actions>
          </v-window-item>

          <v-window-item value="partnerInvitation">
            <v-card-text>
              <partner-invitation @accepted="goToRedirect()" />
            </v-card-text>
          </v-window-item>

          <v-window-item value="changeHost">
            <v-card-text>
              <change-host
                v-if="actionPayload"
                :user="actionPayload"
                :action-token="actionToken"
                @go-to="(newStep: string) => step = newStep"
              />
            </v-card-text>
          </v-window-item>

          <v-window-item value="error">
            <v-card-text v-if="error">
              <v-alert
                :value="true"
                type="error"
                variant="outlined"
              >
                {{ $te('errors.' + error) ? $t('errors.' + error) : error }}
              </v-alert>
            </v-card-text>

            <v-card-actions>
              <v-btn
                variant="text"
                @click="clearError"
              >
                {{ $t('common.back') }}
              </v-btn>
              <v-spacer />
            </v-card-actions>
          </v-window-item>
        </v-window>
      </v-card>
      <p
        v-if="$uiConfig.maildev.active"
        class="mt-4"
      >
        <a
          :href="$uiConfig.maildev.url"
          class="text-primary"
        >{{ $t('pages.login.maildevLink') }}</a>
      </p>
    </v-col>
  </v-row>
</template>

<script lang="ts" setup>
import type { ActionPayload, ShortenedInvitation } from '@sd/api/types'
import type { VForm } from 'vuetify/components'
import type { PostUserReq } from '@sd/api/doc/users/post-req/index.ts'
import type { PatchUserReq } from '@sd/api/doc/users/patch-req/index.ts'
import type { PostOrganizationReq } from '@sd/api/doc/organizations/post-req/index.ts'
import type { PostPasswordlessAuthReq } from '@sd/api/doc/auth/post-passwordless-req/index.ts'
import type { PostPasswordAuthReq } from '@sd/api/doc/auth/post-password-req/index.ts'
import type { PostActionAuthReq } from '@sd/api/doc/auth/post-action-req/index.ts'
import { jwtDecode } from 'jwt-decode'
import debugModule from 'debug'
import { validatePassword } from '@sd/shared/password'
import { urlUnder } from '@sd/shared/url-under'

const debug = debugModule('sd:login')

const reactiveSearchParams = useReactiveSearchParams()
const { t, locale } = useI18n()
const { user, switchOrganization } = useSession()
const { authProvidersFetch, sitePublic, mainPublicUrl } = useStore()

const previousTitle = document.title
document.title = t('pages.login.title')
onUnmounted(() => { document.title = previousTitle })

const error = useStringSearchParam('error')
const plannedDeletion = reactiveSearchParams.planned_deletion
const adminMode = useBooleanSearchParam('adminMode')
let orgId = reactiveSearchParams.org as string | undefined
let depId = reactiveSearchParams.dep as string | undefined
const readonly = $uiConfig.readonly || useBooleanSearchParam('readonly').value
const redirect = reactiveSearchParams.redirect

const email = ref<string>(reactiveSearchParams.email ?? '')
const emailError = ref<string | null>(null)
const password = ref('')
const showPassword = ref(false)

const orgStorage = useBooleanSearchParam('org_storage')
const membersOnly = useBooleanSearchParam('members_only')
const rememberMe = ref(true)

const showNewPassword = ref(false)
const showNewPassword2 = ref(false)
const newPassword = ref('')
const newPasswordErrors = computed(() => {
  if (!newPassword.value) return ['']
  return [validatePassword(newPassword.value, $uiConfig.passwordValidation, $uiConfig.publicMessages[locale.value])]
})
const newPassword2 = ref('')
const newPassword2Errors = computed(() => {
  if (!newPassword2.value) return ['']
  if (newPassword.value !== newPassword2.value) return [t('errors.differentPasswords')]
  return []
})

const newUser = ref({ firstName: '', lastName: '', password: '' })
const newUserPasswordErrors = computed(() => {
  if (!newUser.value.password) return ['']
  return [validatePassword(newUser.value.password, $uiConfig.passwordValidation, $uiConfig.publicMessages[locale.value])]
})
const newUserPassword2 = ref('')
const newUserPassword2Errors = computed(() => {
  if (!newUserPassword2.value) return ['']
  if (newUser.value.password !== newUserPassword2.value) return [t('errors.differentPasswords')]
  return []
})
const showNewUserPassword = ref(false)
const showNewUserPassword2 = ref(false)
const tosAccepted = ref(false)
const createOrganization = ref({ active: false, name: '' })

const qrcode = ref('')
const configure2FACode = ref('')
const twoFARequired = ref(false)
const adminModeDeclined = ref(false)
const twoFACode = ref('')
const recovery = ref('')
const twoFAError = ref<string | null>(null)

const invitToken = reactiveSearchParams.invit_token
const invitPayload = invitToken ? jwtDecode(invitToken) as ShortenedInvitation : null

const actionToken = useStringSearchParam('action_token')
const actionPayload = actionToken.value ? jwtDecode(actionToken.value) as ActionPayload : null

const siteHost = window.location.host

const logoUrl = computed(() => {
  if (reactiveSearchParams.logo) return reactiveSearchParams.logo
  if (sitePublic.value?.theme.logo) return sitePublic.value?.theme.logo
  if (orgId) return `${$sdUrl}/api/avatars/organization/${orgId}/avatar.png`
  if ($uiConfig.theme.logo) return $uiConfig.theme.logo
  return null
})

const stepsTitles: Record<string, string> = {
  preLogin: t('pages.login.title'),
  login: t('pages.login.title'),
  adminMode: t('pages.login.adminModePromptTitle'),
  emailConfirmed: t('common.checkInbox'),
  createUser: t('pages.login.createUserMsg2'),
  createUserConfirmed: t('pages.login.createUserConfirm'),
  changePasswordSent: t('pages.login.changePassword'),
  error: t('pages.login.error'),
  configure2FA: t('pages.login.configure2FA'),
  recovery2FA: t('pages.login.recovery2FA'),
  createOrga: t('common.createOrganization'),
  plannedDeletion: t('pages.login.plannedDeletion'),
  partnerInvitation: t('pages.login.partnerInvitation'),
  changeHost: t('pages.login.changeHost')
}
const createUserStep = () => {
  step.value = $uiConfig.tosUrl ? 'tos' : 'createUser'
}
const step = ref<string>(reactiveSearchParams.step ?? 'login')
if (actionPayload && actionPayload.action === 'changePassword') {
  step.value = 'changePassword'
  email.value = actionPayload.email
} if (actionPayload && actionPayload.action === 'changeHost') {
  step.value = 'changeHost'
  email.value = actionPayload.email
} else if (invitPayload) {
  createUserStep()
  orgId = invitPayload.id
  depId = invitPayload.ds?.length ? invitPayload.ds[0] : invitPayload.d
  email.value = invitPayload.e
} else if (plannedDeletion) {
  step.value = 'plannedDeletion'
}
if (error.value) {
  step.value = 'error'
}

// fetched lazily so the notBefore (8s) is almost certainly elapsed by the time the user submits
const createUserToken = useFetch<string>($apiPath + '/auth/anonymous-action', { immediate: false })

watch(step, () => {
  if (step.value === 'login' && !authProvidersFetch.data.value) {
    authProvidersFetch.refresh()
  }
  if ((step.value === 'createUser' || step.value === 'tos') && !createUserToken.data.value) {
    createUserToken.refresh()
  }
}, { immediate: true })
const separateEmailPasswordSteps = computed(() => {
  return !!authProvidersFetch.data.value?.find(p => p.redirectMode?.type === 'emailDomain')
})
watch(separateEmailPasswordSteps, (value) => {
  if (value) step.value = 'preLogin'
})

let redirectToOtherSite = false
if (sitePublic.value?.authMode === 'onlyBackOffice' && !['createOrga', 'plannedDeletion'].includes(step.value)) {
  redirectToOtherSite = true
  window.location.replace(window.location.href.replace($sdUrl, mainPublicUrl.href))
}
if (sitePublic.value?.authMode === 'onlyOtherSite' && sitePublic.value?.authOnlyOtherSite && !['createOrga', 'plannedDeletion'].includes(step.value)) {
  // WARNING: this auth mode is not yet compatible with sites that have a path prefix
  redirectToOtherSite = true
  const otherSiteLoginUrl = new URL(window.location.href)
  otherSiteLoginUrl.host = sitePublic.value?.authOnlyOtherSite
  window.location.replace(otherSiteLoginUrl.href)
}
if (user.value && redirect && !urlUnder(redirect, $siteUrl) && ['login', 'preLogin'].includes(step.value)) {
  redirectToOtherSite = true
  // we must be in "otherSite" auth mode
  $fetch<string>('auth/site_redirect', { method: 'POST', body: { redirect } })
    .then((res) => window.location.replace(res), () => window.location.replace($siteUrl + '/simple-directory/me'))
}

const delayedRendering = computed(() => {
  if (redirectToOtherSite) {
    debug('do not render login page because we are redirecting to another site')
    return true
  }
  // step is not login, render immediately
  if (step.value !== 'login') {
    debug('render login page, step is not login')
    return false
  }
  // we have to wait for auth providers
  if (!authProvidersFetch.data.value) {
    debug('do not render login page, waiting for auth providers')
    return true
  }
  // we have to wait for the redirection to be done by auth-providers-login-links.vue
  if (authProvidersFetch.data.value.find(p => p.redirectMode?.type === 'always')) {
    debug('do not render login page, waiting for auth providers to auth provider')
    return true
  }
  debug('render login page')
  return false
})

function preLogin () {
  if (!authProvidersFetch.data.value) return
  if (!email.value.trim()) return
  const authProvider = authProvidersFetch.data.value.find(p => p.redirectMode?.type === 'emailDomain' && p.redirectMode.emailDomain?.toLowerCase() === email.value.trim().toLowerCase().split('@')[1])
  if (authProvider) {
    const url = new URL(`${$sdUrl}/api/auth/${authProvider.type}/${authProvider.id}/login`)
    if (redirect) url.searchParams.append('redirect', redirect)
    if (email.value) url.searchParams.append('email', email.value)
    if (invitToken) url.searchParams.append('invit_token', invitToken)
    window.location.href = url.href
  } else {
    step.value = 'login'
  }
}

const createUserForm = ref<InstanceType<typeof VForm>>()
const createUser = useAsyncAction(async () => {
  showNewUserPassword.value = showNewUserPassword2.value = false
  await createUserForm.value?.validate()
  if (!createUserForm.value?.isValid) return
  if (!createUserToken.data.value) return
  const body: PostUserReq['body'] = { email: email.value, ...newUser.value, token: createUserToken.data.value }
  const link = await $fetch('users', {
    method: 'POST',
    body,
    params: {
      redirect,
      org: orgId,
      dep: depId,
      invit_token: invitToken
    }
  })
  password.value = newUser.value.password
  if (invitToken) window.location.href = link
  else step.value = 'createUserConfirmed'
}, { catch: 'all' })

const createOrga = useAsyncAction(async () => {
  if (!createOrganization.value.name) return
  if (!user.value) return
  const body: PostOrganizationReq['body'] = { name: createOrganization.value.name }
  const orga = await $fetch('organizations', { method: 'POST', body })
  const userPatch: PatchUserReq['body'] = { ignorePersonalAccount: true, defaultOrg: orga.id }
  await $fetch('users/' + user.value.id, { method: 'PATCH', body: userPatch })
  switchOrganization(orga.id, undefined, undefined, false)
  goToRedirect()
}, { catch: 'all' })

const passwordlessAuth = useAsyncAction(async () => {
  emailError.value = null
  const body: PostPasswordlessAuthReq['body'] = {
    email: email.value,
    rememberMe: rememberMe.value,
    org: orgId,
    dep: depId,
    membersOnly: membersOnly.value,
    orgStorage: orgStorage.value
  }
  await $fetch('auth/passwordless', { method: 'POST', body, params: { redirect } })
  step.value = 'emailConfirmed'
}, { catch: 'all' })

const passwordAuth = useAsyncAction(async () => {
  showPassword.value = false
  try {
    const body: PostPasswordAuthReq['body'] = {
      email: email.value,
      password: password.value,
      adminMode: adminMode.value,
      offerAdminMode: !adminMode.value && !adminModeDeclined.value,
      rememberMe: rememberMe.value && !adminMode.value,
      org: orgId,
      dep: depId,
      '2fa': twoFACode.value,
      membersOnly: membersOnly.value,
      orgStorage: orgStorage.value
    }
    const res = await $fetch<string | { step: string }>('auth/password', { method: 'POST', body, params: { redirect } })
    if (typeof res === 'object' && res?.step === 'adminMode') {
      step.value = 'adminMode'
      return
    }
    window.location.href = res as string
  } catch (error: any) {
    if (error.status && error.status < 500) {
      if (error.data === '2fa-missing') {
        step.value = 'configure2FA'
        init2FA.execute()
      } else if (error.data === '2fa-required') {
        twoFARequired.value = true
        twoFAError.value = null
      } else if (error.data === '2fa-bad-token') {
        twoFAError.value = t('errors.bad2FAToken')
      } else {
        twoFAError.value = null
        throw error
      }
    } else {
      throw error
    }
  }
}, { catch: 'all' })
watch(() => email.value + password.value, () => { passwordAuth.notif.value = undefined; adminModeDeclined.value = false })

// in-login admin mode proposal (step 'adminMode', see api/src/auth/router.ts offerAdminMode):
// both paths resubmit the password held in form state; accept goes through the full
// adminMode validation including the fresh-TOTP rule (a 2fa-required error brings the
// user back to the login step with the TOTP field visible)
const acceptAdminMode = () => {
  adminMode.value = true
  step.value = 'login'
  passwordAuth.execute()
}
const declineAdminMode = () => {
  adminModeDeclined.value = true
  step.value = 'login'
  passwordAuth.execute()
}

const changePasswordAction = useAsyncAction(async () => {
  const body: PostActionAuthReq['body'] = {
    email: email.value,
    action: 'changePassword',
    target: window.location.href
  }
  await $fetch('auth/action', { method: 'POST', body })
  step.value = 'changePasswordSent'
}, { catch: 'all' })
watch(email, () => { changePasswordAction.notif.value = undefined })

const changePasswordForm = ref<InstanceType<typeof VForm>>()
const changePassword = useAsyncAction(async () => {
  showNewPassword.value = showNewPassword2.value = false
  if (!actionPayload) return
  await changePasswordForm.value?.validate()
  if (!changePasswordForm.value?.isValid) return
  await $fetch(`users/${actionPayload.id}/password`, {
    method: 'POST',
    body: { password: newPassword.value },
    params: { action_token: actionToken.value }
  })
  password.value = newPassword.value
  if (actionPayload.redirect) {
    // renewal was performed on the account-main site after being redirected from a
    // non-standalone secondary site — send the user back to complete login there.
    window.location.href = actionPayload.redirect
    return
  }
  step.value = 'login'
  actionToken.value = ''
}, { catch: 'all' })
watch(newPassword, () => { changePassword.notif.value = undefined })

const init2FA = useAsyncAction(async () => {
  // initialize secret
  const res = await $fetch('2fa', {
    method: 'POST',
    body: {
      email: email.value,
      password: password.value
    }
  })
  qrcode.value = res.qrcode
  configure2FACode.value = ''
})

const validate2FA = useAsyncAction(async () => {
  // validate secret with initial token
  const res = await $fetch('2fa', {
    method: 'POST',
    body: {
      email: email.value,
      password: password.value,
      token: configure2FACode.value
    }
  })
  configure2FACode.value = ''
  recovery.value = res.recovery
  step.value = 'recovery2FA'
  twoFARequired.value = true
})

function downloadRecovery () {
  const element = document.createElement('a')
  const contentHeader = t('pages.login.recovery2FAContent', { name: `${window.location.host}` })
  const content = `${contentHeader}

${recovery.value}`
  element.setAttribute('href', 'data:text/plain;charset=utf-8,' + encodeURIComponent(content))
  element.setAttribute('download', window.location.host.replace(/\./g, '-') + '-2fa-recovery.txt')
  element.style.display = 'none'
  document.body.appendChild(element)
  element.click()
  document.body.removeChild(element)
}

function clearError () {
  error.value = ''
  window.location.reload()
}

// a redirect of the query is followed directly only under the current site, any other goes through the
// server that checks it against the registered sites (site_redirect, prepareCallbackUrl)
async function goToRedirect () {
  const defaultRedirect = $siteUrl + '/simple-directory/me'
  if (!redirect || urlUnder(redirect, $siteUrl) || urlUnder(redirect, mainPublicUrl.origin)) {
    window.location.href = redirect || defaultRedirect
    return
  }
  try {
    window.location.href = await $fetch<string>('auth/site_redirect', { method: 'POST', body: { redirect } })
  } catch {
    window.location.href = defaultRedirect
  }
}
</script>
