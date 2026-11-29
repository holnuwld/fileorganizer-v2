export function normalizePathKey(filePath: string): string {
  const trimmed = filePath.trim()
  const isUnc = trimmed.startsWith('\\\\') || trimmed.startsWith('//')
  let normalized = trimmed.replace(/[\\/]+/g, '\\')
  if (isUnc && !normalized.startsWith('\\\\')) {
    normalized = '\\' + normalized
  }
  if (/^[a-zA-Z]:$/.test(normalized)) {
    normalized += '\\'
  } else if (!/^[a-zA-Z]:\\$/.test(normalized)) {
    normalized = normalized.replace(/\\+$/, '')
  }
  return normalized.toLowerCase()
}
