import path from 'node:path'
import { defineConfig } from 'vite'
import Vue from '@vitejs/plugin-vue'
import VueRouter from 'vue-router/vite'
import VueI18nPlugin from '@intlify/unplugin-vue-i18n/vite'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
// import webfontDownload from 'vite-plugin-webfont-dl'
import Vuetify from 'vite-plugin-vuetify'
import microTemplate from '@data-fair/lib-utils/micro-template.js'
import { autoImports, componentsResolver, settingsPath } from '@data-fair/lib-vuetify/vite.js'
import { commonjsDeps } from '@koumoul/vjsf/utils/build.js'

// const devSitePath = '/site-prefix'
const devSitePath = ''

const port = (name: string) => {
  const value = Number(process.env[name])
  if (!Number.isInteger(value)) throw new Error(`${name} is not set`)
  return value
}

// https://vite.dev/config/
export default defineConfig(({ command, isPreview }) => ({
  base: devSitePath + '/simple-directory',
  optimizeDeps: { include: commonjsDeps },
  resolve: {
    alias: {
      '~': path.resolve(import.meta.dirname, 'src/')
    },
  },
  html: {
    cspNonce: '{CSP_NONCE}'
  },
  plugins: [
    {
      // for html.cspNonce vite injects <meta property="csp-nonce" nonce="…">, without the
      // content attribute that the HTML spec requires next to property: W3C rejects it (RGAA 8.2)
      name: 'csp-nonce-meta-content',
      transformIndexHtml: {
        order: 'post',
        handler: (html: string) => html.replace(/<meta property="csp-nonce"([^>]*)>/, '<meta property="csp-nonce"$1 content="">')
      }
    },
    // we used this once to download fonts and prepare webfonts.css but we moved
    // and slightly transformed the result in public/fonts
    /* webfontDownload([
      'https://fonts.googleapis.com/css2?family=Nunito:ital,wght@0,200..1000;1,200..1000&display=swap'
    ], {
      injectAsStyleTag: false,
      assetsSubfolder: 'fonts'
    }), */
    VueRouter({
      dts: './dts/typed-router.d.ts',
      // dev pages are never bundled; the vite command is reliable where an inherited NODE_ENV is not
      exclude: command === 'build' ? ['src/pages/dev.vue'] : []
    }),
    Vue({ template: { compilerOptions: { isCustomElement: (tag) => ['d-frame'].includes(tag) || tag.startsWith('cropper-') } } }),
    VueI18nPlugin(),
    Vuetify({ styles: { configFile: settingsPath } }),
    AutoImport({
      dts: './dts/auto-imports.d.ts',
      vueTemplate: true,
      imports: [
        ...(autoImports as any),
        {
          from: '@sd/api/types',
          imports: ['Organization', 'User', 'Member', 'Partner', 'Invitation', 'Site', 'Limits'],
          type: true,
        },
        {
          '~/context': ['$uiConfig', '$sitePath', '$cspNonce', '$siteUrl', '$sdUrl', '$apiPath', '$fetch'],
          '@mdi/js': [
            'mdiAccount',
            'mdiAccountCircle',
            'mdiAccountGroup',
            'mdiAccountMultiple',
            'mdiAccountSwitch',
            'mdiAlertCircle',
            'mdiBell',
            'mdiCancel',
            'mdiCellphone',
            'mdiCheck',
            'mdiCheckCircle',
            'mdiCog',
            'mdiConnection',
            'mdiContentCopy',
            'mdiDelete',
            'mdiDevices',
            'mdiDotsVertical',
            'mdiDownload',
            'mdiEmail',
            'mdiEye',
            'mdiEyeOffOutline',
            'mdiEyeOutline',
            'mdiFamilyTree',
            'mdiFileTable',
            'mdiGraph',
            'mdiInformation',
            'mdiMagnify',
            'mdiPencil',
            'mdiPlus',
            'mdiRefresh',
            'mdiRobot',
            'mdiRss',
            'mdiSend',
            'mdiShieldAlert',
            'mdiSort',
            'mdiSwapHorizontal',
            'mdiWeb',
            'mdiMonitorCellphoneStar',
            'mdiThemeLightDark',
            'mdiLoginVariant',
            'mdiLogout'
          ]
        }
      ],
      dirs: [
        'src/utils',
        'src/composables'
      ]
    }),
    Components({ dts: './dts/components.d.ts', resolvers: [componentsResolver] }),
    {
      name: 'inject-site-context',
      async transformIndexHtml (html) {
        // in production this injection will be performed by an express middleware
        if (process.env.NODE_ENV !== 'development') return html
        const { prepareUiConfig } = await import('@data-fair/lib-express')
        const { uiConfig } = await import('../api/src/ui-config.ts')
        const { defaultThemeCssHash } = await import('../api/src/utils/theme.ts')
        const { defaultPublicSiteInfoHash } = await import('../api/src/utils/public-site-info.ts')
        const { uiConfigPath } = prepareUiConfig(uiConfig)
        return microTemplate(html, {
          SITE_PATH: devSitePath,
          UI_CONFIG_PATH: uiConfigPath,
          THEME_CSS_HASH: defaultThemeCssHash,
          PUBLIC_SITE_INFO_HASH: defaultPublicSiteInfoHash,
          SITE_TITLE: 'Simple Directory'
        })
      }
    }
  ],
  experimental: {
    renderBuiltUrl (filename, { hostType }) {
      if (hostType === 'html') return '{SITE_PATH}/simple-directory/' + filename
      return { relative: true }
    }
  },
  ...(command === 'serve' && !isPreview
    ? { server: { port: port('DEV_UI_PORT'), strictPort: true, hmr: { port: port('DEV_UI_HMR_PORT') } } }
    : {})
}))
