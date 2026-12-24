<script setup lang="ts" generic="Value extends string | number">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from "vue";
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
  /** Only screen readers get the label, where the place already explains the field. */
  hideLabel?: boolean;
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
/** Whether the mark was moved with keys. Then it has to be seen more clearly. */
const byKeys = ref(false);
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

/** Neighbours of the same group, each choice with its place on the whole list. */
const groups = computed(() => {
  const result: { name?: string; items: { choice: Choice<Value>; index: number }[] }[] = [];

  found.value.forEach((choice, index) => {
    if (index === 0 || choice.group !== result.at(-1)!.name) {
      result.push({ name: choice.group, items: [] });
    }

    result.at(-1)!.items.push({ choice, index });
  });

  return result;
});

// Another search has other choices, so the mark goes back to the first one.
watch(query, () => goTo(0), { flush: "sync" });

/** Below the button, or above it when there is more room. The keyboard of a phone can cover a part of the page. */
function findPlace(): void {
  const { left, top, bottom, width } = trigger.value!.getBoundingClientRect();
  const { offsetTop, height } = window.visualViewport!;
  const [first, last] = [offsetTop + GAP, offsetTop + height - GAP];
  const [end, start] = [Math.min(top - GAP, last), Math.max(bottom + GAP, first)];
  const isBelow = last - start >= Math.min(end - first, 320);

  place.value = {
    left: `${left}px`,
    width: `${width}px`,
    maxHeight: `${Math.min(isBelow ? last - start : end - first, 480)}px`,
    ...(isBelow ? { top: `${start}px` } : { bottom: `${window.innerHeight - end}px` }),
  };
}

/** Runs before the list is drawn, so that the very next key already belongs to it. */
function prepare(event: ToggleEvent): void {
  open.value = event.newState === "open";

  if (open.value) {
    query.value = "";
    byKeys.value = false;
    current.value = Math.max(
      0,
      choices.findIndex(({ value }) => value === model.value),
    );
    findPlace();
  }
}

function listen(change: "addEventListener" | "removeEventListener"): void {
  window[change]("resize", findPlace);
  window[change]("scroll", scrolled, true);
  window.visualViewport![change]("resize", findPlace);
  window.visualViewport![change]("scroll", findPlace);
}

async function toggled(event: ToggleEvent): Promise<void> {
  const isOpen = event.newState === "open";
  listen(isOpen ? "addEventListener" : "removeEventListener");

  if (isOpen) {
    // Safari does not focus a button that is clicked. With a finger, the keyboard only comes when it is asked for.
    const hasKeys = !window.matchMedia("(pointer: coarse)").matches;
    (hasKeys && search.value ? search.value : trigger.value!).focus();
    await goTo(current.value);
  }
}

function close(): void {
  popup.value?.hidePopover();
}

/** When the panel scrolls, the button moves away from its list. */
function scrolled({ target }: Event): void {
  if (target instanceof Element && target.contains(trigger.value)) {
    close();
  } else if (!(target instanceof Element)) {
    findPlace();
  }
}

function focusLeft({ relatedTarget, currentTarget }: FocusEvent): void {
  if (relatedTarget && !(currentTarget as Element).contains(relatedTarget as Node)) {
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
    byKeys.value = true;
    void goTo(index);
  }
}

function press(event: KeyboardEvent): void {
  // Some languages are typed with keys that first choose between characters.
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) {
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
    byKeys.value = true;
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

onBeforeUnmount(() => listen("removeEventListener"));
</script>

<template>
  <div class="select" @focusout="focusLeft">
    <span v-show="!hideLabel" :id="`${id}-label`" @click="trigger!.focus()">{{ label }}</span>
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
        :aria-activedescendant="open && found.length > 0 ? `${id}-${current}` : undefined"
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
      <!-- A press between the choices must not take the focus away from the keys. -->
      <div
        :id="`${id}-list`"
        class="list"
        role="listbox"
        :aria-labelledby="`${id}-label`"
        @mousedown.prevent
      >
        <div
          v-for="(group, number) in groups"
          :key="group.name ?? number"
          class="group"
          role="group"
          :aria-labelledby="group.name && `${id}-group-${number}`"
        >
          <p v-if="group.name" :id="`${id}-group-${number}`" class="hint">{{ group.name }}</p>
          <div
            v-for="{ choice, index } in group.items"
            :id="`${id}-${index}`"
            :key="choice.value"
            class="choice"
            :class="{ current: index === current, marked: byKeys && index === current }"
            role="option"
            :aria-selected="choice.value === model"
            @pointermove="
              current = index;
              byKeys = false;
            "
            @click="choose(choice.value)"
          >
            <MakerBadge v-if="choice.maker" :maker="choice.maker" />
            <span class="name">
              {{ choice.name }}
              <span v-if="choice.detail" class="hint">{{ choice.detail }}</span>
            </span>
            <AppIcon v-if="choice.value === model" name="check" />
          </div>
        </div>
      </div>
      <p v-if="found.length === 0" class="none" role="status">Nothing found.</p>
    </div>
  </div>
</template>

<style scoped>
.select {
  display: grid;
  /* A long name is cut off, and does not make the field wider than its place. */
  grid-template-columns: minmax(0, 1fr);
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

/* While it fades away, a press belongs to what is below. */
.popup:not(:popover-open) {
  pointer-events: none;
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

.search:focus-within {
  border-color: var(--accent);
}

.list {
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-color: var(--track) transparent;
  scrollbar-width: thin;
}

.group {
  padding: var(--space-1);
}

.group + .group {
  border-top: 1px solid var(--line);
}

.group > .hint {
  padding: var(--space-2) var(--space-2) var(--space-1);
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

.choice.marked {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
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
