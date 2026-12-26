<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useTemplateRef } from "vue";

/** What a field opens. It stays next to its button. */
const { trigger } = defineProps<{ trigger: HTMLElement | null }>();

const GAP = 4;
const box = useTemplateRef<HTMLDivElement>("box");
const place = ref<Record<string, string>>({});
/** Where the button was when this got its place. */
let buttonTop = 0;

/** Below the button, or above it when there is more room. The keyboard of a phone can cover a part of the page. */
function findPlace(): void {
  const { left, top, bottom, width } = trigger!.getBoundingClientRect();
  const { offsetTop, height } = window.visualViewport!;
  const [first, last] = [offsetTop + GAP, offsetTop + height - GAP];
  const [end, start] = [Math.min(top - GAP, last), Math.max(bottom + GAP, first)];
  buttonTop = top;
  const isBelow = last - start >= Math.min(end - first, 320);

  place.value = {
    left: `${left}px`,
    minWidth: `${width}px`,
    maxHeight: `${Math.min(isBelow ? last - start : end - first, 480)}px`,
    ...(isBelow ? { top: `${start}px` } : { bottom: `${window.innerHeight - end}px` }),
  };
}

/** What it holds can be wider than the button, which is narrow next to a photo on a small phone. */
function stayInside(): void {
  const { left, right } = box.value!.getBoundingClientRect();
  const outside = right - (window.innerWidth - GAP);

  if (outside > 0) {
    place.value.left = `${left - outside}px`;
  }
}

function followButton(): void {
  findPlace();
  void nextTick(stayInside);
}

function listen(change: "addEventListener" | "removeEventListener"): void {
  window[change]("resize", followButton);
  window[change]("scroll", scrolled, true);
  window.visualViewport![change]("resize", followButton);
  window.visualViewport![change]("scroll", followButton);
}

/** Runs before anything is drawn. */
function prepare({ newState }: ToggleEvent): void {
  if (newState === "open") {
    findPlace();
  }
}

function toggled({ newState }: ToggleEvent): void {
  listen(newState === "open" ? "addEventListener" : "removeEventListener");

  if (newState === "open") {
    stayInside();
  }
}

function close(): void {
  box.value?.hidePopover();
}

/**
 * When the panel scrolls, the button moves away from what it opened. On a slow device the news of a scroll that was
 * over before this opened comes late, and then the button is still in its place.
 */
function scrolled({ target }: Event): void {
  if (target instanceof Element && target.contains(trigger)) {
    if (Math.abs(trigger!.getBoundingClientRect().top - buttonTop) > 1) {
      close();
    }
  } else if (!(target instanceof Element)) {
    followButton();
  }
}

/** For the element around the button and this. */
function focusLeft({ relatedTarget, currentTarget }: FocusEvent): void {
  if (relatedTarget && !(currentTarget as Element).contains(relatedTarget as Node)) {
    close();
  }
}

onBeforeUnmount(() => listen("removeEventListener"));
defineExpose({ box, close, focusLeft });
</script>

<template>
  <div
    ref="box"
    class="popup"
    popover="auto"
    :style="place"
    @beforetoggle="prepare($event as ToggleEvent)"
    @toggle="toggled($event as ToggleEvent)"
  >
    <slot></slot>
  </div>
</template>

<style scoped>
.popup {
  position: fixed;
  inset: auto;
  width: min-content;
  max-width: calc(100vw - 2 * var(--space-1));
  margin: 0;
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--panel);
  box-shadow: var(--float);
  color: var(--ink);
}

/* While it fades away, a press belongs to what is below. */
.popup:not(:popover-open) {
  pointer-events: none;
}

.popup:popover-open {
  display: flex;
  flex-direction: column;
}

@media (prefers-reduced-motion: no-preference) {
  .popup {
    transition:
      opacity var(--quick),
      transform var(--quick),
      overlay var(--quick) allow-discrete,
      display var(--quick) allow-discrete;
  }

  .popup:not(:popover-open) {
    opacity: 0;
  }

  @starting-style {
    .popup:popover-open {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
}
</style>
