import { STOCK_VERSION } from "./stocks";

/** Where the data of a film is. The package for npm brings its own version of this file. */
export const stockUrl = (name: string): string => `/stocks/${STOCK_VERSION}/${name}.bin`;
