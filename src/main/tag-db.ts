import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  FileEntry,
  Workspace,
  TagType,
  Tag,
  TagSlotPreset,
  VideoBookmark,
  TempTrashItem,
  IndexedFileEntry,
  IndexResult,
  EmptyTrashResult,
  CustomThumbnailEntry,
  TagDatabaseState
} from '../preload/types'

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
  '.ico',
  '.avif',
  '.tiff',
  '.tif',
  '.heic',
  '.heif'
])

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.webm',
  '.mkv',
  '.mov',
  '.avi',
  '.wmv',
  '.m4v',
  '.flv',
  '.mpg',
  '.mpeg',
  '.m4p',
  '.3gp',
  '.ogv',
  '.ts'
])

const EXCLUDED_FOLDERS = new Set([
  'system volume information',
  '$recycle.bin',
  'recovery',
  'perflogs',
  'msocache',
  'config.msi'
])

function getFileType(filePath: string): 'image' | 'video' | 'other' {
  const ext = path.extname(filePath).toLowerCase()
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  return 'other'
}

export function normalizePathKey(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function createEmptySlots(): Record<number, string | null> {
  const slots: Record<number, string | null> = {}
  for (let i = 1; i <= 18; i++) {
    slots[i] = null
  }
  return slots
}

const DEFAULT_TAG_TYPES: TagType[] = [
  { id: 'type-place', name: '장소', color: '#3b82f6', order: 0 },
  { id: 'type-time', name: '시간', color: '#10b981', order: 1 },
  { id: 'type-general', name: '기타', color: '#a855f7', order: 2 }
]

function createDefaultDb(): TagDatabaseState {
  return {
    workspaces: [],
    activeWorkspaceId: null,
    tagTypes: DEFAULT_TAG_TYPES.map((t) => ({ ...t })),
    tags: [],
    fileTags: {},
    knownFiles: {},
    tagSlots: createEmptySlots(),
    tagSlotPresets: [],
    bookmarks: {},
    tempTrash: [],
    indexedFiles: {},
    customThumbnails: {}
  }
}

export class TagDbService {
  private dbPath: string = ''
  private cache: TagDatabaseState | null = null

  public setDbPath(customPath: string): void {
    this.dbPath = customPath
    this.cache = null
  }

  private getDbPath(): string {
    if (!this.dbPath) {
      let userData = ''
      try {
        if (app && typeof app.getPath === 'function') {
          userData = app.getPath('userData')
        }
      } catch {
        // App not available outside Electron
      }
      if (!userData) {
        userData = process.env.APPDATA || process.cwd()
      }
      this.dbPath = path.join(userData, 'fast-media-organizer-v2-db.json')
    }
    return this.dbPath
  }

  public loadDb(): TagDatabaseState {
    if (this.cache) {
      return this.cache
    }

    const filePath = this.getDbPath()
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf-8')
        const parsed = JSON.parse(raw)
        const base = createDefaultDb()
        this.cache = {
          workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces : [],
          activeWorkspaceId:
            typeof parsed.activeWorkspaceId === 'string' ? parsed.activeWorkspaceId : null,
          tagTypes:
            Array.isArray(parsed.tagTypes) && parsed.tagTypes.length > 0
              ? parsed.tagTypes
              : base.tagTypes,
          tags: Array.isArray(parsed.tags) ? parsed.tags : [],
          fileTags: parsed.fileTags && typeof parsed.fileTags === 'object' ? parsed.fileTags : {},
          knownFiles:
            parsed.knownFiles && typeof parsed.knownFiles === 'object' ? parsed.knownFiles : {},
          tagSlots: {
            ...createEmptySlots(),
            ...(parsed.tagSlots && typeof parsed.tagSlots === 'object' ? parsed.tagSlots : {})
          },
          tagSlotPresets: Array.isArray(parsed.tagSlotPresets) ? parsed.tagSlotPresets : [],
          bookmarks:
            parsed.bookmarks && typeof parsed.bookmarks === 'object' ? parsed.bookmarks : {},
          tempTrash: Array.isArray(parsed.tempTrash) ? parsed.tempTrash : [],
          indexedFiles:
            parsed.indexedFiles && typeof parsed.indexedFiles === 'object'
              ? parsed.indexedFiles
              : {},
          customThumbnails:
            parsed.customThumbnails && typeof parsed.customThumbnails === 'object'
              ? parsed.customThumbnails
              : {}
        }
        return this.cache
      }
    } catch (err) {
      console.warn('[tag-db] Failed to read db file, falling back to defaults:', err)
    }

    this.cache = createDefaultDb()
    this.saveDb(this.cache)
    return this.cache
  }

  public saveDb(state: TagDatabaseState): boolean {
    this.cache = state
    const filePath = this.getDbPath()
    const tmpPath = `${filePath}.tmp`

    try {
      const dir = path.dirname(filePath)
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true })
      }
      fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf-8')
      fs.renameSync(tmpPath, filePath)
      return true
    } catch (err) {
      console.error('[tag-db] Failed to save db atomically:', err)
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath)
        }
      } catch {
        // ignore cleanup error
      }
      return false
    }
  }

  public getState(): TagDatabaseState {
    return this.loadDb()
  }

  // --- Workspaces ---
  private normalizeFolders(folders: string[]): string[] {
    const seen = new Set<string>()
    const result: string[] = []
    for (const f of folders) {
      const trimmed = f.trim()
      if (!trimmed) continue
      const resolved = path.resolve(trimmed)
      const key = normalizePathKey(resolved)
      if (!seen.has(key)) {
        seen.add(key)
        result.push(resolved)
      }
    }
    return result
  }

  public createWorkspace(name: string, folders: string[]): Workspace {
    const db = this.loadDb()
    const workspace: Workspace = {
      id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || '새 워크스페이스',
      folders: this.normalizeFolders(folders),
      createdAt: Date.now()
    }
    const workspaces = [...db.workspaces, workspace]
    const activeWorkspaceId = db.activeWorkspaceId || workspace.id
    this.saveDb({
      ...db,
      workspaces,
      activeWorkspaceId
    })
    return workspace
  }

  public updateWorkspace(
    id: string,
    patch: { name?: string; folders?: string[] }
  ): Workspace | null {
    const db = this.loadDb()
    const existing = db.workspaces.find((w) => w.id === id)
    if (!existing) return null

    const updated: Workspace = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name.trim() || existing.name } : {}),
      ...(patch.folders !== undefined ? { folders: this.normalizeFolders(patch.folders) } : {})
    }

    this.saveDb({
      ...db,
      workspaces: db.workspaces.map((w) => (w.id === id ? updated : w))
    })
    return updated
  }

  public deleteWorkspace(id: string): boolean {
    const db = this.loadDb()
    const filtered = db.workspaces.filter((w) => w.id !== id)
    if (filtered.length === db.workspaces.length) return false

    const nextIndexed = { ...db.indexedFiles }
    delete nextIndexed[id]

    const nextActive =
      db.activeWorkspaceId === id ? (filtered.length > 0 ? filtered[0].id : null) : db.activeWorkspaceId

    this.saveDb({
      ...db,
      workspaces: filtered,
      activeWorkspaceId: nextActive,
      indexedFiles: nextIndexed
    })
    return true
  }

  public setActiveWorkspace(id: string | null): boolean {
    const db = this.loadDb()
    if (id !== null && !db.workspaces.some((w) => w.id === id)) {
      return false
    }
    this.saveDb({
      ...db,
      activeWorkspaceId: id
    })
    return true
  }

  // --- Recursive File Indexer ---
  public async reindexWorkspace(workspaceId: string): Promise<IndexResult> {
    const started = Date.now()
    const db = this.loadDb()
    const workspace = db.workspaces.find((w) => w.id === workspaceId)
    if (!workspace) {
      return {
        workspaceId,
        totalFiles: 0,
        addedCount: 0,
        removedCount: 0,
        durationMs: Date.now() - started,
        indexedAt: Date.now()
      }
    }

    const seen = new Set<string>()
    const collected: IndexedFileEntry[] = []

    const walkDir = async (dirPath: string, rootFolder: string): Promise<void> => {
      let dirents: fs.Dirent[]
      try {
        dirents = await fs.promises.readdir(dirPath, { withFileTypes: true })
      } catch {
        return
      }

      for (const dirent of dirents) {
        const nameLower = dirent.name.toLowerCase()
        const fullPath = path.join(dirPath, dirent.name)

        if (dirent.isDirectory()) {
          if (
            dirent.name.startsWith('$') ||
            dirent.name.startsWith('.') ||
            EXCLUDED_FOLDERS.has(nameLower)
          ) {
            continue
          }
          await walkDir(fullPath, rootFolder)
        } else {
          if (dirent.name.startsWith('$') || EXCLUDED_FOLDERS.has(nameLower)) {
            continue
          }
          const key = normalizePathKey(fullPath)
          if (seen.has(key)) continue
          seen.add(key)

          let size = 0
          let mtime = 0
          try {
            const stat = await fs.promises.stat(fullPath)
            size = stat.size
            mtime = stat.mtimeMs
          } catch {
            // proceed with defaults if stat fails
          }

          const ext = path.extname(dirent.name).replace(/^\./, '').toLowerCase()
          collected.push({
            name: dirent.name,
            path: fullPath,
            isDirectory: false,
            size,
            mtime,
            extension: ext,
            type: getFileType(fullPath),
            workspaceFolder: rootFolder
          })
        }
      }
    }

    for (const folder of workspace.folders) {
      if (fs.existsSync(folder)) {
        await walkDir(folder, folder)
      }
    }

    const prevFiles = db.indexedFiles[workspaceId] || []
    const prevKeys = new Set(prevFiles.map((f) => normalizePathKey(f.path)))
    const nextKeys = new Set(collected.map((f) => normalizePathKey(f.path)))

    let addedCount = 0
    for (const k of nextKeys) {
      if (!prevKeys.has(k)) addedCount++
    }
    let removedCount = 0
    for (const k of prevKeys) {
      if (!nextKeys.has(k)) removedCount++
    }

    const indexedAt = Date.now()
    const freshDb = this.loadDb()
    this.saveDb({
      ...freshDb,
      workspaces: freshDb.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, lastIndexedAt: indexedAt } : w
      ),
      indexedFiles: {
        ...freshDb.indexedFiles,
        [workspaceId]: collected
      }
    })

    return {
      workspaceId,
      totalFiles: collected.length,
      addedCount,
      removedCount,
      durationMs: Date.now() - started,
      indexedAt
    }
  }

  // --- Tag Types ---
  public createTagType(name: string, color: string): TagType {
    const db = this.loadDb()
    const maxOrder = db.tagTypes.reduce((m, t) => Math.max(m, t.order), -1)
    const tagType: TagType = {
      id: `type-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || '새 타입',
      color: color || '#3b82f6',
      order: maxOrder + 1
    }
    this.saveDb({
      ...db,
      tagTypes: [...db.tagTypes, tagType]
    })
    return tagType
  }

  public updateTagType(
    id: string,
    patch: { name?: string; color?: string; order?: number }
  ): TagType | null {
    const db = this.loadDb()
    const existing = db.tagTypes.find((t) => t.id === id)
    if (!existing) return null

    const updated: TagType = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name.trim() || existing.name } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
      ...(patch.order !== undefined ? { order: patch.order } : {})
    }
    this.saveDb({
      ...db,
      tagTypes: db.tagTypes.map((t) => (t.id === id ? updated : t))
    })
    return updated
  }

  public deleteTagType(id: string): boolean {
    const db = this.loadDb()
    if (!db.tagTypes.some((t) => t.id === id)) return false

    const removedTagIds = new Set(db.tags.filter((t) => t.typeId === id).map((t) => t.id))
    const nextTags = db.tags.filter((t) => t.typeId !== id)
    const nextFileTags: Record<string, string[]> = {}
    for (const [k, ids] of Object.entries(db.fileTags)) {
      const kept = ids.filter((tid) => !removedTagIds.has(tid))
      if (kept.length > 0) nextFileTags[k] = kept
    }
    const nextSlots: Record<number, string | null> = { ...db.tagSlots }
    for (const [slotId, tid] of Object.entries(nextSlots)) {
      if (tid && removedTagIds.has(tid)) {
        nextSlots[Number(slotId)] = null
      }
    }
    const nextPresets = db.tagSlotPresets.map((preset) => {
      const cleaned: Record<number, string | null> = {}
      for (const [slotId, tid] of Object.entries(preset.slots)) {
        cleaned[Number(slotId)] = tid && removedTagIds.has(tid) ? null : tid
      }
      return { ...preset, slots: cleaned }
    })
    const nextBookmarks: Record<string, VideoBookmark[]> = {}
    for (const [k, list] of Object.entries(db.bookmarks)) {
      nextBookmarks[k] = list.map((bm) =>
        bm.tagIds && bm.tagIds.length > 0
          ? { ...bm, tagIds: bm.tagIds.filter((tid) => !removedTagIds.has(tid)) }
          : bm
      )
    }

    this.saveDb({
      ...db,
      tagTypes: db.tagTypes.filter((t) => t.id !== id),
      tags: nextTags,
      fileTags: nextFileTags,
      tagSlots: nextSlots,
      tagSlotPresets: nextPresets,
      bookmarks: nextBookmarks
    })
    return true
  }

  // --- Tags ---
  public createTag(name: string, typeId: string, color?: string): Tag {
    const db = this.loadDb()
    const resolvedTypeId = db.tagTypes.some((t) => t.id === typeId)
      ? typeId
      : db.tagTypes[0]?.id || 'type-general'
    const tag: Tag = {
      id: `tag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || '새 태그',
      typeId: resolvedTypeId,
      ...(color ? { color } : {}),
      createdAt: Date.now()
    }
    this.saveDb({
      ...db,
      tags: [...db.tags, tag]
    })
    return tag
  }

  public updateTag(
    id: string,
    patch: { name?: string; typeId?: string; color?: string }
  ): Tag | null {
    const db = this.loadDb()
    const existing = db.tags.find((t) => t.id === id)
    if (!existing) return null

    const updated: Tag = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name.trim() || existing.name } : {}),
      ...(patch.typeId !== undefined ? { typeId: patch.typeId } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {})
    }
    this.saveDb({
      ...db,
      tags: db.tags.map((t) => (t.id === id ? updated : t))
    })
    return updated
  }

  public deleteTag(id: string): boolean {
    const db = this.loadDb()
    if (!db.tags.some((t) => t.id === id)) return false

    const nextFileTags: Record<string, string[]> = {}
    for (const [k, ids] of Object.entries(db.fileTags)) {
      const kept = ids.filter((tid) => tid !== id)
      if (kept.length > 0) nextFileTags[k] = kept
    }
    const nextSlots: Record<number, string | null> = { ...db.tagSlots }
    for (const [slotId, tid] of Object.entries(nextSlots)) {
      if (tid === id) nextSlots[Number(slotId)] = null
    }
    const nextPresets = db.tagSlotPresets.map((preset) => {
      const cleaned: Record<number, string | null> = {}
      for (const [slotId, tid] of Object.entries(preset.slots)) {
        cleaned[Number(slotId)] = tid === id ? null : tid
      }
      return { ...preset, slots: cleaned }
    })
    const nextBookmarks: Record<string, VideoBookmark[]> = {}
    for (const [k, list] of Object.entries(db.bookmarks)) {
      nextBookmarks[k] = list.map((bm) =>
        bm.tagIds && bm.tagIds.length > 0
          ? { ...bm, tagIds: bm.tagIds.filter((tid) => tid !== id) }
          : bm
      )
    }

    this.saveDb({
      ...db,
      tags: db.tags.filter((t) => t.id !== id),
      fileTags: nextFileTags,
      tagSlots: nextSlots,
      tagSlotPresets: nextPresets,
      bookmarks: nextBookmarks
    })
    return true
  }

  // --- File Tagging ---
  public applyTagToFiles(
    files: FileEntry[],
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ): { actionPerformed: 'add' | 'remove'; updatedPaths: string[] } {
    const db = this.loadDb()
    if (!files || files.length === 0) {
      return { actionPerformed: 'add', updatedPaths: [] }
    }

    const nextFileTags = { ...db.fileTags }
    const nextKnownFiles = { ...db.knownFiles }

    let effectiveAction: 'add' | 'remove'
    if (action === 'toggle') {
      const allHaveTag = files.every((f) => {
        const key = normalizePathKey(f.path)
        return (nextFileTags[key] || []).includes(tagId)
      })
      effectiveAction = allHaveTag ? 'remove' : 'add'
    } else {
      effectiveAction = action
    }

    const updatedPaths: string[] = []
    for (const file of files) {
      const key = normalizePathKey(file.path)
      nextKnownFiles[key] = file
      const current = nextFileTags[key] || []
      if (effectiveAction === 'add') {
        if (!current.includes(tagId)) {
          nextFileTags[key] = [...current, tagId]
          updatedPaths.push(file.path)
        }
      } else {
        if (current.includes(tagId)) {
          const filtered = current.filter((id) => id !== tagId)
          if (filtered.length > 0) {
            nextFileTags[key] = filtered
          } else {
            delete nextFileTags[key]
          }
          updatedPaths.push(file.path)
        }
      }
    }

    this.saveDb({
      ...db,
      fileTags: nextFileTags,
      knownFiles: nextKnownFiles
    })

    return { actionPerformed: effectiveAction, updatedPaths }
  }

  // --- Tag Slots & Presets ---
  public saveTagSlots(slots: Record<number, string | null>): Record<number, string | null> {
    const db = this.loadDb()
    const normalized = createEmptySlots()
    for (let i = 1; i <= 18; i++) {
      normalized[i] = slots[i] || null
    }
    this.saveDb({
      ...db,
      tagSlots: normalized
    })
    return normalized
  }

  public saveTagSlotPreset(name: string, slots: Record<number, string | null>): TagSlotPreset {
    const db = this.loadDb()
    const trimmed = name.trim() || '태그 프리셋'
    const normalizedSlots = createEmptySlots()
    for (let i = 1; i <= 18; i++) {
      normalizedSlots[i] = slots[i] || null
    }
    const preset: TagSlotPreset = {
      id: `tag-preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      createdAt: Date.now(),
      slots: normalizedSlots
    }
    const updated = [preset, ...db.tagSlotPresets.filter((p) => p.name !== trimmed)]
    this.saveDb({
      ...db,
      tagSlotPresets: updated
    })
    return preset
  }

  public deleteTagSlotPreset(id: string): boolean {
    const db = this.loadDb()
    const filtered = db.tagSlotPresets.filter((p) => p.id !== id)
    if (filtered.length === db.tagSlotPresets.length) return false
    this.saveDb({
      ...db,
      tagSlotPresets: filtered
    })
    return true
  }

  // --- Video Bookmarks ---
  public addBookmark(
    filePath: string,
    input: { startTime: number; endTime?: number; label?: string }
  ): VideoBookmark {
    const db = this.loadDb()
    const key = normalizePathKey(filePath)
    let startTime = Math.max(0, Number(input.startTime) || 0)
    let endTime =
      input.endTime !== undefined && !isNaN(Number(input.endTime))
        ? Math.max(0, Number(input.endTime))
        : undefined

    if (endTime !== undefined && endTime < startTime) {
      const tmp = startTime
      startTime = endTime
      endTime = tmp
    }

    const bookmark: VideoBookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startTime,
      ...(endTime !== undefined ? { endTime } : {}),
      ...(input.label?.trim() ? { label: input.label.trim() } : {}),
      createdAt: Date.now()
    }

    const existing = db.bookmarks[key] || []
    const nextList = [...existing, bookmark].sort((a, b) => a.startTime - b.startTime)

    this.saveDb({
      ...db,
      bookmarks: {
        ...db.bookmarks,
        [key]: nextList
      }
    })
    return bookmark
  }

  public updateBookmark(
    filePath: string,
    bookmarkId: string,
    patch: { startTime?: number; endTime?: number | null; label?: string }
  ): VideoBookmark | null {
    const db = this.loadDb()
    const key = normalizePathKey(filePath)
    const list = db.bookmarks[key]
    if (!list) return null

    const target = list.find((b) => b.id === bookmarkId)
    if (!target) return null

    let startTime =
      patch.startTime !== undefined ? Math.max(0, Number(patch.startTime) || 0) : target.startTime
    let endTime: number | undefined
    if (patch.endTime === null) {
      endTime = undefined
    } else if (patch.endTime !== undefined) {
      endTime = Math.max(0, Number(patch.endTime))
    } else {
      endTime = target.endTime
    }

    if (endTime !== undefined && endTime < startTime) {
      const tmp = startTime
      startTime = endTime
      endTime = tmp
    }

    const updated: VideoBookmark = {
      ...target,
      startTime,
      ...(endTime !== undefined ? { endTime } : {}),
      ...(patch.label !== undefined
        ? patch.label.trim()
          ? { label: patch.label.trim() }
          : {}
        : target.label
          ? { label: target.label }
          : {})
    }
    if (endTime === undefined) {
      delete updated.endTime
    }
    if (patch.label !== undefined && !patch.label.trim()) {
      delete updated.label
    }

    const nextList = list
      .map((b) => (b.id === bookmarkId ? updated : b))
      .sort((a, b) => a.startTime - b.startTime)

    this.saveDb({
      ...db,
      bookmarks: {
        ...db.bookmarks,
        [key]: nextList
      }
    })
    return updated
  }

  public deleteBookmark(filePath: string, bookmarkId: string): boolean {
    const db = this.loadDb()
    const key = normalizePathKey(filePath)
    const list = db.bookmarks[key]
    if (!list) return false

    const filtered = list.filter((b) => b.id !== bookmarkId)
    if (filtered.length === list.length) return false

    const nextBookmarks = { ...db.bookmarks }
    if (filtered.length > 0) {
      nextBookmarks[key] = filtered
    } else {
      delete nextBookmarks[key]
    }

    this.saveDb({
      ...db,
      bookmarks: nextBookmarks
    })
    return true
  }

  public clearBookmarksForFile(filePath: string): boolean {
    const db = this.loadDb()
    const key = normalizePathKey(filePath)
    if (!db.bookmarks[key]) return false

    const nextBookmarks = { ...db.bookmarks }
    delete nextBookmarks[key]
    this.saveDb({
      ...db,
      bookmarks: nextBookmarks
    })
    return true
  }

  public applyTagToBookmark(
    filePath: string,
    bookmarkId: string,
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ): { actionPerformed: 'add' | 'remove'; bookmark: VideoBookmark | null } {
    const db = this.loadDb()
    const key = normalizePathKey(filePath)
    const list = db.bookmarks[key]
    if (!list) return { actionPerformed: 'add', bookmark: null }

    const target = list.find((b) => b.id === bookmarkId)
    if (!target) return { actionPerformed: 'add', bookmark: null }

    const currentTags = target.tagIds || []
    const effectiveAction: 'add' | 'remove' =
      action === 'toggle' ? (currentTags.includes(tagId) ? 'remove' : 'add') : action

    const nextTagIds =
      effectiveAction === 'add'
        ? currentTags.includes(tagId)
          ? currentTags
          : [...currentTags, tagId]
        : currentTags.filter((id) => id !== tagId)

    const updatedBookmark: VideoBookmark = {
      ...target,
      tagIds: nextTagIds
    }
    if (nextTagIds.length === 0) {
      delete updatedBookmark.tagIds
    }

    this.saveDb({
      ...db,
      bookmarks: {
        ...db.bookmarks,
        [key]: list.map((b) => (b.id === bookmarkId ? updatedBookmark : b))
      }
    })
    return { actionPerformed: effectiveAction, bookmark: updatedBookmark }
  }

  // --- Custom Video Thumbnails ---
  public setCustomThumbnail(filePath: string, dataUrl: string): CustomThumbnailEntry | null {
    const match = /^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/.exec(dataUrl)
    if (!match) return null

    const db = this.loadDb()
    const key = normalizePathKey(filePath)
    const hash = crypto.createHash('sha1').update(key).digest('hex')
    const thumbDir = path.join(path.dirname(this.getDbPath()), 'custom-thumbnails')
    const thumbPath = path.join(thumbDir, `${hash}.jpg`)

    try {
      if (!fs.existsSync(thumbDir)) {
        fs.mkdirSync(thumbDir, { recursive: true })
      }
      const buffer = Buffer.from(match[1], 'base64')
      const tmpThumb = `${thumbPath}.tmp`
      fs.writeFileSync(tmpThumb, buffer)
      fs.renameSync(tmpThumb, thumbPath)

      const entry: CustomThumbnailEntry = {
        path: thumbPath,
        updatedAt: Date.now()
      }
      this.saveDb({
        ...db,
        customThumbnails: {
          ...db.customThumbnails,
          [key]: entry
        }
      })
      return entry
    } catch (err) {
      console.error('[tag-db] Failed to save custom thumbnail:', err)
      return null
    }
  }

  // --- Temporary Trash ---
  public moveToTempTrash(items: FileEntry[]): TempTrashItem[] {
    const db = this.loadDb()
    if (!items || items.length === 0) return db.tempTrash

    const existingKeys = new Set(db.tempTrash.map((t) => normalizePathKey(t.path)))
    const now = Date.now()
    const additions: TempTrashItem[] = []

    for (const item of items) {
      const key = normalizePathKey(item.path)
      if (!existingKeys.has(key)) {
        existingKeys.add(key)
        additions.push({
          ...item,
          deletedAt: now
        })
      }
    }

    if (additions.length === 0) return db.tempTrash

    const updatedTrash = [...additions, ...db.tempTrash]
    this.saveDb({
      ...db,
      tempTrash: updatedTrash
    })
    return updatedTrash
  }

  public restoreFromTempTrash(filePaths: string[]): TempTrashItem[] {
    const db = this.loadDb()
    const restoreKeys = new Set(filePaths.map((p) => normalizePathKey(p)))
    const updatedTrash = db.tempTrash.filter((t) => !restoreKeys.has(normalizePathKey(t.path)))
    this.saveDb({
      ...db,
      tempTrash: updatedTrash
    })
    return updatedTrash
  }

  public restoreAllTempTrash(): TempTrashItem[] {
    const db = this.loadDb()
    this.saveDb({
      ...db,
      tempTrash: []
    })
    return []
  }

  public async emptyTempTrash(): Promise<EmptyTrashResult> {
    const db = this.loadDb()
    let deletedCount = 0
    const failedItems: { path: string; error: string }[] = []
    const deletedKeys = new Set<string>()
    const remainingTrash: TempTrashItem[] = []

    for (const item of db.tempTrash) {
      const key = normalizePathKey(item.path)
      try {
        await fs.promises.rm(item.path, { recursive: true, force: true })
        deletedCount++
        deletedKeys.add(key)
      } catch (err: unknown) {
        const errno = err as NodeJS.ErrnoException
        if (errno && errno.code === 'ENOENT') {
          deletedCount++
          deletedKeys.add(key)
        } else {
          const message = err instanceof Error ? err.message : String(err)
          failedItems.push({ path: item.path, error: message })
          remainingTrash.push(item)
        }
      }
    }

    const nextFileTags = { ...db.fileTags }
    const nextKnownFiles = { ...db.knownFiles }
    const nextBookmarks = { ...db.bookmarks }
    const nextCustomThumbnails = { ...db.customThumbnails }
    for (const k of deletedKeys) {
      delete nextFileTags[k]
      delete nextKnownFiles[k]
      delete nextBookmarks[k]
      const thumbEntry = nextCustomThumbnails[k]
      if (thumbEntry) {
        try {
          if (fs.existsSync(thumbEntry.path)) {
            fs.unlinkSync(thumbEntry.path)
          }
        } catch {
          // ignore cleanup failure
        }
        delete nextCustomThumbnails[k]
      }
    }

    const nextIndexedFiles: Record<string, IndexedFileEntry[]> = {}
    for (const [wsId, list] of Object.entries(db.indexedFiles)) {
      nextIndexedFiles[wsId] = list.filter((entry) => !deletedKeys.has(normalizePathKey(entry.path)))
    }

    this.saveDb({
      ...db,
      tempTrash: remainingTrash,
      fileTags: nextFileTags,
      knownFiles: nextKnownFiles,
      bookmarks: nextBookmarks,
      indexedFiles: nextIndexedFiles,
      customThumbnails: nextCustomThumbnails
    })

    return { deletedCount, failedItems }
  }

  // --- Path Sync Helper ---
  public handleFilePathChanged(oldPath: string, newPath: string): void {
    const db = this.loadDb()
    const oldKey = normalizePathKey(oldPath)
    const newKey = normalizePathKey(newPath)
    if (oldKey === newKey) return

    let changed = false
    const nextFileTags = { ...db.fileTags }
    if (nextFileTags[oldKey]) {
      nextFileTags[newKey] = nextFileTags[oldKey]
      delete nextFileTags[oldKey]
      changed = true
    }

    const nextKnownFiles = { ...db.knownFiles }
    if (nextKnownFiles[oldKey]) {
      const oldEntry = nextKnownFiles[oldKey]
      const newName = path.basename(newPath)
      const newExt = oldEntry.isDirectory
        ? ''
        : path.extname(newName).replace(/^\./, '').toLowerCase()
      nextKnownFiles[newKey] = {
        ...oldEntry,
        name: newName,
        path: newPath,
        extension: newExt
      }
      delete nextKnownFiles[oldKey]
      changed = true
    }

    const nextBookmarks = { ...db.bookmarks }
    if (nextBookmarks[oldKey]) {
      nextBookmarks[newKey] = nextBookmarks[oldKey]
      delete nextBookmarks[oldKey]
      changed = true
    }

    const nextCustomThumbnails = { ...db.customThumbnails }
    if (nextCustomThumbnails[oldKey]) {
      nextCustomThumbnails[newKey] = nextCustomThumbnails[oldKey]
      delete nextCustomThumbnails[oldKey]
      changed = true
    }

    const nextTempTrash = db.tempTrash.map((item) => {
      if (normalizePathKey(item.path) === oldKey) {
        changed = true
        return {
          ...item,
          name: path.basename(newPath),
          path: newPath
        }
      }
      return item
    })

    const nextIndexedFiles: Record<string, IndexedFileEntry[]> = {}
    for (const [wsId, list] of Object.entries(db.indexedFiles)) {
      nextIndexedFiles[wsId] = list.map((entry) => {
        if (normalizePathKey(entry.path) === oldKey) {
          changed = true
          const newName = path.basename(newPath)
          return {
            ...entry,
            name: newName,
            path: newPath,
            extension: path.extname(newName).replace(/^\./, '').toLowerCase()
          }
        }
        return entry
      })
    }

    if (changed) {
      this.saveDb({
        ...db,
        fileTags: nextFileTags,
        knownFiles: nextKnownFiles,
        bookmarks: nextBookmarks,
        tempTrash: nextTempTrash,
        indexedFiles: nextIndexedFiles,
        customThumbnails: nextCustomThumbnails
      })
    }
  }
}

export const tagDbService = new TagDbService()
