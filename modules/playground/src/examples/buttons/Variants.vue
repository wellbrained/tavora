<script setup lang="ts">
import { Trash2 } from "@lucide/vue";
import { Button } from "@tavora/official-ui/components/ui/button";
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <Button>Primary</Button>
    <Button variant="secondary">Secondary</Button>
    <Button variant="outline">Outline</Button>
    <Button variant="ghost">Ghost</Button>
    <Button variant="destructive">Delete for good</Button>
    <Button variant="danger">Remove</Button>
    <!-- A red tool without a fill: it stays red on hover. -->
    <Button variant="ghost-danger"><Trash2 /> Remove</Button>
    <Button variant="ghost-danger" size="icon" aria-label="Remove" title="Remove"><Trash2 /></Button>
    <Button variant="link">Link</Button>
  </div>
</template>
