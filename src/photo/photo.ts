import { readLensInfo, type LensInfo } from './lensInfo'

/** 時計回りに90度ずつ回した回数 */
export type Turns = 0 | 1 | 2 | 3

export interface Photo {
  image: HTMLImageElement
  /** 画面に出すためのURL。使い終わったら URL.revokeObjectURL で捨てる */
  url: string
  /** 元の画像の大きさ（回す前） */
  width: number
  height: number
  lens: LensInfo
}

/** iPhone の canvas で扱える画素数の上限。これより大きな写真は縮めて開く */
const MAX_PIXELS = 4096 * 4096

/** 選んだ写真を開く。HEIC に対応していないブラウザなどで開けなければ、エラーになる */
export async function openPhoto(file: Blob): Promise<Photo> {
  const lens = readLensInfo(await file.arrayBuffer())
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return { image, url, width: image.naturalWidth, height: image.naturalHeight, lens }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

/** 向きを直した写真を描く。撮影情報は残らない */
export function drawUpright({ image, width, height }: Photo, turns: Turns): HTMLCanvasElement {
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)))
  const w = Math.floor(width * scale)
  const h = Math.floor(height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = turns % 2 === 0 ? w : h
  canvas.height = turns % 2 === 0 ? h : w
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('写真を描けませんでした')
  context.imageSmoothingQuality = 'high'
  context.translate(canvas.width / 2, canvas.height / 2)
  context.rotate((turns * Math.PI) / 2)
  context.drawImage(image, -w / 2, -h / 2, w, h)
  return canvas
}

export const readPixels = (canvas: HTMLCanvasElement) =>
  canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height).data
    .buffer as ArrayBuffer

export const toJpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('写真を保存できませんでした'))), 'image/jpeg', 0.92),
  )
