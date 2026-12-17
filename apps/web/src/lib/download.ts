/** Hands a text file to the browser as a download. */
export function downloadText(name: string, text: string, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

/** Reads a chosen file as text (for the import boxes). */
export const readFileText = (file: File): Promise<string> => file.text()
