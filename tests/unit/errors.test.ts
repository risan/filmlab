import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { ORIGIN, startErrorReports } from "../../src/errors";

const VENDOR = "src/vendor/ooops";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("sends nothing outside the live site", () => {
  for (const origin of [
    undefined,
    "http://localhost:5173",
    "https://preview.filmlab.risanb.com",
    "https://filmlab.example.com",
    `${ORIGIN}:8443`,
  ]) {
    expect(startErrorReports(origin, "0123456")).toBeNull();
  }
});

it("sends nothing from a build without a release, also on the live address", () => {
  expect(startErrorReports(ORIGIN)).toBeNull();
  expect(startErrorReports(ORIGIN, "")).toBeNull();
});

it("sends an error of the live site to the address that the page allows", async () => {
  const send = vi.fn(async (_url: string, _init: { body: string }) => new Response("{}"));
  vi.stubGlobal("fetch", send);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const client = startErrorReports(ORIGIN, "0123456")!;
  // The engine prints its errors, and so does Vue in production.
  console.error(new Error('Cannot read "Budi.jpg"', { cause: { file: "Budi.jpg" } }));
  client.captureException({ name: "Budi.jpg" });
  await client.flush();
  client.close();

  expect(send).toHaveBeenCalledOnce();
  const [url, { body }] = send.mock.calls[0]!;
  const [endpoint, key] = url.split("?key=");
  expect(key).toBe("6086d6e6be08b47e9a6c9b5951043113");
  expect(JSON.parse(body)).toMatchObject({ release: "0123456", environment: "production" });
  expect(body).toContain("Cannot read <text>");
  expect(body).not.toContain("Budi");
  const policy = /^ {2}Content-Security-Policy: (.*)$/m.exec(
    readFileSync("public/_headers", "utf8"),
  );
  expect(policy![1]!.split("; ")).toContain(
    `connect-src 'self' ${endpoint} https://patrol.risanb.com/api/v1/`,
  );
});

it("has an unchanged export of Ooops!", () => {
  const { files } = JSON.parse(readFileSync(`${VENDOR}/manifest.json`, "utf8"));
  expect(readdirSync(VENDOR).sort()).toEqual([...Object.keys(files), "manifest.json"].sort());

  for (const [name, hash] of Object.entries(files)) {
    const content = readFileSync(`${VENDOR}/${name}`);
    expect(createHash("sha256").update(content).digest("hex"), name).toBe(hash);
  }
});
