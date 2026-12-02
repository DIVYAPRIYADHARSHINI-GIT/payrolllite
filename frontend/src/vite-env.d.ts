/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The address of the PayrollLite API, without a trailing slash. */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}