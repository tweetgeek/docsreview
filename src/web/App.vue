<script setup lang="ts">
import { onMounted } from 'vue';
import FilesView from './components/FilesView.vue';
import FileTree from './components/FileTree.vue';
import { DEFAULT_FONT_SCALE, FONT_SCALES, formatFontScale, largerFontScale, smallerFontScale } from './lib/fontScale.js';
import { activeProject, addProject, dismissWarning, init, openProject, setFontScale, store } from './state.js';
import { t } from './strings.js';

onMounted(init);
</script>

<template>
  <div class="app">
    <header class="header">
      <strong class="app-name">{{ t.appName }}</strong>
      <span class="root" :title="activeProject?.root">{{ activeProject?.root }}</span>
      <div class="font-scale" role="group" :aria-label="t.fontSize">
        <button
          type="button"
          :title="t.fontSmaller"
          :aria-label="t.fontSmaller"
          :disabled="store.fontScale <= FONT_SCALES[0]!"
          @click="setFontScale(smallerFontScale(store.fontScale))"
        >
          A−
        </button>
        <button
          type="button"
          class="font-scale-value"
          :title="t.fontReset"
          :aria-label="`${t.fontReset} (${formatFontScale(store.fontScale)})`"
          @click="setFontScale(DEFAULT_FONT_SCALE)"
        >
          {{ formatFontScale(store.fontScale) }}
        </button>
        <button
          type="button"
          :title="t.fontLarger"
          :aria-label="t.fontLarger"
          :disabled="store.fontScale >= FONT_SCALES.at(-1)!"
          @click="setFontScale(largerFontScale(store.fontScale))"
        >
          A+
        </button>
      </div>
    </header>
    <div v-if="store.warning !== null" class="banner warning" role="alert">
      {{ store.warning }}
      <button type="button" @click="dismissWarning">{{ t.dismiss }}</button>
    </div>
    <div v-if="store.error !== null" class="banner error" role="alert">
      {{ store.error }}
      <button type="button" @click="store.error = null">{{ t.dismiss }}</button>
    </div>
    <div class="files-view">
      <aside class="sidebar">
        <nav class="projects" :aria-label="t.projects">
          <ul>
            <li v-for="project in store.projects" :key="project.id">
              <button
                type="button"
                :title="project.root"
                :aria-current="project.id === store.activeId ? 'true' : undefined"
                @click="openProject(project.id)"
              >
                {{ project.name }}
              </button>
            </li>
          </ul>
        </nav>
        <button v-if="store.projects.length > 0" type="button" class="add-project" @click="addProject">
          {{ t.addProject }}
        </button>
        <div v-if="store.treeError !== null" class="banner error" role="alert">{{ store.treeError }}</div>
        <FileTree v-else-if="activeProject !== undefined" />
      </aside>
      <section class="main">
        <div v-if="store.projects.length === 0" class="empty">
          <p>{{ t.noProjects }}</p>
          <p class="hint">{{ t.addFirstProject }}</p>
          <button type="button" class="primary" @click="addProject">{{ t.addProject }}</button>
        </div>
        <FilesView v-else-if="activeProject !== undefined && store.treeError === null" />
      </section>
    </div>
  </div>
</template>
