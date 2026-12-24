<script setup lang="ts" generic="Value extends string | number">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef } from "vue";
import type { Maker } from "../../films";
import AppIcon from "./AppIcon.vue";
import MakerBadge from "./MakerBadge.vue";

/** One thing to choose. Neighbours with the same group get a heading together. */
export interface Choice<Value> {
  value: Value;
  name: string;
  detail?: string;
  group?: string;
  maker?: Maker;
}

const { label, choices, neutral } = defineProps<{
  label: string;
  choices: Choice<Value>[];
  /** For long lists: a field that finds a choice by its words. */
  searchable?: boolean;
  /** A button goes back to this value. */
  neutral?: Value;
}>();
const model = defineModel<Value>({ required: true });

const GAP = 4;
const id = useId();
const trigger = useTemplateRef<HTMLButtonElement>("trigger");
const popup = useTemplateRef<HTMLDivElement>("popup");
const search = useTemplateRef<HTMLInputElement>("search");
const open = ref(false);
const query = ref("");
const current = ref(0);
const place = ref<Record<string, string>>({});
/** Letters that were typed shortly after each other, to find a choice in a list without a search field. */
let typed = "";
let typedAt = 0;

const chosen = computed(() => choices.find(({ value }) => value === model.value));
const found = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/);

  return choices.filter(({ name, detail = "", group = "" }) => {
    const text = `${name} ${detail} ${group}`.toLowerCase();

    return words.every((word) => text.includes(word));
  });
});

/** Below the button, or above it when there is more room. */
function findPlace(): void {
  const { left, top, bottom, width } = trigger.value!.getBoundingClientRect();
  const [above, below] = [top - 2 * GAP, window.innerHeight - bottom - 2 * GAP];
  const isBelow = below >= Math.min(above, 320);

  place.value = {
    left: `${left}px`,
    width: `${width}px`,
    maxHeight: `${Math.min(isBelow ? below : above, 480)}px`,
    ...(isBelow ? { top: `${bottom + GAP}px` } : { bottom: `${window.innerHeight - top + GAP}px` }),
  };
}

function prepare(event: ToggleEvent): void {
  if (event.newState === "open") {
    query.value = "";
    findPlace();
  }
}

async function toggled(event: ToggleEvent): Promise<void> {
  open.value = event.newState === "open";
  const change = open.value ? "addEventListener" : "removeEventListener";
  window[change]("resize", close);
  window[change]("scroll", closeOnScroll, true);

  if (open.value) {
    search.value?.focus();
    await goTo(
      Math.max(
        0,
        choices.findIndex(({ value }) => value === model.value),
      ),
    );
  }
}

function close(): void {
  popup.value?.hidePopover();
}

/** The list would stay where it is while its button moves away. */
function closeOnScroll(event: Event): void {
  if (!popup.value?.contains(event.target as Node)) {
    close();
  }
}

async function goTo(index: number): Promise<void> {
  current.value = Math.min(found.value.length - 1, Math.max(0, index));
  await nextTick();
  popup.value?.querySelector(".current")?.scrollIntoView({ block: "nearest" });
}

function choose(value: Value): void {
  model.value = value;
  close();
  trigger.value!.focus();
}

function find(letter: string): void {
  const now = performance.now();
  typed = now - typedAt < 700 ? typed + letter : letter;
  typedAt = now;
  const index = choices.findIndex(({ name }) => name.toLowerCase().startsWith(typed));

  if (index >= 0) {
    void goTo(index);
  }
}

function press(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }

  const { key } = event;

  if (!open.value) {
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      popup.value!.showPopover();
    }

    return;
  }

  // Letters and Escape mean something else outside of an open list.
  event.stopPropagation();
  const isSearch = event.target === search.value;
  const steps: Record<string, number> = {
    ArrowDown: current.value + 1,
    ArrowUp: current.value - 1,
    ...(!isSearch && { Home: 0, End: choices.length }),
  };

  if (key in steps) {
    event.preventDefault();
    void goTo(steps[key]!);
  } else if (key === "Enter" || (key === " " && !isSearch)) {
    event.preventDefault();
    const choice = found.value[current.value];

    if (choice) {
      choose(choice.value);
    }
  } else if (key === "Tab") {
    close();
  } else if (!isSearch && key.length === 1) {
    find(key.toLowerCase());
  }
}

onBeforeUnmount(() => {
  window.removeEventListener("resize", close);
  window.removeEventListener("scroll", closeOnScroll, true);
});
</script>

