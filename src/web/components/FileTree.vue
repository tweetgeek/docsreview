<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { buildTree } from '../lib/tree.js';
import { activeProject, setShowIgnored, store } from '../state.js';
import { t } from '../strings.js';
import FileTreeNode from './FileTreeNode.vue';

const tree = computed(() => buildTree(store.files));
const toggled = ref(new Set<string>());
const collapseIgnored = computed(() => store.files.some((file) => !file.ignored));

function storageKey(): string {
  return `docsreview-toggled:${activeProject.value?.root ?? ''}`;
}

function load(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey()) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function toggle(path: string): void {
  const next = new Set(toggled.value);
  if (!next.delete(path)) next.add(path);
  toggled.value = next;
  try {
    localStorage.setItem(storageKey(), JSON.stringify([...next]));
  } catch {
    // collapsing still works for this page view without storage
  }
}

async function onShowIgnored(event: Event): Promise<void> {
  const box = event.target as HTMLInputElement;
  await setShowIgnored(box.checked);
  // After a failed save the bound value has not changed, so Vue leaves the box as clicked.
  box.checked = activeProject.value?.showIgnored ?? false;
}

watch(
  () => activeProject.value?.root,
  () => {
    toggled.value = load();
  },
  { immediate: true },
);
</script>

<template>
  <div class="tree">
    <label class="tree-toggle">
      <input type="checkbox" :checked="activeProject?.showIgnored ?? false" @change="onShowIgnored" />
      {{ t.showIgnored }}
    </label>
    <ul class="tree-list tree-root">
      <FileTreeNode
        v-for="node in tree"
        :key="node.path"
        :node="node"
        :toggled="toggled"
        :collapse-ignored="collapseIgnored"
        @toggle="toggle"
      />
    </ul>
  </div>
</template>
