// Set by vite.config.ts: the id of a production build, "" from the dev
// server (Storybook's included), and absent in unit tests.
interface ImportMetaEnv {
  readonly STOOP_WEB_BUILD?: string;
}
