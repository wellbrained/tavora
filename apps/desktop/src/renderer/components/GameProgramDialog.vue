<script setup lang="ts">
// Game on this PC (rail menu of a game workspace): where Tavora thinks the game is, and, for a game no launcher knows
// (itch, portable ones), a way to show it the game's program, so it sees when you play. Main looks at the launchers and
// opens the system's file dialog (main/host.ts); nothing here reads a file.
import { AppWindow, FolderOpen } from "@lucide/vue";
import { computed, shallowRef } from "vue";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { useTask } from "@tavora/official-ui/use-task";
import type { GameProgramView } from "../../shared/host-api";
import { act, api, dialog, state, type GameProgramRequest } from "../host";
import { t } from "../i18n";
import ModalDialog from "./ModalDialog.vue";

const props = defineProps<{ request: GameProgramRequest }>();

/** Looking for the game, then what main found and what the user picked. */
type Look = { status: "looking" } | { status: "ready"; view: GameProgramView };
const look = shallowRef<Look>({ status: "looking" });
/** Looking again after a pick or a removal: the newest look wins. */
const looker = useTask({ mode: "latest", describe: () => t("error.generic") });
/** The pick or removal being made; its error shows as the action's toast. */
const changer = useTask({ describe: () => t("error.generic") });

const name = computed(() => state.value!.library.workspaces[props.request.workspaceId]?.name ?? "");
const status = computed(() => (look.value.status === "looking" ? "looking" : changer.state.value.status));
const view = computed(() => (look.value.status === "ready" ? look.value.view : null));

/** The program shown: the one picked, else the one a launcher found; null when neither. */
const shown = computed(() => {
  const current = view.value;
  if (!current) return null;
  if (current.picked) return { file: current.picked, folder: current.picked.replace(/[\\/][^\\/]*$/, ""), label: t("gameProgram.source.picked") };
  return current.found ? { file: current.found.file, folder: current.found.folder, label: t(`gameProgram.source.${current.found.source}`) } : null;
});
const fileName = computed(() => shown.value?.file.split(/[\\/]/).at(-1) ?? "");
const description = computed(() => (view.value ? t(shown.value ? "gameProgram.text.known" : "gameProgram.text.missing") : undefined));

async function find() {
  const found = await looker.run(() => api.gameProgram(props.request.workspaceId));
  if (found) look.value = { status: "ready", view: found };
}
void find();

async function change(type: "pick-game-program" | "clear-game-program") {
  await changer.run(async () => {
    const result = await act({ type, workspaceId: props.request.workspaceId });
    // Closing the file dialog is no failure and changes nothing; the look is the same then.
    if (result.ok) await find();
  });
}
</script>

<template>
  <ModalDialog
    :title="t('gameProgram.title', { game: name })"
    :description="description"
    :icon="AppWindow"
    testid="game-program-dialog"
    :status="status"
    :busy="changer.busy.value"
    size="md"
    @close="dialog = null"
  >
    <div class="min-h-[4.5rem]">
      <div v-if="shown" class="flex items-center gap-3 rounded-lg border p-3" data-testid="game-program-row">
        <div class="bg-secondary flex size-10 flex-none items-center justify-center rounded-lg"><AppWindow class="size-5" aria-hidden="true" /></div>
        <div class="min-w-0 flex-1">
          <p class="truncate font-medium" data-testid="game-program-file">{{ fileName }}</p>
          <p class="text-muted-foreground truncate text-xs" :title="shown.folder" data-testid="game-program-folder">{{ shown.folder }}</p>
        </div>
        <span class="text-muted-foreground flex-none text-xs" data-testid="game-program-source">{{ shown.label }}</span>
      </div>
      <div v-else-if="view" class="flex items-center gap-3 rounded-lg border border-dashed p-3" data-testid="game-program-missing">
        <div class="bg-secondary text-muted-foreground flex size-10 flex-none items-center justify-center rounded-lg"><AppWindow class="size-5" aria-hidden="true" /></div>
        <p class="text-muted-foreground">{{ t("gameProgram.missing") }}</p>
      </div>
    </div>
    <DialogFooter>
      <div class="mr-auto flex flex-wrap gap-2">
        <DialogButton type="button" variant="secondary" :icon="FolderOpen" :busy="changer.busy.value" :disabled="!view || changer.busy.value" data-testid="game-program-pick" @click="change('pick-game-program')">
          {{ shown ? t("gameProgram.pickOther") : t("gameProgram.pick") }}
        </DialogButton>
        <DialogButton v-if="view?.picked" type="button" variant="ghost-danger" :disabled="changer.busy.value" data-testid="game-program-remove" @click="change('clear-game-program')">
          {{ t("gameProgram.remove") }}
        </DialogButton>
      </div>
      <DialogButton type="button" close variant="default" data-testid="game-program-done" @click="dialog = null">{{ t("gameProgram.done") }}</DialogButton>
    </DialogFooter>
  </ModalDialog>
</template>
