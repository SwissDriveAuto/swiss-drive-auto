/**
 * The credits without the game (the package's `./credits` entry): the short line and the content of the page "Credits"
 * for a host's own pages, such as a sign-in or a public page. Nothing here loads three.js or the game. The texts are in
 * the language of `useLocale` (English before it is called).
 */
export { creditLine } from './credits.ts';
export type { CreditDataset, CreditLineOptions, MapCredits } from './credits.ts';
export { creditsPage } from './credits-page.ts';
export type { CreditsPageOptions, CreditsSection } from './credits-page.ts';
export { worksCredits } from './engine-credits.ts';
export type { WorkCredit, WorkKind } from './works-credits.ts';
export { gameLocale, useLocale } from './locale.ts';
