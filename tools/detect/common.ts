import { createRequire } from 'node:module'
import sharp from 'sharp'
import type { Cv, InputImage } from '../../src/detection/candidates'

/** Node で OpenCV.js を読み込む */
export async function loadCv(): Promise<Cv> {
  return await createRequire(import.meta.url)('@techstark/opencv-js')
}

/** 写真の向きの情報（EXIF）を反映して読み込む */
export async function readImage(path: string): Promise<InputImage> {
  const { data, info } = await sharp(path).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}
