# The UI kit

Tavora and its own modules are built with one set of Vue components and one theme: `@tavora/official-ui`. Your module can use it too. Then it looks and behaves like part of Tavora in every theme and style the user picks, and you don't build buttons, menus, dialogs and lists yourself.

The kit is for Vue modules. It ships its sources and your module's build bundles what you use, so a published module keeps working whatever the kit changes later. It's `0.x` while it changes often: read its [changelog](https://github.com/wellbrained/tavora/blob/main/modules/shared/CHANGELOG.md) before you raise it.

## Start with it

`npm create @tavora/module` with the Vue template sets everything up. To add it to a Vue module you have:

```sh
npm install @tavora/official-ui tailwindcss
npm install -D @tailwindcss/vite
```

It needs `vue` 3.5, `tailwindcss` 4 and `@tavora/sdk`. Add the Tailwind plugin to the build. The kit brings its fonts (Inter and JetBrains Mono, SIL Open Font License) with it, and `moduleConfig` (`@tavora/pack` 0.4.2 or newer) credits them in your `THIRD_PARTY_NOTICES.txt`:

```ts
// vite.config.ts
import { moduleConfig } from "@tavora/pack/vite";
import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig(moduleConfig({ plugins: [vue(), tailwindcss()] }));
```

Import the theme in your stylesheet, and the stylesheet in `main.ts`:

```css
/* src/style.css */
@import "@tavora/official-ui/theme.css";
```

## Connect and show texts

`connectModule` connects to Tavora, applies its theme and follows it, and gives you a translator for your English and German texts (see [Look and languages](./look-and-languages.md)):

```vue
<script setup lang="ts">
import { onMounted, shallowRef } from "vue";
import { connectModule, type ModuleHandle } from "@tavora/official-ui";
import { Button } from "@tavora/official-ui/components/ui/button";
import { de, en } from "./texts";

const kit = shallowRef<ModuleHandle | null>(null);
onMounted(async () => (kit.value = await connectModule({ texts: { en, de } })));
</script>

<template>
  <Button :disabled="!kit?.sdk">{{ kit?.t.t("add") }}</Button>
</template>
```

## What's in it

- **Controls** under `@tavora/official-ui/components/ui/<name>`: button, dialog, select, switch, slider, tabs, list-row, empty-state, toast and many more. The [module rules](https://github.com/wellbrained/tavora/blob/main/docs/module-rules.md) map what you want to show to the control to use, with the theme's colours, sizes and spacing.
- **Theme classes** from `theme.css`: `bg-card`, `text-muted-foreground`, `border-border` and the type scale (`text-xs` to `text-xl`).
- **Saving**: `useDocument` and `useItemSession` (see [Saving data](./saving-data.md)), `readEntries` and `withKept` from `@tavora/official-ui/lib/utils`.
- **Behaviour**: `useTask` (`/use-task`) for work a view waits for, `usePaneKeys` (`/pane-keys`) for keys in a panel.
- **Settings pages**: the module settings dialog and `settingsDialogSize` (see [Settings for your module](./module-settings.md)).

## Test and check

- `checkCatalogs(en, de)` from `@tavora/official-ui/testing` (needs `vitest`) fails when your English and German texts differ in keys or `{placeholders}`.
- `npx tavora-pack check` checks your module against the module rules and checks your texts, the same way Tavora's own modules are checked. It fails on anything new, so it fits CI. Known breaks go in `module-rules-baseline.json` with `--update-baseline`; a real exception gets a `// rules-allow: <rule> <reason>` comment on its line.

## Something missing?

A control the kit doesn't have yet: ask on [GitHub](https://github.com/wellbrained/tavora/discussions) before you build your own, so it can go into the kit for everyone.
