<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { syncScroll } from '../lib/scrollSync.js';
import { store } from '../state.js';
import { t } from '../strings.js';
import RawPane from './RawPane.vue';
import RenderPane from './RenderPane.vue';

const rawScroll = ref<HTMLElement | null>(null);
const renderScroll = ref<HTMLElement | null>(null);
let stopSync: (() => void) | null = null;

watch(
  [rawScroll, renderScroll],
  ([raw, render]) => {
    stopSync?.();
    stopSync = raw !== null && render !== null ? syncScroll(raw, render) : null;
  },
  { flush: 'post' },
);

onBeforeUnmount(() => stopSync?.());
</script>

<template>
  <!-- Nothing is said about the files before they are known. -->
  <template v-if="store.loading" />
  <!-- Before the empty list: the deleted file may have been the only one. -->
  <div v-else-if="store.fileError !== null" class="empty">{{ store.fileError }}</div>
  <div v-else-if="store.files.length === 0" class="empty">
    <p>{{ t.noFiles }}</p>
    <p class="hint">{{ t.noFilesHint }}</p>
  </div>
  <div v-else-if="store.fileView === null" class="empty">{{ t.selectFile }}</div>
  <template v-else>
    <div class="toolbar">
      <span class="file-path">{{ store.fileView.path }}</span>
    </div>
    <div v-if="store.fileView.tooLarge" class="banner warning">{{ t.tooLarge }}</div>
    <div class="panes">
      <div class="pane">
        <div class="pane-title">{{ t.raw }}</div>
        <div ref="rawScroll" class="pane-scroll" data-pane="raw">
          <RawPane :view="store.fileView" />
        </div>
      </div>
      <div v-if="!store.fileView.tooLarge" class="pane">
        <div class="pane-title">{{ t.render }}</div>
        <div ref="renderScroll" class="pane-scroll" data-pane="render">
          <RenderPane :view="store.fileView" />
        </div>
      </div>
    </div>
  </template>
</template>
