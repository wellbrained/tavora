<script setup lang="ts">
// The app's standard dialog: an optional icon, a title, one short line, then what goes in the slot: the content (one
// element, so the gap to the header and to the footer stays the same) and a DialogFooter last, with DialogButton
// buttons (an action may have an icon, a Cancel/Close/Done button never does). In a form, make the form `contents`
// so the footer's Save button still submits it. `contentScrolls`: the content scrolls by itself (a long list), so the
// dialog stops at its height cap with the header and the footer in view; the content takes `min-h-0` on its scroller.
import type { Component } from "vue";
import { Dialog, DialogContent, DialogHeader, type DialogSize, type DismissAttempt } from "@tavora/official-ui/components/ui/dialog";

// `status`: what the dialog waits for, when it does (a task's `state.status`), as `data-status` for tests and tools.
// `busy` and `dismissible` go to the kit's DialogContent (dismissal.ts): while busy nothing the user does closes it;
// not dismissible, each try comes as `dismiss-attempt` instead of `close`.
withDefaults(defineProps<{ title: string; description?: string; icon?: Component; testid?: string; size?: DialogSize; class?: string; status?: string; busy?: boolean; dismissible?: boolean; contentScrolls?: boolean }>(), { dismissible: true });
const emit = defineEmits<{ close: []; "dismiss-attempt": [attempt: DismissAttempt] }>();
</script>

<template>
  <Dialog :open="true" @update:open="(open: boolean) => !open && emit('close')">
    <DialogContent anchor="top" :size="size" :class="[contentScrolls && 'flex flex-col', $props.class]" :data-testid="testid" :data-status="status" :busy="busy" :dismissible="dismissible" @dismiss-attempt="(attempt: DismissAttempt) => emit('dismiss-attempt', attempt)">
      <DialogHeader :icon="icon" :title="title" :description="description" />
      <div :class="['flex flex-col gap-4 [&_[data-slot=dialog-footer]]:mt-2', contentScrolls && 'min-h-0']"><slot /></div>
    </DialogContent>
  </Dialog>
</template>
