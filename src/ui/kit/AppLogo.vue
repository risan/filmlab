<!--
  The letter F, made of a strip of film with two exposed frames. public/icon.svg has the same shapes. When the page
  opens, the film moves on by one frame and the letter is exposed. Under the pointer, it moves on once more.
-->
<template>
  <svg class="logo" viewBox="0 0 24 24" aria-hidden="true">
    <mask id="logo-holes" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
      <rect width="24" height="24" fill="white" />
      <g class="holes">
        <!-- Three can be seen. The ones above and below come into sight when the film moves. -->
        <rect v-for="y in [-2.5, 4, 10.5, 17, 23.5]" :key="y" x="5.5" :y width="3" height="3" />
      </g>
    </mask>
    <rect class="strip" x="3" y="1" width="8" height="22" rx="1.5" mask="url(#logo-holes)" />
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

@media (prefers-reduced-motion: no-preference) {
  .holes {
    animation: advance 0.7s ease-in-out;
    transition: transform 0.4s ease-in-out;
  }

  .first,
  .second {
    animation: expose 0.4s 0.35s ease-out backwards;
    transform-origin: 12.5px 0;
    transition: fill 0.4s;
  }

  .second {
    animation-delay: 0.5s;
  }

  @media (hover: hover) {
    h1:hover .holes {
      /* The distance between two holes. */
      transform: translateY(-6.5px);
    }

    h1:hover .first {
      fill: var(--brand-light);
    }

    h1:hover .second {
      fill: var(--brand);
    }
  }
}

@keyframes advance {
  from {
    transform: translateY(6.5px);
  }
}

@keyframes expose {
  from {
    transform: scaleX(0);
  }
}
</style>
