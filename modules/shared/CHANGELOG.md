# Changelog

What changed in `@tavora/official-ui`, newest first.

## 0.1.2

- The package no longer ships a file that only the kit's tests use.
- Its sources use the ES2023 library; `tsconfig.module.json` of `@tavora/pack` 0.4.2 includes it.

## 0.1.1

- The kit ships its fonts (Inter and JetBrains Mono, latin and latin-extended) itself, next to its stylesheet, with their SIL Open Font License texts in `third-party/`. Any Vite build finds them now; before, only `moduleConfig` from `@tavora/pack` 0.4.0 or newer did, and other builds asked for the fonts at a path that wasn't there.
- No longer depends on `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono`.
- Build with `moduleConfig` from `@tavora/pack` 0.4.2 or newer: it credits the fonts in your module's `THIRD_PARTY_NOTICES.txt` with their licence, which the OFL asks for wherever the fonts go. Older versions build fine but leave that credit out.

## 0.1.0

- First version on npm: the theme, the Vue components and the helpers Tavora's own modules use. Setup is in the README.
