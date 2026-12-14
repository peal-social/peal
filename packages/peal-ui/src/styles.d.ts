// The stylesheets a module imports for their effect (the consent notice's
// consent.css): each app's bundler (Vite, under Astro) loads them.
declare module "*.css";

// Static SVG icon assets resolved to URLs by Vite / Bun bundlers.
declare module "*.svg" {
  const src: string;
  export default src;
}
