import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import istanbul from 'vite-plugin-istanbul';

/**
 * vite-plugin-istanbul, with the coverage of .vue files on the right lines.
 *
 * The plugin (v9) instruments the code compiled from a .vue file against a
 * made-up source map, which maps line N of that code to line N of the .vue file
 * (https://github.com/iFaxity/vite-plugin-istanbul/issues/435). Compiling moves
 * the code around, so e2e hits landed on comments, blank lines and types instead
 * of the statements. Other files it instruments against Vite's real source map,
 * so it's given a .vue file's code under an id that it doesn't take for a Vue
 * chunk but still reads as that file (X.vue?vue&istanbul in place of X.vue or
 * X.vue?vue&type=script&…). That leans on how the plugin reads ids: recheck it
 * when upgrading the plugin, and drop it once the issue is fixed.
 */
function istanbulPlugin(options: Parameters<typeof istanbul>[0]) {
  const plugin = istanbul(options);
  const transform = plugin.transform as (this: unknown, code: string, id: string, ...rest: unknown[]) => unknown;
  plugin.transform = function (this: unknown, code: string, id: string, ...rest: unknown[]) {
    // When the code is in X.vue?vue&type=script…, X.vue only imports it. The
    // plugin skips that module by its own id; instrumenting it too would record
    // a second coverage object for X.vue.
    const isVueCode = /\.vue(\?vue&type=script|$)/.test(id) && !code.includes('import _sfc_main from');
    return transform.call(this, code, isVueCode ? `${id.split('?')[0]}?vue&istanbul` : id, ...rest);
  } as typeof plugin.transform;
  return plugin;
}

// Only instrument the client bundle for coverage when COVERAGE is set (the e2e
// coverage run sets it via playwright.config.ts webServer env). Normal dev and
// production builds never load this plugin, so no coverage counters ship.
const coveragePlugins = process.env.COVERAGE
  ? [istanbulPlugin({
      // All of the app's own source. Coverage leaves out any file in neither this
      // list nor vitest.config.ts's, so add new folders and top-level files here.
      include: ['components/**', 'pages/**', 'composables/**', 'services/**', 'util/**', 'middleware/**', 'plugins/**', 'layouts/**', 'app/**', 'app.vue', 'error.vue'],
      extension: ['.js', '.ts', '.vue'],
      requireEnv: false,
      // The e2e coverage run serves a production build (nuxt build && preview) so
      // routes are pre-compiled; instrument that build, not just the dev server.
      forceBuildInstrument: true
    })]
  : [];

