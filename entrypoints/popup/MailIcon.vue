<script lang="ts" setup>
// Small provider marks for the account list (simplified, single-colour — not the official logos).
withDefaults(defineProps<{ provider: 'gmail' | 'outlook'; size?: number }>(), { size: 18 });
</script>

<template>
  <svg v-if="provider === 'gmail'" class="mail-icon" viewBox="0 0 24 24" :width="size" :height="size" role="img" aria-label="Gmail">
    <title>Gmail</title>
    <path d="M2 6.2V18a1.5 1.5 0 0 0 1.5 1.5H6V10l6 4.6L18 10v9.5h2.5A1.5 1.5 0 0 0 22 18V6.2c0-1.6-1.8-2.5-3.1-1.6L12 9.8 5.1 4.6C3.8 3.7 2 4.6 2 6.2Z" fill="#EA4335" />
  </svg>
  <svg v-else class="mail-icon" viewBox="0 0 24 24" :width="size" :height="size" role="img" aria-label="Outlook">
    <title>Outlook</title>
    <rect x="2" y="3.5" width="20" height="17" rx="3" fill="#0F6CBD" />
    <ellipse cx="9" cy="12" rx="3.6" ry="4.2" fill="none" stroke="#fff" stroke-width="2.2" />
    <path d="M14.5 8.5H19v7h-4.5" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round" />
  </svg>
</template>

<style scoped>
.mail-icon { flex: none; display: block; }
</style>
