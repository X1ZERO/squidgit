/**
 * macOS window buttons (close / minimize / zoom) show only while the pointer is in the
 * top-left corner of the window, so the logo and tabs can start at the edge.
 */

/** Where the buttons sit, in window points from the top-left of the content. */
export const TRAFFIC_LIGHTS = { x: 16, y: 19 }

/** The corner that reveals them: the buttons (about 52 x 14 points) plus room around. */
export const REVEAL_ZONE = { width: 96, height: 52 }

export interface Point {
  x: number
  y: number
}
export interface Rect extends Point {
  width: number
  height: number
}

/** Whether the buttons should show for a pointer at `cursor` (screen points) over a window whose content is `bounds`. */
export function showTrafficLights(cursor: Point, bounds: Rect): boolean {
  const x = cursor.x - bounds.x
  const y = cursor.y - bounds.y
  return x >= 0 && y >= 0 && x < REVEAL_ZONE.width && y < REVEAL_ZONE.height
}
