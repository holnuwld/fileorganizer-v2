export function normalizePathKey(filePath: string): string {
  let normalized = filePath.trim().replace(/\//g, '\\')
  if (/^[a-zA-Z]:$/.test(normalized)) {
    normalized += '\\'
  } else if (!/^[a-zA-Z]:\\$/.test(normalized)) {
    normalized = normalized.replace(/\\+$/, '')
  }
  return normalized.toLowerCase()
}
