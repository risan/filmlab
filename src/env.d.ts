declare module "libheif-js/libheif-wasm/libheif-bundle.mjs" {
  const createLibheif: () => unknown;
  export default createLibheif;
}

/** The commit of the build in Cloudflare Workers Builds. */
declare const __RELEASE__: string | undefined;
