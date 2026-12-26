import { beforeEach, describe, expect, it, vi } from "vitest";
import { WHOLE } from "../../src/engine/crop";
import { DEFAULTS } from "../../src/engine/settings";
import { PRESET_FILE_LIMIT, serializePresets } from "../../src/presets";
import * as store from "../../src/store";

const { photos, active, activeId, shared, settings, change, undo, redo, setOwnLook } = store;
const { canUndo, canRedo } = store;

beforeEach(() => {
  while (photos.value.length > 0) {
    store.removePhoto(photos.value[0]!.id);
  }

  while (canUndo.value) {
    undo();
  }

  Object.assign(shared, DEFAULTS);
  store.addFiles([new File(["a"], "a.jpg"), new File(["b"], "b.jpg")]);
});

describe("looks and undo", () => {
  it("keeps a photo's own look when its button is pressed again", () => {
    setOwnLook(true);
    change({ contrast: 20 });
    setOwnLook(true);
    expect(settings.value.contrast).toBe(20);
    expect(shared.contrast).toBe(0);
  });

  it("brings a look back that was dropped for the shared one", () => {
    setOwnLook(true);
    change({ contrast: 20 });
    change({ warmth: 5 });
    setOwnLook(false);
    expect(settings.value.contrast).toBe(0);
    undo();
    expect(active.value!.own).toMatchObject({ contrast: 20, warmth: 5 });
    undo();
    undo();
    expect(active.value!.own).toMatchObject({ contrast: 0 });
    undo();
    expect(active.value!.own).toBeUndefined();
    expect(canUndo.value).toBe(false);
  });

  it("shows the photo that an undone change belongs to", () => {
    const [first, second] = photos.value;
    setOwnLook(true);
    change({ contrast: 20 });
    activeId.value = second!.id;
    undo();
    expect(activeId.value).toBe(first!.id);
    expect(active.value!.own!.contrast).toBe(0);
  });

  it("forgets the steps of a removed photo", () => {
    change({ grain: 50 });
    setOwnLook(true);
    change({ contrast: 20 });
    store.removePhoto(active.value!.id);
    undo();
    expect(shared.grain).toBe(100);
    expect(canUndo.value).toBe(false);
  });
});

describe("copying a look", () => {
  beforeEach(() => {
    store.addFiles([new File(["c"], "c.jpg")]);
    activeId.value = photos.value[0]!.id;
  });

  const ids = (...indexes: number[]) => new Set(indexes.map((index) => photos.value[index]!.id));

  it("gives chosen photos the look, but not the crop, as one step", () => {
    const [first, second, third] = photos.value;
    store.setCrop({ ...WHOLE, turns: 1 });
    setOwnLook(true);
    change({ contrast: 20 });
    store.copyLook(ids(1));
    expect(second!.own).toMatchObject({ contrast: 20 });
    expect(second!.crop).toBeUndefined();
    expect(third!.own).toBeUndefined();

    // From now on, each of them goes its own way.
    change({ contrast: 50 });
    expect(second!.own!.contrast).toBe(20);
    undo();
    store.copyLook(ids(1, 2));
    expect(third!.own!.contrast).toBe(20);
    undo();
    expect(third!.own).toBeUndefined();
    expect(second!.own!.contrast).toBe(20);
    // The photo that changed is shown, because the open one did not.
    expect(activeId.value).toBe(third!.id);
    redo();
    expect(third!.own!.contrast).toBe(20);
    expect(first!.own!.contrast).toBe(20);
  });

  it("lets photos follow the shared look again when the open one does", () => {
    activeId.value = photos.value[1]!.id;
    setOwnLook(true);
    change({ contrast: 20 });
    activeId.value = photos.value[0]!.id;
    store.copyLook(ids(1));
    change({ warmth: 5 });
    expect(store.settingsOf(photos.value[1]!)).toMatchObject({ contrast: 0, warmth: 5 });
    undo();
    undo();
    expect(photos.value[1]!.own!.contrast).toBe(20);
  });

  it("changes, undoes and redoes several photos together, whatever they had before", () => {
    const [first, second, third] = photos.value;
    activeId.value = second!.id;
    setOwnLook(true);
    change({ warmth: 5 });
    store.setCrop({ ...WHOLE, turns: 1 });
    activeId.value = first!.id;
    setOwnLook(true);
    change({ contrast: 20 });
    store.copyLook(ids(1, 2));
    const both = () => [second, third].map((photo) => photo!.own);
    const copied = [
      { ...DEFAULTS, contrast: 20 },
      { ...DEFAULTS, contrast: 20 },
    ];
    expect(store.message.value).toBe("Copied this look to 2 photos.");
    expect(both()).toEqual(copied);
    undo();
    expect(both()).toEqual([{ ...DEFAULTS, warmth: 5 }, undefined]);
    redo();
    expect(both()).toEqual(copied);
    expect(second!.crop!.turns).toBe(1);

    undo();
    store.removePhoto(second!.id);
    redo();
    expect(third!.own!.contrast).toBe(20);
    expect(canRedo.value).toBe(false);
  });

  it("opens the next photo that stays when several are removed", () => {
    const [first, second, third] = photos.value;
    activeId.value = second!.id;
    store.discard([second!, third!]);
    expect(activeId.value).toBe(first!.id);
    store.messageAction.value!.run();
    expect(activeId.value).toBe(second!.id);
    store.discard([photos.value[0]!, photos.value[1]!]);
    expect(activeId.value).toBe(third!.id);
  });

  it("makes no step when nothing changes, and forgets photos that were removed", () => {
    store.copyLook(ids(1, 2));
    expect(store.message.value).toBe("Those photos have this look already.");
    expect(canUndo.value).toBe(false);
    setOwnLook(true);
    store.copyLook(ids(1, 2));
    store.removePhoto(photos.value[1]!.id);
    undo();
    expect(photos.value[1]!.own).toBeUndefined();
    redo();
    expect(photos.value[1]!.own).toBeDefined();
    store.removePhoto(photos.value[1]!.id);
    undo();
    expect(photos.value[0]!.own).toBeUndefined();
    expect(canUndo.value).toBe(false);
  });
});

