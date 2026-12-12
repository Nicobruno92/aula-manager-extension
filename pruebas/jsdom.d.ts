// jsdom ships with vitest's jsdom environment but without its types; only what the tests use.
declare module "jsdom" {
  export class JSDOM {
    constructor(html: string, options?: { url?: string });
    window: Window & typeof globalThis;
  }
}
