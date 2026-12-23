/** Section heading: told apart by size and weight, not by capital letters. */
export const OVERLINE = 'm-0 text-body font-semibold text-t1'

/** How much larger than on a laptop the page is drawn: 1 there, more on a wide screen (html font size, tokens.css). */
export const uiScale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1

/** Default widths of a side column on a laptop; the user can drag them anywhere from 240 to 720. */
export const SIDE_PX = { sm: 280, md: 340, lg: 400 } as const