describe("redo", () => {
  it("brings back what was undone, for all photos and for one", () => {
    change({ contrast: 20 });
    setOwnLook(true);
    change({ warmth: 5 });
    undo();
    undo();
    undo();
    expect(shared.contrast).toBe(0);
    expect(canRedo.value).toBe(true);
    redo();
    expect(shared.contrast).toBe(20);
    expect(active.value!.own).toBeUndefined();
    redo();
    redo();
    expect(active.value!.own).toMatchObject({ contrast: 20, warmth: 5 });
    expect(shared.warmth).toBe(0);
    expect(canRedo.value).toBe(false);
    undo();
    expect(active.value!.own!.warmth).toBe(0);
  });

  it("ends with a new change, but not with one that changes nothing", () => {
    change({ contrast: 20 });
    undo();
    change({ contrast: 0 });
    expect(canRedo.value).toBe(true);
    expect(canUndo.value).toBe(false);
    change({ grain: 50 });
    expect(canRedo.value).toBe(false);
  });

  it("forgets the steps of a removed photo", () => {
    setOwnLook(true);
    undo();
    store.removePhoto(active.value!.id);
    expect(canRedo.value).toBe(false);
  });
});

it("undoes and redoes a crop, and leaves the look alone", () => {
  const [first, second] = photos.value;
  store.setCrop({ ...WHOLE, turns: 1 });
  store.setCrop({ ...WHOLE, turns: 1, angle: 2 }, "angle");
  store.setCrop({ ...WHOLE, turns: 1, angle: 3 }, "angle");
  store.setCrop({ ...WHOLE, turns: 1, angle: 3 });
  store.endGesture();
  change({ contrast: 20 });
  expect(second!.crop).toBeUndefined();
  activeId.value = second!.id;
  undo();
  expect(first!.crop!.angle).toBe(3);
  undo();
  expect(activeId.value).toBe(first!.id);
  expect(first!.crop).toEqual({ ...WHOLE, turns: 1 });
  undo();
  expect(first!.crop).toEqual(WHOLE);
  expect(canUndo.value).toBe(false);
  redo();
  redo();
  redo();
  expect(first!.crop!.angle).toBe(3);
  expect(shared.contrast).toBe(20);
});

it("starts a new step when a gesture goes on with another photo", () => {
  const [first, second] = photos.value;
  store.dragging.value = true;
  store.setCrop({ ...WHOLE, angle: 2 }, "angle");
  activeId.value = second!.id;
  expect(store.dragging.value).toBe(false);
  store.setCrop({ ...WHOLE, angle: 5 }, "angle");
  undo();
  expect(second!.crop!.angle).toBe(0);
  expect(first!.crop!.angle).toBe(2);
  undo();
  expect(first!.crop!.angle).toBe(0);

  // The same when a photo gets a look of its own in between.
  change({ contrast: 5 }, "contrast");
  activeId.value = second!.id;
  setOwnLook(true);
  change({ contrast: 9 }, "contrast");
  undo();
  expect(second!.own!.contrast).toBe(5);
  expect(shared.contrast).toBe(5);
});

