interface ImportMetaEnv {
  readonly BASE_URL: string;
  readonly MODE: string;
  readonly DEV: boolean;
  readonly PROD: boolean;
  readonly SSR: boolean;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_SHEETS_WEBAPP_URL?: string;
  readonly VITE_SHEETS_TOKEN?: string;
  readonly VITE_APP_BUILD_VERSION?: string;
  readonly [key: string]: string | boolean | undefined;
}

declare const __APP_BUILD_VERSION__: string;

interface ImportMeta {
  readonly url: string;
  readonly env: ImportMetaEnv;
}

declare module '*.css' {}
declare module '*.scss' {}
declare module '*.png' {
  const src: string;
  export default src;
}
declare module '*.jpg' {
  const src: string;
  export default src;
}
declare module '*.jpeg' {
  const src: string;
  export default src;
}
declare module '*.svg' {
  const src: string;
  export default src;
}
declare module '*.webp' {
  const src: string;
  export default src;
}
declare module '*.json' {
  const value: unknown;
  export default value;
}
