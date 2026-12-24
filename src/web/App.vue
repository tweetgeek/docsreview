<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from './api.js';
import { t } from './strings.js';
import type { ProjectState } from './types.js';

const state = ref<ProjectState | null>(null);
const error = ref<string | null>(null);

const active = computed(() => state.value?.projects.find((project) => project.id === state.value?.lastOpenedId));

onMounted(async () => {
  try {
    state.value = await api.listProjects();
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : String(failure);
  }
});
</script>

<template>
  <div class="app">
    <header class="header">
      <strong class="app-name">{{ t.appName }}</strong>
      <span class="root" :title="active?.root">{{ active?.root }}</span>
    </header>
    <div v-if="state?.warning" class="banner warning" role="alert">{{ state.warning }}</div>
    <div v-if="error !== null" class="banner error" role="alert">{{ error }}</div>
    <div class="files-view">
      <aside class="sidebar">
        <nav :aria-label="t.projects">
          <ul>
            <li v-for="project in state?.projects" :key="project.id" :title="project.root">{{ project.name }}</li>
          </ul>
        </nav>
      </aside>
      <section class="main">
        <div v-if="state?.projects.length === 0" class="empty">{{ t.noProjects }}</div>
      </section>
    </div>
  </div>
</template>