it("goes to the photo before and after, and stops at the ends", () => {
  const [first, second] = photos.value;
  store.showNext(-1);
  expect(activeId.value).toBe(first!.id);
  store.showNext(1);
  store.showNext(1);
  expect(activeId.value).toBe(second!.id);
});

describe("the look from last time", () => {
  const start = async (saved: Record<string, object>) => {
    vi.resetModules();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key in saved ? JSON.stringify(saved[key]) : null),
      setItem() {},
    });
    const { shared: look } = await import("../../src/store");
    vi.unstubAllGlobals();

    return { ...look };
  };

  it("comes from the first version when there is no newer one", async () => {
    const first = {
      ...DEFAULTS,
      film: "fujifilm_velvia_50",
      contrast: 20,
      levels: 100,
      grainColor: 30,
    };
    const second = { ...DEFAULTS, film: "kodak_gold_200", levels: 100 };
    // Its old default for the levels is not a choice that somebody made.
    expect(await start({ "filmlab.look": first })).toEqual({ ...first, levels: DEFAULTS.levels });
    expect(await start({ "filmlab.look": first, "filmlab.look2": second })).toEqual(second);
    const third = { ...second, curve: "0,9 255,255" };
    expect(await start({ "filmlab.look2": second, "filmlab.look3": third })).toEqual(third);
    const fourth = { ...third, leak: 40 };
    expect(await start({ "filmlab.look3": third, "filmlab.look4": fourth })).toEqual(fourth);
    expect(await start({})).toEqual(DEFAULTS);
  });
});

describe("storing presets", () => {
  it("takes over the old list once, and an older tab cannot damage the new one", async () => {
    const preset = (name: string, curve = "") => ({ name, settings: { ...DEFAULTS, curve } });
    const saved = new Map([["filmlab.presets", serializePresets([preset("Old")])]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    });
    vi.resetModules();
    const fresh = await import("../../src/store");
    expect(fresh.presets.value.map(({ name }) => name)).toEqual(["Old"]);
    fresh.setPresets([preset("Old"), preset("New", "0,9 255,255")]);
    // The older tab writes what it knows.
    saved.set("filmlab.presets", serializePresets([preset("Old")]));
    fresh.followStorage({ key: "filmlab.presets" });
    expect(fresh.presets.value).toHaveLength(2);
    vi.resetModules();
    const later = await import("../../src/store");
    expect(later.presets.value[1]!.settings.curve).toBe("0,9 255,255");
    vi.unstubAllGlobals();
  });

  it("says so when the browser does not store them", () => {
    vi.stubGlobal("localStorage", {
      setItem() {
        throw new Error("full");
      },
    });
    store.savePreset("Summer");
    expect(store.message.value).toContain("did not store");
    vi.stubGlobal("localStorage", { setItem() {} });
    store.savePreset("Summer");
    expect(store.message.value).toBe("Updated “Summer”.");
    vi.unstubAllGlobals();
  });

  it("says so when a deletion or its undo is not stored", () => {
    let full = false;
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem(key: string, value: string) {
        if (full) {
          throw new Error("full");
        }

        saved.set(key, value);
      },
    });
    store.setPresets([]);
    store.savePreset("Summer");
    full = true;
    store.deletePreset(store.presets.value[0]!);
    expect(store.message.value).toContain("did not store");
    expect(saved.get("filmlab.presets4")).toContain("Summer");
    full = false;
    store.setPresets([{ name: "Summer", settings: { ...DEFAULTS } }]);
    store.deletePreset(store.presets.value[0]!);
    const bringBack = store.messageAction.value!.run;
    full = true;
    bringBack();
    expect(store.message.value).toContain("did not store");
    full = false;
    store.setPresets([]);
    vi.unstubAllGlobals();
  });

  it("keeps the presets of another tab when a deletion is undone", () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    });
    const preset = (name: string, contrast = 0) => ({ name, settings: { ...DEFAULTS, contrast } });
    const names = () => store.presets.value.map(({ name }) => name);
    const [a, b, c] = [preset("A"), preset("B"), preset("C")];
    store.setPresets([a, b, c]);
    store.deletePreset(b);
    saved.set("filmlab.presets4", serializePresets([a, c, preset("D")]));
    store.followStorage({ key: "filmlab.presets4" });
    store.messageAction.value!.run();
    expect(names()).toEqual(["A", "B", "C", "D"]);
    // One with the same name that was made since then is the newer one.
    store.deletePreset(store.presets.value[1]!);
    saved.set("filmlab.presets4", serializePresets([a, preset("B", 50)]));
    store.followStorage({ key: "filmlab.presets4" });
    store.messageAction.value!.run();
    expect(names()).toEqual(["A", "B"]);
    expect(store.presets.value[1]!.settings.contrast).toBe(50);
    store.setPresets([]);
    vi.unstubAllGlobals();
  });

  it("brings a deleted preset back, next to those that were added since", () => {
    vi.stubGlobal("localStorage", { setItem() {} });
    store.setPresets([]);
    store.savePreset("Summer");
    store.deletePreset(store.presets.value[0]!);
    expect(store.presets.value).toEqual([]);
    store.savePreset("Winter");
    // The message about the new preset has nothing to undo any more.
    expect(store.messageAction.value).toBeUndefined();
    store.deletePreset(store.presets.value[0]!);
    const bringBack = store.messageAction.value!.run;
    store.savePreset("Autumn");
    bringBack();
    expect(store.presets.value.map((preset) => preset.name)).toEqual(["Winter", "Autumn"]);
    store.setPresets([]);
    vi.unstubAllGlobals();
  });

  it("never keeps more presets than it can read again", async () => {
    vi.stubGlobal("localStorage", { setItem() {} });
    const { MAX_PRESETS, parsePresets, serializePresets } = await import("../../src/presets");
    const full = Array.from({ length: MAX_PRESETS }, (_, i) => ({
      name: `Preset ${i}`.padEnd(60, "語"),
      settings: { ...DEFAULTS },
    }));
    const text = serializePresets(full);
    expect(parsePresets(text)).toEqual(full);
    store.setPresets([]);
    store.savePreset("Summer");
    await store.importPresets(new File([text], "x.json"));
    expect(store.message.value).toContain("room for 1000");
    expect(store.presets.value.map((preset) => preset.name)).toEqual(["Summer"]);
    store.setPresets([]);
    await store.importPresets(new File([text], "x.json"));
    expect(store.presets.value).toHaveLength(MAX_PRESETS);
    store.savePreset("Summer");
    expect(store.presets.value).toHaveLength(MAX_PRESETS);
    store.savePreset(full[0]!.name);
    expect(store.message.value).toContain("Updated");
    store.setPresets([]);
    vi.unstubAllGlobals();
  });

  it("keeps the presets when an import fails", async () => {
    store.savePreset("Summer");
    const before = store.presets.value;
    await store.importPresets(new File(["[]"], "x.json"));
    expect(store.message.value).toContain("not a preset file");
    await store.importPresets(new File([new Uint8Array(PRESET_FILE_LIMIT + 1)], "x.json"));
    expect(store.message.value).toContain("too large");
    expect(store.presets.value).toBe(before);
  });
});

