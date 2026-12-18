/** How the canvas frames the whole pipeline: initial fit, the fit button and refits after layout changes.
 *  The padding leaves room for the toolbar and search; maxZoom stops a 4-node pipeline from filling the screen. */
export const FIT_VIEW = { padding: '6%', maxZoom: 1.5 } as const
