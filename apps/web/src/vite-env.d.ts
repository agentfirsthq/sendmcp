/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "live" switches the dashboard from the in-memory mock to the Worker API. */
  readonly VITE_DATA?: 'live';
}
