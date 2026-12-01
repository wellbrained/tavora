<script setup lang="ts">
// The games a module is made for, a tag each with its icon and name, on the module's card, page and Settings row. The
// open workspace's game comes first; past two, a number says how many more, and the tooltip names them all (the `title`,
// which the app shows in the kit's tooltip below the tags). The number takes the focus, so it opens from the keyboard
// too; a Tab stop on every card would only be in the way. The number covers its HoverRow's fill, so only the focus ring
// shows. A game's picture is the one of the user's copy; one they don't have gets a gamepad, so nothing is asked for
// online. A module for any game shows nothing. The caller sets the padding around it: the lines beside it differ from
// place to place.
import { computed } from "vue";
import { Gamepad2 } from "@lucide/vue";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import { HoverRow } from "@tavora/official-ui/components/ui/hover-row";
import { cn } from "@tavora/official-ui/lib/utils";
import type { ModuleGame } from "../../shared/host-api";
import { state } from "../host";
import { MAX_GAME_TAGS, openGameFirst, pictureOf } from "../lib/module-games";
import WorkspaceIcon from "./WorkspaceIcon.vue";

/** `onTint`: the tags are on a tinted card (an open module's), which the usual fill would all but vanish on. */
const props = defineProps<{ games: readonly ModuleGame[] | undefined; onTint?: boolean }>();

/** The kit's hover fill over the tags' own. It has to be opaque, so the HoverRow's fill doesn't show through the number. */
const fill = computed(() => (props.onTint ? "bg-[color-mix(in_srgb,var(--foreground)_10%,var(--secondary))]" : ""));

const workspaces = computed(() => state.value?.library.workspaces ?? {});
const sorted = computed(() => openGameFirst(props.games ?? [], workspaces.value[state.value?.currentWorkspaceId ?? ""]));
const shown = computed(() => sorted.value.slice(0, MAX_GAME_TAGS).map((game) => ({ ...game, picture: pictureOf(game, workspaces.value) })));
const more = computed(() => sorted.value.slice(MAX_GAME_TAGS).map((game) => game.name));
</script>

<template>
  <div v-if="sorted.length" class="min-w-0" data-testid="module-games">
    <div class="flex w-fit max-w-full min-w-0 items-center gap-1.5" :title="sorted.map((game) => game.name).join(', ')">
      <Badge v-for="game in shown" :key="game.id" variant="secondary" :class="cn('min-w-0 shrink gap-1.5 [&>svg]:size-4', fill)">
        <WorkspaceIcon v-if="game.picture" :workspace="game.picture" :size="16" />
        <Gamepad2 v-else class="flex-none" aria-hidden="true" />
        <span class="truncate">{{ game.name }}</span>
      </Badge>
      <HoverRow v-if="more.length" as="span" inset="0" class="flex flex-none" role="group" :aria-label="more.join(', ')">
        <Badge variant="secondary" numeric :class="fill" aria-hidden="true">+{{ more.length }}</Badge>
      </HoverRow>
    </div>
  </div>
</template>
