/** Every film as a file of its own, in a form that bundlers know: they copy the files and fill in the addresses. */
const URLS = import.meta.glob<string>("../../public/stocks/*/*.bin", {
  query: "?url",
  import: "default",
  eager: true,
});
const BY_NAME = new Map(
  Object.entries(URLS).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1, -4), url]),
);

export const stockUrl = (name: string): string => BY_NAME.get(name)!;