describe("favourites", () => {
  it("keeps what another tab has just stored", () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    });
    const inOtherTab = (films: string[]) => saved.set("filmlab.favourites", JSON.stringify(films));
    store.toggleFavourite("kodak_gold_200");
    // No event has arrived yet.
    inOtherTab(["kodak_gold_200", "kodak_portra_400"]);
    store.toggleFavourite("ilford_hp5_plus");
    expect(JSON.parse(saved.get("filmlab.favourites")!)).toEqual([
      "kodak_gold_200",
      "kodak_portra_400",
      "ilford_hp5_plus",
    ]);
    // Nor does it bring back what was removed there. Both tabs taking one off is no reason to add it.
    inOtherTab(["ilford_hp5_plus"]);
    store.toggleFavourite("kodak_gold_200");
    expect(store.favourites.value).toEqual(["ilford_hp5_plus"]);
    store.toggleFavourite("ilford_hp5_plus");
    expect(store.favourites.value).toEqual([]);
    vi.unstubAllGlobals();
  });

  it.each([true, false])("works without storage, reading allowed: %s", (canRead) => {
    const refuse = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: canRead ? () => null : refuse, setItem: refuse });
    store.toggleFavourite("kodak_gold_200");
    expect(store.message.value).toContain("did not store your favourites");
    store.toggleFavourite("ilford_hp5_plus");
    expect(store.favourites.value).toEqual(["kodak_gold_200", "ilford_hp5_plus"]);
    store.toggleFavourite("kodak_gold_200");
    store.toggleFavourite("ilford_hp5_plus");
    expect(store.favourites.value).toEqual([]);
    // It works again, for example after making room.
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {} });
    store.toggleFavourite("ilford_hp5_plus");
    store.toggleFavourite("ilford_hp5_plus");
    vi.unstubAllGlobals();
  });
});
