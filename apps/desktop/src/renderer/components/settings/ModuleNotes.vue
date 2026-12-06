<script setup lang="ts">
// A module's patch notes (ModuleNotesDialog.vue), newest first, as plain text from its changelog file.
// Opening them tells the host they were seen, so the New mark goes away. Given `entries` (the notes
// of a catalog update that waits for the user), it shows those instead and marks nothing seen.
// Notes that can't be read say so, and stay unseen. A run of versions that say only Small changes behind the scenes
// shows as one line.
import { computed, onMounted, ref } from "vue";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import type { ModuleNote } from "../../../shared/host-api";
import { foldNotes } from "../../../shared/module-notes-fold";
import { act, api } from "../../host";
import { formatDate, t } from "../../i18n";

const props = defineProps<{ moduleId: string; version: string; unseen: boolean; entries?: ModuleNote[] }>();
const entries = ref<ModuleNote[] | null>(props.entries ?? null);
const failed = ref(false);
const lines = computed(() => foldNotes(entries.value ?? []));

onMounted(async () => {
  if (props.entries) return;
  try {
    entries.value = await api.moduleNotes(props.moduleId);
  } catch {
    failed.value = true;
    return;
  }
  if (props.unseen) await act({ type: "seen-module-notes", moduleId: props.moduleId }, { quiet: true });
});
</script>

<template>
  <div class="bg-muted/40 flex flex-col gap-4 rounded-md px-4 py-3" :data-testid="`module-notes-${moduleId}`">
    <p v-if="failed" class="text-muted-foreground text-sm" role="alert" data-testid="module-notes-failed">{{ t("settings.modules.notesFailed") }}</p>
    <p v-else-if="!entries" class="text-muted-foreground text-sm" role="status">{{ t("settings.modules.notesLoading") }}</p>
    <p v-else-if="!entries.length" class="text-muted-foreground text-sm">{{ t("settings.modules.notesNone") }}</p>
    <template v-for="line in lines" :key="line.kind === 'entry' ? line.entry.version : line.newest">
      <article v-if="line.kind === 'entry'" :data-testid="`module-notes-${moduleId}-${line.entry.version}`">
        <header class="mb-1 flex flex-wrap items-baseline gap-x-3">
          <h4 class="font-semibold tabular-nums">{{ line.entry.version }}</h4>
          <Badge v-if="line.entry.version === version" variant="secondary" class="font-normal">{{ t("settings.patchNotes.installed") }}</Badge>
          <span v-if="line.entry.date" class="text-muted-foreground text-sm">{{ formatDate(line.entry.date) }}</span>
        </header>
        <ul class="text-muted-foreground flex list-disc flex-col gap-1 pl-5 text-sm">
          <li v-for="(note, index) in line.entry.notes" :key="index">{{ note }}</li>
        </ul>
      </article>
      <article v-else class="flex flex-wrap items-baseline gap-x-3" :data-testid="`module-notes-${moduleId}-${line.newest}`" data-kind="behind-the-scenes">
        <h4 class="font-semibold tabular-nums">{{ line.newest === line.oldest ? line.newest : `${line.oldest}–${line.newest}` }}</h4>
        <Badge v-if="line.versions.includes(version)" variant="secondary" class="font-normal">{{ t("settings.patchNotes.installed") }}</Badge>
        <span class="text-muted-foreground text-sm">{{ t("settings.modules.notesBehindTheScenes") }}</span>
      </article>
    </template>
  </div>
</template>
