export function Ruby({ text, reading }: { text: string; reading: string }) {
  return (
    <ruby>
      {text}
      <rt>{reading}</rt>
    </ruby>
  )
}
