/** Whoever publishes a changed copy has to link to their own source code. The build for publishing asks for it. */
export const SOURCE_URL =
  (import.meta.env.VITE_SOURCE_URL as string | undefined) ?? "https://github.com/risan/filmlab";
export const AUTHOR_URL = "https://risanb.com";
export const isOnGitHub = SOURCE_URL.startsWith("https://github.com/");
