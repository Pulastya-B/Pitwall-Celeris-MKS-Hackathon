/**
 * The project's name lives here, so renaming it is a one-file change (plus the <title>, description and theme key in
 * index.html, which cannot import TypeScript). `client` is the company the data belongs to, from the brief; it is
 * not the project's name and stays wherever the copy refers to the company itself.
 */
export const BRAND = {
  name: 'Pitwall',
  tagline: 'Demand planning from the pit wall',
  client: 'Celeris Automobili',
  clientShort: 'Celeris',
  /** Prefix for everything saved in localStorage (theme, rail, tour, action decisions). */
  storage: 'pitwall',
}
