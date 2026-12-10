<script setup lang="ts">
// The service logos to pick from, with a search and the look they are drawn in (plain, brand colours or the theme
// colour). The look is one setting for every logo, so changing it here changes the rail at once. The caller keeps the pick.
// The logos come in groups, each under its small label; a search shows only the groups with a match. A name that is cut
// short ends in "…" and says itself whole in the tile's tooltip.
import { useResizeObserver } from "@vueuse/core";
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { SearchInput } from "@tavora/official-ui/components/ui/search-input";
import { SegmentedControl } from "@tavora/official-ui/components/ui/segmented-control";
import { LOGO_GROUPS, LOGO_LOOKS, SERVICE_LOGOS, type LogoLook } from "../../shared/service-logos";
import { act, state } from "../host";
import { t } from "../i18n";
import ServiceLogoTile from "./ServiceLogoTile.vue";

const selected = defineModel<string | null>({ default: null });
const query = ref("");
/** Tiles per row. For 6, give the dialog (ServiceLogoDialog) the next size up too, so the names keep their room. */
const COLUMNS = 5;

const normal = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const shown = computed(() => {
  const key = normal(query.value);
  return key ? SERVICE_LOGOS.filter((logo) => normal(logo.name).includes(key) || logo.aliases.some((alias) => alias.includes(key))) : SERVICE_LOGOS;
});
const sections = computed(() =>
  LOGO_GROUPS.map((group) => ({ group, logos: shown.value.filter((logo) => logo.group === group) })).filter((section) => section.logos.length),
);

// Which names don't fit their tile, measured again when the grid changes size, the fonts arrive or the search changes.
const root = useTemplateRef<HTMLElement>("root");
const cut = ref<ReadonlySet<string>>(new Set());
function measure() {
  const names = root.value?.querySelectorAll<HTMLElement>("[data-logo-name]") ?? [];
  cut.value = new Set([...names].filter((name) => name.scrollWidth > name.clientWidth).map((name) => name.dataset.logoName!));
}
useResizeObserver(root, measure);
watch(shown, () => void nextTick(measure));
onMounted(() => void document.fonts?.ready.then(measure));

const look = computed({
  get: () => state.value!.library.logoLook,
  set: (value: LogoLook) => void act({ type: "set-logo-look", look: value }),
});
const looks = computed(() => LOGO_LOOKS.map((value) => ({ value, label: t(`serviceLogo.look.${value}`), testid: `logo-look-${value}` })));
</script>

<template>
  <div ref="root" class="flex flex-col gap-3" data-testid="service-logo-grid">
    <SearchInput v-model="query" :placeholder="t('serviceLogo.search')" :aria-label="t('serviceLogo.search')" data-testid="service-logo-search" />
    <div class="flex flex-wrap items-center justify-between gap-2">
      <!-- rules-allow: all-caps a small label naming the logo groups, as in the approved preview -->
      <p class="text-muted-foreground text-xs font-medium tracking-wider uppercase">{{ t("serviceLogo.group") }}</p>
      <SegmentedControl v-model="look" :label="t('serviceLogo.look')" :options="looks" size="sm" data-testid="service-logo-look" />
    </div>
    <p v-if="look !== 'plain'" class="text-muted-foreground -mt-1 text-xs" data-testid="service-logo-note">{{ t("serviceLogo.look.note") }}</p>
    <div v-if="sections.length" class="flex flex-col gap-3" role="radiogroup" :aria-label="t('serviceLogo.group')">
      <section v-for="section in sections" :key="section.group" class="flex flex-col gap-1.5" :aria-labelledby="`service-logo-group-${section.group}`" :data-testid="`service-logo-group-${section.group}`">
        <!-- rules-allow: all-caps a small label naming a group of logos, as in the approved preview -->
        <h3 :id="`service-logo-group-${section.group}`" class="text-muted-foreground text-xs font-medium tracking-wider uppercase">{{ t(`serviceLogo.group.${section.group}`) }}</h3>
        <div class="grid gap-2" :style="{ gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))` }">
          <Button
            v-for="logo in section.logos"
            :key="logo.id"
            variant="bare"
            role="radio"
            :aria-checked="selected === logo.id"
            :title="cut.has(logo.id) ? logo.name : undefined"
            :class="['flex min-w-0 flex-col items-center gap-1.5 rounded-lg px-1 py-2.5 text-xs font-medium', selected === logo.id ? 'bg-primary/15 ring-primary ring-2 ring-inset' : 'hover:bg-secondary']"
            :data-testid="`service-logo-${logo.id}`"
            @click="selected = logo.id"
          >
            <span class="flex size-12 shrink-0 overflow-hidden rounded-lg"><ServiceLogoTile :logo="logo" /></span>
            <span class="max-w-full truncate" :data-logo-name="logo.id">{{ logo.name }}</span>
          </Button>
        </div>
      </section>
    </div>
    <p v-else class="text-muted-foreground py-6 text-center text-sm" data-testid="service-logo-empty">{{ t("serviceLogo.empty") }}</p>
  </div>
</template>
