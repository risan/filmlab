import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { develop, WHOLE, type Crop, type DevelopOptions } from "../../packages/engine/index";
import { checkStocks } from "../../packages/engine/vite.config";
import { STOCK_VERSION } from "../../src/engine/stocks";
import { exportPhoto } from "../../src/io/export";

vi.mock("../../src/engine/engine", () => ({ Engine: class {} }));
vi.mock("../../src/io/export", () => ({ exportPhoto: vi.fn(async () => new Blob()) }));
vi.stubGlobal("document", { createElement: () => ({}) });

const photo = new Blob();
const calls = () =>
  vi.mocked(exportPhoto).mock.calls.map(([, job, look, options]) => ({ job, look, options }));

beforeEach(() => vi.mocked(exportPhoto).mockClear());

it("only keeps the place of a photo when that is asked for", async () => {
  await develop(photo);
  await develop(photo, {}, { removePlace: undefined, format: undefined, quality: undefined });
  await develop(photo, {}, { removePlace: false });
  const usual = { format: "jpeg", quality: 92, longSide: 0, removePlace: true };
  expect(calls().map(({ options }) => options)).toEqual([
    usual,
    usual,
    { ...usual, removePlace: false },
  ]);
});

it("uses the settings of the moment of the call", async () => {
  const settings = { film: "kodak_portra_400" };
  const crop: Crop = { ...WHOLE, turns: -1 };
  const first = develop(photo, settings, { crop });
  settings.film = "fujifilm_velvia_50";
  crop.width = 0.5;
  const second = develop(photo, settings, { crop });
  settings.film = "kodak_gold_200";
  crop.width = 0.1;
  await Promise.all([first, second]);
  expect(calls().map(({ look, job }) => [look.film, job.crop])).toEqual([
    ["kodak_portra_400", { ...WHOLE, turns: 3 }],
    ["fujifilm_velvia_50", { ...WHOLE, turns: 3, width: 0.5 }],
  ]);
});

it("refuses wrong values, and goes on with the next photo", async () => {
  const crops: Partial<Crop>[] = [
    { turns: Infinity },
    { turns: 0.5 },
    { angle: NaN },
    { angle: 90 },
    { width: 0 },
    { width: 1000 },
    { x: 0.5 },
    { y: -0.1 },
    { height: NaN },
  ];
  const options: DevelopOptions[] = [
    ...crops.map((crop) => ({ crop: { ...WHOLE, ...crop } })),
    { longSide: -1 },
    { longSide: NaN },
    { longSide: Infinity },
    { quality: 0 },
    { quality: NaN },
    { seed: NaN },
    { format: "gif" as "png" },
  ];

  for (const wrong of options) {
    await expect(develop(photo, {}, wrong), JSON.stringify(wrong)).rejects.toThrow(RangeError);
  }

  for (const key of ["film", "paper", "format"]) {
    await expect(develop(photo, { [key]: "nothing" })).rejects.toThrow(`Unknown ${key}: nothing`);
  }

  expect(calls()).toEqual([]);
  vi.mocked(exportPhoto).mockRejectedValueOnce(new Error("broken photo"));
  await expect(develop(photo)).rejects.toThrow("broken photo");
  // Not exactly 1, but meant to be.
  await develop(photo, {}, { crop: { ...WHOLE, x: 0.7, width: 0.1 + 0.2 } });
  expect(calls()).toHaveLength(2);
});

it("is only built with the film data of one version, and all of it", () => {
  const folder = mkdtempSync(join(tmpdir(), "filmlab-stocks-"));

  try {
    cpSync("public/stocks", folder, { recursive: true });
    expect(() => checkStocks(folder)).not.toThrow();
    mkdirSync(join(folder, "next"));
    expect(() => checkStocks(folder)).toThrow("next");
    rmSync(join(folder, "next"), { recursive: true });
    rmSync(join(folder, STOCK_VERSION, "kodak_gold_200.bin"));
    expect(() => checkStocks(folder)).toThrow("kodak_gold_200");
  } finally {
    rmSync(folder, { recursive: true });
  }
});
