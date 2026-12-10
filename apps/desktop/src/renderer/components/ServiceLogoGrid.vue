<script setup lang="ts">
// The service logos to pick from, with a search and the look they are drawn in (plain, brand colours or the theme
// colour). The look is one setting for every logo, so changing it here changes the rail at once. The caller keeps the pick.
// The logos come in groups, each under its small label; a search shows only the groups with a match. A name that is cut
// short ends in "…" and says itself whole in the tile's tooltip. With `scrolls`, only the list scrolls, between two lines,
// and the search and the look stay on top: for a dialog with 24 px padding that lets its content shrink (ModalDialog's
// `contentScrolls`), so its buttons stay in view. Without it the grid is as tall as its logos (Add game > Change logo).
import { computed, ref } from "vue";
import { isTruncated, Tooltip, useTooltip } from "@tavora/official-ui/components/tooltip";
import { Button } from "@tavora/official-ui/components/ui/button";
import { SearchInput } from "@tavora/official-ui/components/ui/search-input";
import { SegmentedControl } from "@tavora/official-ui/components/ui/segmented-control";
import { LOGO_GROUPS, LOGO_LOOKS, SERVICE_LOGOS, type LogoLook } from "../../shared/service-logos";
import { act, state } from "../host";
import { t } from "../i18n";
import ServiceLogoTile from "./ServiceLogoTile.vue";

defineProps<{ scrolls?: boolean }>();
const selected = defineModel<string | null>({ default: null });
const query = ref("");
/** As many tiles per row as fit, each wide enough for the longest name (DuckDuckGo). */
const TILE_MIN = "88px";

const normal = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const shown = computed(() => {
  const key = normal(query.value);
  return key ? SERVICE_LOGOS.filter((logo) => normal(logo.name).includes(key) || logo.aliases.some((alias) => alias.includes(key))) : SERVICE_LOGOS;
});
const sections = computed(() =>
  LOGO_GROUPS.map((group) => ({ group, logos: shown.value.filter((logo) => logo.group === group) })).filter((section) => section.logos.length),
);

// The whole name, in a tooltip only while it is cut short. Measured to the fraction of a pixel: "WhatsApp" can be 0.3 px
// too wide, already ends in "…", and still passes the kit's whole-pixel `isTruncated`.
const tip = useTooltip<string>();
function nameCut(tile: Element): boolean {
  const name = tile.querySelector("[data-logo-name]");
  if (!name) return false;
  const text = document.createRange();
  text.selectNodeContents(name);
  return isTruncated(name) || text.getBoundingClientRect().width > name.getBoundingClientRect().width + 0.01;
}

const look = computed({
  get: () => state.value!.library.logoLook,
  set: (value: LogoLook) => void act({ type: "set-logo-look", look: value }),
});
const looks = computed(() => LOGO_LOOKS.map((value) => ({ value, label: t(`serviceLogo.look.${value}`), testid: `logo-look-${value}` })));
</script>

<template>
  <div class="flex min-h-0 flex-col gap-3" data-testid="service-logo-grid">
    <SearchInput v-model="query" :placeholder="t('serviceLogo.search')" :aria-label="t('serviceLogo.search')" data-testid="service-logo-search" />
    <div class="flex flex-wrap items-center justify-between gap-2">
      <!-- rules-allow: all-caps a small label naming the logo groups, as in the approved preview -->
      <p class="text-muted-foreground text-xs font-medium tracking-wider uppercase">{{ t("serviceLogo.group") }}</p>
      <SegmentedControl v-model="look" :label="t('serviceLogo.look')" :options="looks" size="sm" data-testid="service-logo-look" />
    </div>
    <p v-if="look !== 'plain'" class="text-muted-foreground -mt-1 text-xs" data-testid="service-logo-note">{{ t("serviceLogo.look.note") }}</p>
    <div :class="scrolls ? 'thin-scroll -mx-6 min-h-0 overflow-y-auto border-y px-6 py-3 [scrollbar-gutter:stable]' : 'contents'" data-testid="service-logo-list">
      <div v-if="sections.length" class="flex flex-col gap-3" role="radiogroup" :aria-label="t('serviceLogo.group')">
        <section v-for="section in sections" :key="section.group" class="flex flex-col gap-1.5" :aria-labelledby="`service-logo-group-${section.group}`" :data-testid="`service-logo-group-${section.group}`">
          <!-- rules-allow: all-caps a small label naming a group of logos, as in the approved preview -->
          <h3 :id="`service-logo-group-${section.group}`" class="text-muted-foreground text-xs font-medium tracking-wider uppercase">{{ t(`serviceLogo.group.${section.group}`) }}</h3>
          <div class="grid gap-2" :style="{ gridTemplateColumns: `repeat(auto-fill, minmax(${TILE_MIN}, 1fr))` }">
            <Button
              v-for="logo in section.logos"
              :key="logo.id"
              variant="bare"
              role="radio"
              :aria-checked="selected === logo.id"
              v-bind="tip.on(logo.name, { when: nameCut })"
              :class="['flex min-w-0 flex-col items-center gap-1.5 rounded-lg px-1 py-2.5 text-xs font-medium', selected === logo.id ? 'bg-primary/15 ring-primary ring-2 ring-inset' : 'hover:bg-secondary']"
              :data-testid="`service-logo-${logo.id}`"
              @click="selected = logo.id"
            >
              <span class="flex size-12 shrink-0 overflow-hidden rounded-lg"><ServiceLogoTile :logo="logo" /></span>
              <span class="max-w-full truncate" data-logo-name>{{ logo.name }}</span>
            </Button>
          </div>
        </section>
      </div>
      <p v-else class="text-muted-foreground py-6 text-center text-sm" data-testid="service-logo-empty">{{ t("serviceLogo.empty") }}</p>
    </div>
    <Tooltip v-bind="tip.props" compact :description="tip.content ?? undefined" />
  </div>
</template>
