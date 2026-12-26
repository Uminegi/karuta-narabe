/** レンズの補正に役立つ撮影情報。写真になければ null */
export interface LensInfo {
  /** 機種名 */
  camera: string | null
  /** 焦点距離（mm） */
  focalLengthMm: number | null
  /** 35mm判に換算した焦点距離（mm） */
  focalLength35mm: number | null
}

const NOTHING: LensInfo = { camera: null, focalLengthMm: null, focalLength35mm: null }

// EXIF の項目の番号。撮影場所（0x8825）と日時（0x0132、0x9003 など）は、読みもしない
const MAKE = 0x010f
const MODEL = 0x0110
const EXIF_PART = 0x8769
const FOCAL_LENGTH = 0x920a
const FOCAL_LENGTH_35MM = 0xa405

/** 写真のファイルから、レンズの補正に役立つ情報だけを取り出す */
export function readLensInfo(file: ArrayBuffer): LensInfo {
  try {
    const start = findExif(new Uint8Array(file))
    return start === null ? NOTHING : parse(new DataView(file, start))
  } catch {
    return NOTHING // 途中で切れているなど、読めない形のとき
  }
}

/** 「Exif」の印のあとの、データの始まる位置。JPEG でも HEIC でも同じ印が付く */
function findExif(bytes: Uint8Array): number | null {
  const mark = [0x45, 0x78, 0x69, 0x66, 0, 0]
  for (let at = bytes.indexOf(mark[0]!); at >= 0; at = bytes.indexOf(mark[0]!, at + 1)) {
    if (!mark.every((value, i) => bytes[at + i] === value)) continue
    const order = bytes[at + 6]
    if ((order === 0x49 || order === 0x4d) && bytes[at + 7] === order) return at + 6
  }
  return null
}

function parse(view: DataView): LensInfo {
  const little = view.getUint8(0) === 0x49
  const u16 = (at: number) => view.getUint16(at, little)
  const u32 = (at: number) => view.getUint32(at, little)
  const entries = (start: number) =>
    new Map(Array.from({ length: u16(start) }, (_, i) => [u16(start + 2 + i * 12), start + 2 + i * 12]))
  const text = (entry: number | undefined) => {
    if (entry === undefined) return ''
    const length = u32(entry + 4)
    const at = length > 4 ? u32(entry + 8) : entry + 8
    return Array.from({ length }, (_, i) => String.fromCharCode(view.getUint8(at + i)))
      .join('')
      .replace(/\0.*$/s, '')
      .trim()
  }
  const positive = (value: number) => (Number.isFinite(value) && value > 0 ? value : null)

  const main = entries(u32(4))
  const exifEntry = main.get(EXIF_PART)
  const exif = exifEntry === undefined ? new Map<number, number>() : entries(u32(exifEntry + 8))
  const focal = exif.get(FOCAL_LENGTH)
  const focal35 = exif.get(FOCAL_LENGTH_35MM)
  const make = text(main.get(MAKE))
  const model = text(main.get(MODEL))
  return {
    camera: (model.startsWith(make) ? model : `${make} ${model}`).trim() || null,
    focalLengthMm: focal === undefined ? null : positive(u32(u32(focal + 8)) / u32(u32(focal + 8) + 4)),
    focalLength35mm: focal35 === undefined ? null : positive(u16(focal35 + 8)),
  }
}