// Nuxt's own router options, whose scroll behaviour app/router.options.ts wraps.
// The nuxt package doesn't export them, and the app's options replace them
// rather than merge with them.
const nuxtRouterOptions = join(
  dirname(createRequire(import.meta.url).resolve('nuxt/package.json')),
  'dist/pages/runtime/router.options.js'
);

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@bootstrap-vue-next/nuxt',
    '@nuxt/eslint',
    '@nuxtjs/google-fonts',
    '@sentry/nuxt/module',
  ],
  ssr: false,
  devtools: { enabled: true },
  app: {
    head: {
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      ],
      link: [
        { rel: 'stylesheet', href: 'https://material-icons.github.io/material-icons-font/css/outline.css' },
      ],
    },
    pageTransition: { name: 'page', mode: 'out-in' },
  },
  css: [
    '~/assets/scss/main.scss',
  ],
  // Shown in the empty index.html until the app has loaded (it's a client-only SPA).
  spaLoadingTemplate: 'spa-loading-template.html',
  runtimeConfig: {
    public: {
      // Reported as Sentry's `environment`: the build's ENV (production, stage or dev,
      // set by deploy-to-azure.yml), or development when ENV is unset.
      sentryEnvironment: process.env.ENV || 'development'
    }
  },
  // Source is at the root; otherwise Nuxt 4 uses app/ once it holds more than router.options.ts.
  srcDir: '.',
  alias: {
    '#nuxt-router-options': nuxtRouterOptions
  },
  sourcemap: { client: 'hidden' },
  devServer: {
    host: '0.0.0.0',
  },
  compatibilityDate: '2024-10-24',
  nitro: {
    // Route every backend the SPA calls through the dev server so requests are
    // same-origin — this avoids CORS when browsing under any hostname. Each
    // client's base URL (VITE_* in .env) must be the matching relative prefix,
    // e.g. VITE_API_URL=/api/v1/, VITE_OSM_URL=/osm/, VITE_TDEI_API_URL=/tdei/v1/.
    // `changeOrigin` makes the upstream see its own Host (needed for TLS/vhosts).
    devProxy: {
      '/api': { target: 'https://api.workspaces-dev.sidewalks.washington.edu/api/', changeOrigin: true },
      '/osm': { target: 'https://osm.workspaces-dev.sidewalks.washington.edu/', changeOrigin: true },
      '/tdei': { target: 'https://api-dev.tdei.us/api/', changeOrigin: true },
      '/tdei-user': { target: 'https://portal-api-dev.tdei.us/api/', changeOrigin: true },
      '/rapid2': { target: 'https://wsrapid.blob.core.windows.net/editor/dev/rapid2/', changeOrigin: true },
      '/rapid3': { target: 'https://wsrapid.blob.core.windows.net/editor/dev/rapid3/', changeOrigin: true },
      '/pathways': { target: 'https://pathways.workspaces-dev.sidewalks.washington.edu/', changeOrigin: true },

      // Local backend (repo workspaces-backend) instead of the shared dev API:
      // '/api': { target: 'http://localhost:8000/api/', changeOrigin: true },
      // '/osm': { target: 'http://localhost:8000/workspaces/', changeOrigin: true },
      // '/rapid': { target: 'http://localhost:8080/dist', changeOrigin: true },
      // '/rapid3': { target: 'http://localhost:8080/dist', changeOrigin: true },
      // '/pathways': { target: 'http://localhost:8080/dist', changeOrigin: true },
    },
  },
  vite: {
    plugins: coveragePlugins,
    server: {
      allowedHosts: [
        '.local',
        '.internal',
        '.sidewalks.washington.edu',
      ],
    },
    optimizeDeps: {
      // Pre-bundle these dependencies to avoid reloads during development:
      include: [
        '@osmcha/maplibre-adiff-viewer',
        '@osmcha/osmchange-parser',
        '@sindresorhus/slugify',
        '@vue/devtools-core',
        '@vue/devtools-kit',
        '@zip.js/zip.js',
        'ajv', // CJS
        'ajv-formats', // CJS
        'bootstrap-vue-next',
        'bootstrap-vue-next/components/BAlert',
        'bootstrap-vue-next/components/BApp',
        'bootstrap-vue-next/components/BBadge',
        'bootstrap-vue-next/components/BButton',
        'bootstrap-vue-next/components/BCard',
        'bootstrap-vue-next/components/BCollapse',
        'bootstrap-vue-next/components/BContainer',
        'bootstrap-vue-next/components/BDropdown',
        'bootstrap-vue-next/components/BFormInput',
        'bootstrap-vue-next/components/BListGroup',
        'bootstrap-vue-next/components/BModal',
        'bootstrap-vue-next/components/BNavbar',
        'bootstrap-vue-next/components/BPopover',
        'bootstrap-vue-next/components/BTabs',
        'bootstrap-vue-next/composables/useModal',
        'dayjs', // CJS
        'dayjs/plugin/relativeTime', // CJS
        'maplibre-gl', // CJS
        'papaparse', // CJS
        'v-viewer',
        'vue-qrcode',
        'vue3-toastify',
      ],
    },
  },
  eslint: {
    config: {
      stylistic: {
        semi: true,
        commaDangle: 'never',
      },
    },
  },
  googleFonts: {
    families: {
      'Open Sans': [300, 400, 500, 600, 700],
      'Montserrat': [300, 400, 500, 600, 700],
    },
    display: 'swap',
    download: true,
  },
  sentry: {
    org: 'taskar-center-at-uw',
    project: 'workspaces-frontend',
    authToken: process.env.VITE_SENTRY_AUTH_TOKEN,
    debug: (process.env.ENV === 'dev' || process.env.ENV === 'local'),
    // Don't phone home to Sentry's telemetry during CI builds/tests.
    telemetry: !process.env.CI,
  },
});
