<script setup lang="ts">
import { ChevronDown, FolderInput } from "@lucide/vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@tavora/official-ui/components/ui/dropdown-menu";

const folders = Array.from({ length: 40 }, (_, index) => `Folder ${index + 1}`);
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="secondary">File <ChevronDown /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="w-48">
      <DropdownMenuSub>
        <DropdownMenuSubTrigger><FolderInput /> Move to folder</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuItem v-for="folder in folders" :key="folder">{{ folder }}</DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
