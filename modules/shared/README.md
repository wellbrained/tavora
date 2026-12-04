# @tavora/official-ui

Tavora's UI kit: the theme, the Vue components and the helpers that Tavora and its own modules are built with. Use it
and your module looks and behaves like part of Tavora, in every theme and style the user picks.

It ships its sources (`.ts`, `.vue`, `.css`). Your module's Vite build compiles them and bundles what you use, so a
published module keeps the kit it was built with. The kit is `0.x` while it changes often: read the
[changelog](./CHANGELOG.md) before you raise it.

## Install

The quickest start is a new module: `npm create @tavora/module` and pick Vue. To add the kit to a Vue module you have:

```sh
npm install @tavora/official-ui tailwindcss
npm install -D @tailwindcss/vite @tavora/pack
```

It needs `vue` 3.5, `tailwindcss` 4 and `@tavora/sdk`.

`vite.config.ts`, with `moduleConfig` from `@tavora/pack/vite` (0.4.2 or newer, which credits the kit's fonts in your notices):

```ts
import { moduleConfig } from "@tavora/pack/vite";
import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig(moduleConfig({ plugins: [vue(), tailwindcss()] }));
```

Your stylesheet, imported in `main.ts`:

```css
@import "@tavora/official-ui/theme.css";
```

## Use

```vue
<script setup lang="ts">
import { onMounted, shallowRef } from "vue";
import { connectModule } from "@tavora/official-ui";
import { Button } from "@tavora/official-ui/components/ui/button";
import { de, en } from "./texts";

const kit = shallowRef<Awaited<ReturnType<typeof connectModule>> | null>(null);
onMounted(async () => (kit.value = await connectModule({ texts: { en, de } })));
</script>

<template>
  <Button :disabled="!kit?.sdk">{{ kit?.t.t("add") }}</Button>
</template>
```

- `connectModule` connects to Tavora, applies its theme and follows it, and gives you the translator for your texts.
- Controls are under `@tavora/official-ui/components/ui/<name>` (button, dialog, select, switch, list-row, and so on).
  The [module rules](https://github.com/wellbrained/tavora/blob/main/docs/module-rules.md) map what you want to show
  to the control to use, with the theme's colours, sizes and spacing.
- Helpers: `useDocument` and `useItemSession` (saving), `useTask` (`/use-task`), `usePaneKeys` (`/pane-keys`),
  `readEntries` and `withKept` (`/lib/utils`).

## Test and check

- `checkCatalogs(en, de)` from `@tavora/official-ui/testing` (needs `vitest`) checks that your English and German
  texts have the same keys and `{placeholders}`.
- `npx tavora-pack check` checks your module against the module rules and your texts, the same way Tavora's own
  modules are checked. Run it in CI.

Docs: [docs.mytavora.app](https://docs.mytavora.app/guide/ui-kit). MIT licence; the fonts are Inter and JetBrains Mono
(SIL Open Font License, through Fontsource), shipped in `src/fonts/` with their licences in `third-party/`.
