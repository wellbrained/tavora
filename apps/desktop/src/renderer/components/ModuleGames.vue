<script setup lang="ts">
// The games a module is made for, a tag each with its icon and name, on the module's card, page and Settings row. The
// open workspace's game comes first; past two, a number says how many more, and the tooltip names them all. A game's
// picture is the one of the user's copy; one they don't have gets a gamepad, so nothing is asked for online. A module
// for any game shows nothing. The caller sets the padding around it: the lines beside it differ from place to place.
import { computed } from "vue";
import { Gamepad2 } from "@lucide/vue";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import type { ModuleGame } from "../../shared/host-api";
import { state } from "../host";
import { MAX_GAME_TAGS, openGameFirst, pictureOf } from "../lib/module-games";
import WorkspaceIcon from "./WorkspaceIcon.vue";

const props = defineProps<{ games: readonly ModuleGame[] | undefined }>();

const workspaces = computed(() => state.value?.library.workspaces ?? {});
const sorted = computed(() => openGameFirst(props.games ?? [], workspaces.value[state.value?.currentWorkspaceId ?? ""]));
const shown = computed(() => sorted.value.slice(0, MAX_GAME_TAGS).map((game) => ({ ...game, picture: pictureOf(game, workspaces.value) })));
const more = computed(() => sorted.value.slice(MAX_GAME_TAGS).map((game) => game.name));
</script>

<template>
  <div v-if="sorted.length" class="min-w-0" data-testid="module-games">
    <div class="flex w-fit max-w-full min-w-0 items-center gap-1.5" :title="sorted.map((game) => game.name).join(', ')">
      <Badge v-for="game in shown" :key="game.id" variant="secondary" class="min-w-0 shrink gap-1.5 [&>svg]:size-4">
        <WorkspaceIcon v-if="game.picture" :workspace="game.picture" :size="16" />
        <Gamepad2 v-else class="flex-none" aria-hidden="true" />
        <span class="truncate">{{ game.name }}</span>
      </Badge>
      <Badge v-if="more.length" variant="secondary" numeric class="flex-none">
        <span aria-hidden="true">+{{ more.length }}</span><span class="sr-only">{{ more.join(", ") }}</span>
      </Badge>
    </div>
  </div>
</template>
