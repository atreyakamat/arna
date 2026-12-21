/** Hands a text file to the browser as a download. */
export function downloadText(name: string, text: string, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.style.display = 'none'
  document.body.appendChild(a) // some browsers ignore a click on a link that is not on the page
  a.click()
  a.remove()
  // revoking at once can cancel the download in some browsers, so wait a moment
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** A CSV file Excel opens correctly: UTF-8 with a byte-order mark (so names in any script show properly). */
export const downloadCsv = (name: string, csv: string) => downloadText(name, `\uFEFF${csv}`, 'text/csv;charset=utf-8')

/** Reads a chosen file as text (for the import boxes). */
export const readFileText = (file: File): Promise<string> => file.text()

/** A binary file (for example an .xlsx) handed to the browser as a download. */
export function downloadBytes(name: string, bytes: Uint8Array, type: string) {
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  const url = URL.createObjectURL(new Blob([copy], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
