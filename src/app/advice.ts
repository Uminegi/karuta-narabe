import type { FailureReason } from '../detection/detect'

export interface Advice {
  title: string
  hint: string
}

/** 撮り直しのとき、次にどうすればよいか */
export const RETAKE_ADVICE: Record<FailureReason, Advice> = {
  tooTilted: {
    title: 'もう少し 真上から とってね',
    hint: 'スマホの うらがわを、ゆかに まっすぐ 向けてね。',
  },
  shapeMismatch: {
    title: 'もう少し 真上から とってね',
    hint: 'たいらな ゆかで、スマホを 動かさずに とってみよう。',
  },
  countMismatch: {
    title: 'ふだが 23まい 見つからなかったよ',
    hint: 'ふだが 重なったり、写真から はみ出したり していないかな？',
  },
  rowsNotFound: {
    title: 'ふだの ならびが 見つからなかったよ',
    hint: '自分の ふだが 下に なるように、ぜんぶ 入れて とってね。',
  },
  noCards: {
    title: 'ふだが 見つからなかったよ',
    hint: 'ふだが ぜんぶ 入るように、明るいところで とってね。',
  },
}

export const CANNOT_OPEN: Advice = {
  title: 'この写真は ひらけなかったよ',
  hint: '「写真をとる」で とってみてね。',
}

export const BROKEN: Advice = {
  title: 'うまく しらべられなかったよ',
  hint: 'インターネットに つながっているか 見て、もう一度 ためしてね。',
}
