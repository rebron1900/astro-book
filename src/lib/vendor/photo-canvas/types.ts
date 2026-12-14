export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Size {
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

export type Arrangement = 'wall' | 'month' | 'camera' | 'album' | 'tag' | 'rating' | 'location' | 'color'

export interface CanvasPhoto {
  id: string
  aspectRatio: number
  thumbnailUrl: string
  thumbHash: Uint8Array | null
  dateTaken: string
  camera: string | null
  tags: string[]
  place: string | null
  /** 相册名（已本地化）；没有相册时为 null */
  album: string | null
  /** 访客评分分档（1..5）；0 或缺省表示未评分 */
  rating?: number
}

export interface Instance extends Rect {
  key: string
  photoIndex: number
}
