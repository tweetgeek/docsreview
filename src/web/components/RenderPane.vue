<script setup lang="ts">
import { computed } from 'vue';
import { resolveLink } from '../lib/links.js';
import { renderMarkdown } from '../lib/render.js';
import { openFile } from '../state.js';
import type { OpenFile } from '../types.js';

const props = defineProps<{ view: OpenFile }>();

// The renderer escapes HTML and drops images, so its output is safe to assign.
const html = computed(() => renderMarkdown(props.view.content));

function onClick(event: MouseEvent): void {
  const link = (event.target as HTMLElement).closest('a');
  if (link === null) return;
  const target = resolveLink(props.view.path, link.getAttribute('href') ?? '');
  if (target.kind === 'external') return;
  event.preventDefault();
  if (target.kind === 'file') void openFile(target.path);
}
</script>

<template>
  <div class="render">
    <div class="render-body" @click="onClick" v-html="html"></div>
  </div>
</template>
