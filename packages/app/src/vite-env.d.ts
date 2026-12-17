/// <reference types="vite/client" />

export {};

declare global {
  interface ImportMetaEnv {
    readonly DEV: boolean;
    readonly VITE_PEAL_API_URL?: string;
    readonly VITE_PEAL_APP_URL?: string;
    readonly VITE_PEAL_DEV_BEARER_TOKEN?: string;
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}
