<script setup lang="ts">
import { computed } from 'vue';
import { splitLines } from '../../core/lines.js';
import { highlightMarkdown } from '../lib/highlight.js';
import type { OpenFile } from '../types.js';

const props = defineProps<{ view: OpenFile }>();

const lines = computed(() => splitLines(props.view.content));
const highlighted = computed(() => highlightMarkdown(lines.value));
const rows = computed(() => (lines.value.length === 0 ? [''] : lines.value));
</script>

<template>
  <div class="raw">
    <div v-for="(_text, index) in rows" :key="index" class="raw-line" :data-line-start="index + 1">
      <span class="raw-number">{{ index + 1 }}</span>
      <span class="raw-text">
        <span
          v-for="(segment, segmentIndex) in highlighted[index] ?? []"
          :key="segmentIndex"
          :class="segment.kind === null ? undefined : `md-${segment.kind}`"
          >{{ segment.text }}</span
        >
      </span>
    </div>
  </div>
</template>