<template>
  <div class="select">
    <span :id="`${id}-label`" @click="trigger!.focus()">{{ label }}</span>
    <div class="box">
      <button
        ref="trigger"
        type="button"
        class="field"
        role="combobox"
        aria-haspopup="listbox"
        :aria-expanded="open"
        :aria-controls="`${id}-list`"
        :aria-labelledby="`${id}-label`"
        :aria-activedescendant="open && !searchable ? `${id}-${current}` : undefined"
        :popovertarget="`${id}-popup`"
        @keydown="press"
      >
        <MakerBadge v-if="chosen?.maker" :maker="chosen.maker" />
        <span class="name">{{ chosen?.name }}</span>
        <AppIcon name="chevron" />
      </button>
      <button
        v-if="neutral !== undefined && model !== neutral"
        type="button"
        class="clear"
        :aria-label="`Reset ${label}`"
        @click="choose(neutral)"
      >
        <AppIcon name="close" />
      </button>
    </div>
    <div
      :id="`${id}-popup`"
      ref="popup"
      class="popup"
      popover="auto"
      :style="place"
      @beforetoggle="prepare($event as ToggleEvent)"
      @toggle="toggled($event as ToggleEvent)"
    >
      <div v-if="searchable" class="search">
        <AppIcon name="search" />
        <input
          ref="search"
          v-model="query"
          type="text"
          role="combobox"
          placeholder="Search"
          autocomplete="off"
          spellcheck="false"
          aria-autocomplete="list"
          aria-expanded="true"
          :aria-label="`Search ${label.toLowerCase()}`"
          :aria-controls="`${id}-list`"
          :aria-activedescendant="found.length > 0 ? `${id}-${current}` : undefined"
          @input="goTo(0)"
          @keydown="press"
        />
        <button
          v-if="query"
          type="button"
          aria-label="Clear search"
          @click="
            query = '';
            search!.focus();
          "
        >
          <AppIcon name="close" />
        </button>
      </div>
      <ul :id="`${id}-list`" role="listbox" :aria-labelledby="`${id}-label`">
        <template v-for="(choice, index) in found" :key="choice.value">
          <li
            v-if="choice.group && choice.group !== found[index - 1]?.group"
            class="group"
            role="presentation"
          >
            {{ choice.group }}
          </li>
          <li
            :id="`${id}-${index}`"
            class="choice"
            :class="{ current: index === current }"
            role="option"
            :aria-selected="choice.value === model"
            @pointermove="current = index"
            @click="choose(choice.value)"
          >
            <MakerBadge v-if="choice.maker" :maker="choice.maker" />
            <span class="name">
              {{ choice.name }}
              <span v-if="choice.detail" class="hint">{{ choice.detail }}</span>
            </span>
            <AppIcon v-if="choice.value === model" name="check" />
          </li>
        </template>
      </ul>
      <p v-if="found.length === 0" class="none" role="status">Nothing found.</p>
    </div>
  </div>
</template>

<style scoped>
.select {
  display: grid;
  gap: var(--space-1);
}

.box {
  position: relative;
}

.field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  text-align: left;
}

.name {
  flex: 1;
  min-width: 0;
}

.field .name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.icon {
  --icon: 16px;
  color: var(--muted);
}

/* Next to the arrow, which stays part of the button below. */
.clear {
  position: absolute;
  inset: 0 var(--space-8) 0 auto;
  display: grid;
  width: var(--space-6);
  place-items: center;
}

.box:has(.clear) .name {
  padding-right: var(--space-5);
}

.popup {
  position: fixed;
  inset: auto;
  margin: 0;
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--panel);
  box-shadow: var(--float);
  color: var(--ink);
}

.popup:popover-open {
  display: flex;
  flex-direction: column;
}

.search {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-3);
  border-bottom: 1px solid var(--line);
}

.search input {
  flex: 1;
  min-width: 0;
  height: var(--control);
  padding: 0;
  border: 0;
  outline: 0;
  background: none;
  font: var(--type-field);
}

ul {
  overflow-y: auto;
  margin: 0;
  padding: var(--space-1);
  overscroll-behavior: contain;
  list-style: none;
  scrollbar-color: var(--track) transparent;
  scrollbar-width: thin;
}

.group {
  padding: var(--space-2) var(--space-2) var(--space-1);
  color: var(--muted);
  font: var(--type-caption);
}

.choice ~ .group {
  margin: var(--space-1) calc(-1 * var(--space-1)) 0;
  padding: var(--space-3) var(--space-3) var(--space-1);
  border-top: 1px solid var(--line);
}

.choice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--control-small);
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-small);
  cursor: pointer;
}

.choice .name .hint {
  display: block;
}

.choice.current {
  background: var(--hover);
}

.choice.current .hint {
  color: inherit;
}

.none {
  padding: var(--space-4);
  color: var(--muted);
  text-align: center;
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
