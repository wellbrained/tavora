<script setup lang="ts">
// The service logos to pick from, with a search and the look they are drawn in (plain, brand colours or the theme
// colour). The look is one setting for every logo, so changing it here changes the rail at once. The caller keeps the pick.
import { computed, ref } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { SearchInput } from "@tavora/official-ui/components/ui/search-input";
import { SegmentedControl } from "@tavora/official-ui/components/ui/segmented-control";
import { LOGO_LOOKS, SERVICE_LOGOS, type LogoLook } from "../../shared/service-logos";
import { act, state } from "../host";
import { t } from "../i18n";
import ServiceLogoTile from "./ServiceLogoTile.vue";

const selected = defineModel<string | null>({ default: null });
const query = ref("");

const normal = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const shown = computed(() => {
  const key = normal(query.value);
  return key ? SERVICE_LOGOS.filter((logo) => normal(logo.name).includes(key) || logo.aliases.some((alias) => alias.includes(key))) : SERVICE_LOGOS;
});

const look = computed({
  get: () => state.value!.library.logoLook,
  set: (value: LogoLook) => void act({ type: "set-logo-look", look: value }),
});
const looks = computed(() => LOGO_LOOKS.map((value) => ({ value, label: t(`serviceLogo.look.${value}`), testid: `logo-look-${value}` })));
</script>

<template>
  <div class="flex flex-col gap-3" data-testid="service-logo-grid">
    <SearchInput v-model="query" :placeholder="t('serviceLogo.search')" :aria-label="t('serviceLogo.search')" data-testid="service-logo-search" />
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-muted-foreground text-xs font-medium">{{ t("serviceLogo.group") }}</p>
      <SegmentedControl v-model="look" :label="t('serviceLogo.look')" :options="looks" size="sm" data-testid="service-logo-look" />
    </div>
    <p v-if="look !== 'plain'" class="text-muted-foreground -mt-1 text-xs" data-testid="service-logo-note">{{ t("serviceLogo.look.note") }}</p>
    <div v-if="shown.length" class="grid grid-cols-5 gap-2" role="radiogroup" :aria-label="t('serviceLogo.group')">
      <Button
        v-for="logo in shown"
        :key="logo.id"
        variant="bare"
        role="radio"
        :aria-checked="selected === logo.id"
        :class="['flex flex-col items-center gap-1.5 rounded-lg px-1 py-2.5 text-xs font-medium', selected === logo.id ? 'bg-primary/15 ring-primary ring-2 ring-inset' : 'hover:bg-secondary']"
        :data-testid="`service-logo-${logo.id}`"
        @click="selected = logo.id"
      >
        <span class="flex size-12 overflow-hidden rounded-lg"><ServiceLogoTile :logo="logo" /></span>
        <span class="max-w-full truncate">{{ logo.name }}</span>
      </Button>
    </div>
    <p v-else class="text-muted-foreground py-6 text-center text-sm" data-testid="service-logo-empty">{{ t("serviceLogo.empty") }}</p>
  </div>
</template>
