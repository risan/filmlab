<!-- A film cartridge with the start of its film. public/icon.svg has the same shapes. -->
<template>
  <svg class="logo" viewBox="0 0 24 24" aria-hidden="true">
    <path
      class="body"
      d="M4.5 1h4a1 1 0 0 1 1 1v1.5h.5A2 2 0 0 1 12 5.5V7H1V5.5a2 2 0 0 1 2-2h.5V2a1 1 0 0 1 1-1ZM1 17.5h11V21a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2Z"
    />
    <path class="label" d="M1 8.5h11v7.5H1Z" />
    <path
      class="film"
      fill-rule="evenodd"
      d="M13.5 5.5H21.5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8ZM15.3 7.3v2.5h2.2V7.3ZM19.5 7.3v2.5h2.2V7.3ZM15.3 15.2v2.5h2.2v-2.5ZM19.5 15.2v2.5h2.2v-2.5Z"
    />
  </svg>
</template>

<style scoped>
.logo {
  display: block;
  flex: none;
  width: var(--space-6);
  height: var(--space-6);
}

.body {
  fill: currentColor;
}

.label {
  fill: var(--brand-light);
}

.film {
  fill: var(--brand);
}
</style>
