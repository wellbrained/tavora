# Changelog

What changed in `@tavora/official-ui`, newest first.

## 0.1.1

- The kit ships its fonts (Inter and JetBrains Mono, latin and latin-extended) itself, next to its stylesheet, with their SIL Open Font License texts in `third-party/`. Any Vite build finds them now; before, only `moduleConfig` from `@tavora/pack` 0.4.0 or newer did, and other builds asked for the fonts at a path that wasn't there.
- No longer depends on `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono`.

## 0.1.0

- First version on npm: the theme, the Vue components and the helpers Tavora's own modules use. Setup is in the README.
