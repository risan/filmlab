<!-- The letter F, made of a strip of film with two exposed frames. public/icon.svg has the same shapes. -->
<template>
  <svg class="logo" viewBox="0 0 24 24" aria-hidden="true">
    <path
      class="strip"
      fill-rule="evenodd"
      d="M4.5 1h5A1.5 1.5 0 0 1 11 2.5v19A1.5 1.5 0 0 1 9.5 23h-5A1.5 1.5 0 0 1 3 21.5v-19A1.5 1.5 0 0 1 4.5 1ZM5.5 4v3h3V4ZM5.5 10.5v3h3v-3ZM5.5 17v3h3v-3Z"
    />
    <path class="first" d="M12.5 1h7A1.5 1.5 0 0 1 21 2.5v5A1.5 1.5 0 0 1 19.5 9h-7Z" />
    <path class="second" d="M12.5 10.5h3.5a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-3.5Z" />
  </svg>
</template>

<style scoped>
.logo {
  display: block;
  flex: none;
  width: var(--space-6);
  height: var(--space-6);
}

.strip {
  fill: currentColor;
}

.first {
  fill: var(--brand);
}

.second {
  fill: var(--brand-light);
}
</style>
