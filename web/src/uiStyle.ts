/** Small caps label of a block: the one look for section titles on every page. */
export const OVERLINE = 'm-0 text-caption font-semibold tracking-wider text-t3 uppercase'

/** Default widths (px) of a side column; the user can drag them anywhere from 240 to 720. */
export const SIDE_PX = { sm: 280, md: 340, lg: 400 } as const

/** Same widths as classes, for the fixed-width SidePanel. */
export const SIDE_WIDTH = { sm: 'w-[280px]', md: 'w-[340px]', lg: 'w-[400px]' } as const
