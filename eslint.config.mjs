// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'

export default withNuxt(
  {
    ignores: ['.github/modernize/.runtime/**']
  },
  {
    rules: {
      'vue/singleline-html-element-content-newline': 'off',
      '@stylistic/semi': 'off',
      '@stylistic/brace-style': 'off',
      '@stylistic/comma-dangle': 'off',
      '@typescript-eslint/no-explicit-any': 'off'
    }
  },
  // The project's style is semicolons and no trailing commas (nuxt.config.ts
  // eslint.config.stylistic). It's enforced in the tests only: app source still
  // has about 1,000 older cases, so the two rules are off for it above.
  {
    files: ['test/**'],
    rules: {
      '@stylistic/semi': ['error', 'always'],
      '@stylistic/comma-dangle': ['error', 'never']
    }
  }
)
