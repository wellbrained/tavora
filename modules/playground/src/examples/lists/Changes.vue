<script setup lang="ts">
// A settings file before it is saved: the changed lines with two around them, the unchanged ones in between folded into
// one row, a password hidden until Show, a long line that wraps, and a note for the changed lines left out.
import { DiffView, type DiffRow } from "@tavora/official-ui/components/ui/diff-view";

const ROWS: DiffRow[] = [
  { gap: 2 },
  { kind: " ", old: 3, new: 3, text: 'ServerName="Weekend crew"' },
  { kind: "-", old: 4, new: null, text: "ExpRate=1.000000" },
  { kind: "+", old: null, new: 4, text: "ExpRate=2.000000" },
  { kind: "-", old: 5, new: null, text: "ServerPassword=hunter2", secrets: [[15, 22]] },
  { kind: "+", old: null, new: 5, text: "ServerPassword=correct-horse", secrets: [[15, 28]] },
  { kind: " ", old: 6, new: 6, text: "MaxPlayers=8" },
  { gap: 14 },
  { kind: " ", old: 21, new: 21, text: "DeathPenalty=Item" },
  { kind: "+", old: null, new: 22, text: 'Message="Welcome back! Night falls fast here, so build a bed and a fire before you head out, and stay close to the others on the first day."' },
];
</script>

<template>
  <div class="bg-muted/60 max-w-lg overflow-hidden rounded-md border">
    <DiffView :rows="ROWS" :more="3" label="PalWorldSettings.ini" class="max-h-80" />
  </div>
</template>
