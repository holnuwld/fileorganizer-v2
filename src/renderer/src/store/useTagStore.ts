import { create } from 'zustand'
import {
  FileEntry,
  Workspace,
  TagType,
  Tag,
  TagSlotPreset,
  VideoBookmark,
  IndexedFileEntry,
  TagDatabaseState,
  IndexResult,
  EmptyTrashResult
} from '../types'
import { useExplorerStore, registerExplorerTagHooks } from './useExplorerStore'
import { useSettingsStore } from './useSettingsStore'
import { normalizePathKey } from '../utils/pathKey'

export { normalizePathKey }

function createEmptyTagSlots(): Record<number, string | null> {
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

export interface HighlightedTagSlot {
  slotId: number
  action: 'add' | 'remove'
  tagName: string
  timestamp: number
}

export interface ToastMessage {
  id: number
  text: string
  undoTrashPaths?: string[]
}

interface TagStoreState extends TagDatabaseState {
  selectedTagIds: Set<string>
  viewingTrash: boolean
  isIndexing: boolean
  isWorkspaceModalOpen: boolean
  isEmptyTrashModalOpen: boolean
  highlightedTagSlot: HighlightedTagSlot | null
  highlightTimer: ReturnType<typeof setTimeout> | null
  toast: ToastMessage | null
  toastTimer: ReturnType<typeof setTimeout> | null

  // Lifecycle & UI helpers
  loadTagDb: () => Promise<void>
  showToast: (text: string, undoTrashPaths?: string[]) => void
  dismissToast: () => void
  setWorkspaceModalOpen: (open: boolean) => void
  setEmptyTrashModalOpen: (open: boolean) => void

  // Workspaces & Indexing
  createWorkspace: (name: string, folders: string[]) => Promise<Workspace | null>
  updateWorkspace: (
    id: string,
    patch: { name?: string; folders?: string[] }
  ) => Promise<Workspace | null>
  deleteWorkspace: (id: string) => Promise<boolean>
  setActiveWorkspace: (id: string | null) => Promise<boolean>
  reindexWorkspace: (workspaceId: string) => Promise<IndexResult | null>
  reindexActiveWorkspace: () => Promise<IndexResult | null>

  // Tag Types
  createTagType: (name: string, color: string) => Promise<TagType | null>
  updateTagType: (
    id: string,
    patch: { name?: string; color?: string; order?: number }
  ) => Promise<TagType | null>
  deleteTagType: (id: string) => Promise<boolean>

  // Tags
  createTag: (name: string, typeId: string, color?: string) => Promise<Tag | null>
  updateTag: (
    id: string,
    patch: { name?: string; typeId?: string; color?: string }
  ) => Promise<Tag | null>
  deleteTag: (id: string) => Promise<boolean>

  // Filtering & Virtual Views
  toggleTagFilter: (tagId: string) => void
  clearTagFilters: () => void
  clearFiltersSilently: () => void
  setViewingTrash: (viewing: boolean) => void
  syncExplorerWithTagView: (preserveSelectionPath?: string) => void
  getActiveFilePool: () => FileEntry[]
  computeFilteredFiles: () => FileEntry[]
  getTagFileCounts: () => Record<string, number>
  getTagsForFile: (filePath: string) => Tag[]

  // Tag Slots & Presets
  setTagSlot: (slotId: number, tagId: string | null) => Promise<void>
  removeTagSlot: (slotId: number) => Promise<void>
  applyTagToFiles: (
    files: FileEntry[],
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ) => Promise<'add' | 'remove' | null>
  applyTagSlotToSelectedFiles: (slotId: number, advanceAfter?: boolean) => Promise<void>
  setHighlightedTagSlot: (slotId: number, action: 'add' | 'remove', tagName: string) => void
  saveTagSlotPreset: (name: string) => Promise<boolean>
  applyTagSlotPreset: (preset: TagSlotPreset) => Promise<void>
  deleteTagSlotPreset: (id: string) => Promise<void>

  // Video Bookmarks
  addBookmark: (
    filePath: string,
    input: { startTime: number; endTime?: number; label?: string }
  ) => Promise<VideoBookmark | null>
  updateBookmark: (
    filePath: string,
    bookmarkId: string,
    patch: { startTime?: number; endTime?: number | null; label?: string }
  ) => Promise<VideoBookmark | null>
  deleteBookmark: (filePath: string, bookmarkId: string) => Promise<boolean>
  getBookmarksForFile: (filePath: string) => VideoBookmark[]

  // Temporary Trash
  moveFilesToTempTrash: (files: FileEntry[]) => Promise<void>
  restoreFromTempTrash: (filePaths: string[]) => Promise<void>
  restoreAllTempTrash: () => Promise<void>
  emptyTempTrash: () => Promise<EmptyTrashResult | null>
}

export const useTagStore = create<TagStoreState>((set, get) => ({
  workspaces: [],
  activeWorkspaceId: null,
  tagTypes: DEFAULT_TAG_TYPES,
  tags: [],
  fileTags: {},
  knownFiles: {},
  tagSlots: createEmptyTagSlots(),
  tagSlotPresets: [],
  bookmarks: {},
  tempTrash: [],
  indexedFiles: {},

  selectedTagIds: new Set<string>(),
  viewingTrash: false,
  isIndexing: false,
  isWorkspaceModalOpen: false,
  isEmptyTrashModalOpen: false,
  highlightedTagSlot: null,
  highlightTimer: null,
  toast: null,
  toastTimer: null,

  showToast: (text: string, undoTrashPaths?: string[]) => {
    const prevTimer = get().toastTimer
    if (prevTimer) clearTimeout(prevTimer)
    const id = Date.now()
    const timer = setTimeout(() => {
      if (get().toast?.id === id) {
        set({ toast: null, toastTimer: null })
      }
    }, 4500)
    set({ toast: { id, text, undoTrashPaths }, toastTimer: timer })
  },

  dismissToast: () => {
    const prevTimer = get().toastTimer
    if (prevTimer) clearTimeout(prevTimer)
    set({ toast: null, toastTimer: null })
  },

  setWorkspaceModalOpen: (open: boolean) => set({ isWorkspaceModalOpen: open }),
  setEmptyTrashModalOpen: (open: boolean) => set({ isEmptyTrashModalOpen: open }),

  loadTagDb: async () => {
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.getTagDbState) {
        const state = await window.electronAPI.getTagDbState()
        if (state) {
          set({
            workspaces: state.workspaces || [],
            activeWorkspaceId: state.activeWorkspaceId || null,
            tagTypes:
              state.tagTypes && state.tagTypes.length > 0 ? state.tagTypes : DEFAULT_TAG_TYPES,
            tags: state.tags || [],
            fileTags: state.fileTags || {},
            knownFiles: state.knownFiles || {},
            tagSlots: { ...createEmptyTagSlots(), ...(state.tagSlots || {}) },
            tagSlotPresets: state.tagSlotPresets || [],
            bookmarks: state.bookmarks || {},
            tempTrash: state.tempTrash || [],
            indexedFiles: state.indexedFiles || {}
          })
        }
      }
    } catch (e) {
      console.error('Failed to load tag database:', e)
    }
  },

  // --- Workspaces & Indexing ---
  createWorkspace: async (name: string, folders: string[]) => {
    if (typeof window === 'undefined' || !window.electronAPI?.createWorkspace) return null
    const ws = await window.electronAPI.createWorkspace(name, folders)
    await get().loadTagDb()
    if (ws && folders.length > 0) {
      await get().reindexWorkspace(ws.id)
    }
    return ws
  },

  updateWorkspace: async (id: string, patch: { name?: string; folders?: string[] }) => {
    if (typeof window === 'undefined' || !window.electronAPI?.updateWorkspace) return null
    const ws = await window.electronAPI.updateWorkspace(id, patch)
    await get().loadTagDb()
    if (ws && patch.folders !== undefined) {
      await get().reindexWorkspace(ws.id)
    }
    return ws
  },

  deleteWorkspace: async (id: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.deleteWorkspace) return false
    const ok = await window.electronAPI.deleteWorkspace(id)
    await get().loadTagDb()
    if (get().selectedTagIds.size > 0 && !get().viewingTrash) {
      get().syncExplorerWithTagView()
    }
    return ok
  },

  setActiveWorkspace: async (id: string | null) => {
    if (typeof window === 'undefined' || !window.electronAPI?.setActiveWorkspace) return false
    const ok = await window.electronAPI.setActiveWorkspace(id)
    await get().loadTagDb()
    if (get().selectedTagIds.size > 0 && !get().viewingTrash) {
      get().syncExplorerWithTagView()
    }
    return ok
  },

  reindexWorkspace: async (workspaceId: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.reindexWorkspace) return null
    set({ isIndexing: true })
    try {
      const res = await window.electronAPI.reindexWorkspace(workspaceId)
      await get().loadTagDb()
      if (get().selectedTagIds.size > 0 && !get().viewingTrash) {
        get().syncExplorerWithTagView()
      }
      get().showToast(
        `색인 완료: 총 ${res.totalFiles}개 파일 (${res.durationMs}ms)`
      )
      return res
    } catch (err) {
      console.error('Reindex failed:', err)
      get().showToast('파일 색인에 실패했습니다.')
      return null
    } finally {
      set({ isIndexing: false })
    }
  },

  reindexActiveWorkspace: async () => {
    const { activeWorkspaceId, workspaces, reindexWorkspace, setWorkspaceModalOpen, showToast } =
      get()
    const targetId = activeWorkspaceId || workspaces[0]?.id
    if (!targetId) {
      showToast('먼저 워크스페이스를 지정해주세요.')
      setWorkspaceModalOpen(true)
      return null
    }
    return await reindexWorkspace(targetId)
  },

  // --- Tag Types ---
  createTagType: async (name: string, color: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.createTagType) return null
    const created = await window.electronAPI.createTagType(name, color)
    await get().loadTagDb()
    return created
  },

  updateTagType: async (id: string, patch: { name?: string; color?: string; order?: number }) => {
    if (typeof window === 'undefined' || !window.electronAPI?.updateTagType) return null
    const updated = await window.electronAPI.updateTagType(id, patch)
    await get().loadTagDb()
    return updated
  },

  deleteTagType: async (id: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.deleteTagType) return false
    const removedTagIds = new Set(
      get()
        .tags.filter((t) => t.typeId === id)
        .map((t) => t.id)
    )
    const ok = await window.electronAPI.deleteTagType(id)
    if (ok) {
      const nextSelected = new Set(
        Array.from(get().selectedTagIds).filter((tid) => !removedTagIds.has(tid))
      )
      set({ selectedTagIds: nextSelected })
      await get().loadTagDb()
      if (!get().viewingTrash && useExplorerStore.getState().viewSource === 'tags') {
        if (nextSelected.size > 0) {
          get().syncExplorerWithTagView()
        } else {
          await useExplorerStore.getState().exitVirtualViewAndReloadFolder()
        }
      }
    }
    return ok
  },

  // --- Tags ---
  createTag: async (name: string, typeId: string, color?: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.createTag) return null
    const created = await window.electronAPI.createTag(name, typeId, color)
    await get().loadTagDb()
    return created
  },

  updateTag: async (id: string, patch: { name?: string; typeId?: string; color?: string }) => {
    if (typeof window === 'undefined' || !window.electronAPI?.updateTag) return null
    const updated = await window.electronAPI.updateTag(id, patch)
    await get().loadTagDb()
    return updated
  },

  deleteTag: async (id: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.deleteTag) return false
    const ok = await window.electronAPI.deleteTag(id)
    if (ok) {
      const nextSelected = new Set(get().selectedTagIds)
      nextSelected.delete(id)
      set({ selectedTagIds: nextSelected })
      await get().loadTagDb()
      if (!get().viewingTrash && useExplorerStore.getState().viewSource === 'tags') {
        if (nextSelected.size > 0) {
          get().syncExplorerWithTagView()
        } else {
          await useExplorerStore.getState().exitVirtualViewAndReloadFolder()
        }
      }
    }
    return ok
  },

  // --- Filtering & Virtual Views ---
  toggleTagFilter: (tagId: string) => {
    const next = new Set(get().selectedTagIds)
    if (next.has(tagId)) {
      next.delete(tagId)
    } else {
      next.add(tagId)
    }
    set({ selectedTagIds: next, viewingTrash: false })

    if (next.size > 0) {
      get().syncExplorerWithTagView()
    } else {
      useExplorerStore.getState().exitVirtualViewAndReloadFolder()
    }
  },

  clearTagFilters: () => {
    set({ selectedTagIds: new Set(), viewingTrash: false })
    useExplorerStore.getState().exitVirtualViewAndReloadFolder()
  },

  clearFiltersSilently: () => {
    if (get().selectedTagIds.size > 0 || get().viewingTrash) {
      set({ selectedTagIds: new Set(), viewingTrash: false })
    }
  },

  setViewingTrash: (viewing: boolean) => {
    if (viewing) {
      set({ viewingTrash: true })
      const trashFiles: FileEntry[] = get().tempTrash.map((item) => ({
        name: item.name,
        path: item.path,
        isDirectory: item.isDirectory,
        size: item.size,
        mtime: item.mtime,
        extension: item.extension,
        type: item.type
      }))
      useExplorerStore.getState().setVirtualFileList(trashFiles, 'trash')
    } else {
      set({ viewingTrash: false })
      if (get().selectedTagIds.size > 0) {
        get().syncExplorerWithTagView()
      } else {
        useExplorerStore.getState().exitVirtualViewAndReloadFolder()
      }
    }
  },

  getActiveFilePool: () => {
    const { activeWorkspaceId, workspaces, indexedFiles, knownFiles, tempTrash } = get()
    const trashedKeys = new Set(tempTrash.map((t) => normalizePathKey(t.path)))
    const map = new Map<string, FileEntry>()

    const activeWs = activeWorkspaceId
      ? workspaces.find((w) => w.id === activeWorkspaceId)
      : undefined

    if (activeWs) {
      const indexed: IndexedFileEntry[] = indexedFiles[activeWs.id] || []
      for (const entry of indexed) {
        const key = normalizePathKey(entry.path)
        if (!trashedKeys.has(key)) {
          map.set(key, entry)
        }
      }
      const wsFolderKeys = activeWs.folders.map((f) => normalizePathKey(f))
      for (const [key, entry] of Object.entries(knownFiles)) {
        if (trashedKeys.has(key) || map.has(key)) continue
        const inWs = wsFolderKeys.some(
          (wf) => key === wf || key.startsWith(wf.endsWith('\\') ? wf : `${wf}\\`)
        )
        if (inWs || indexed.length === 0) {
          map.set(key, entry)
        }
      }
    } else {
      for (const [key, entry] of Object.entries(knownFiles)) {
        if (!trashedKeys.has(key)) {
          map.set(key, entry)
        }
      }
    }

    return Array.from(map.values())
  },

  computeFilteredFiles: () => {
    const { selectedTagIds, tags, fileTags } = get()
    if (selectedTagIds.size === 0) return []

    const pool = get().getActiveFilePool()
    const filterLogic = useSettingsStore.getState().settings.tagFilterLogic || 'type-and-within-or'
    const tagById = new Map(tags.map((t) => [t.id, t]))

    if (filterLogic === 'all-and') {
      const required = Array.from(selectedTagIds)
      return pool.filter((file) => {
        const key = normalizePathKey(file.path)
        const fTags = fileTags[key] || []
        return required.every((tid) => fTags.includes(tid))
      })
    }

    // Group selectedTagIds by tag.typeId: AND across types, OR within the same type
    const groupsByType = new Map<string, Set<string>>()
    for (const tid of selectedTagIds) {
      const tag = tagById.get(tid)
      const typeId = tag?.typeId || 'type-general'
      let setForType = groupsByType.get(typeId)
      if (!setForType) {
        setForType = new Set()
        groupsByType.set(typeId, setForType)
      }
      setForType.add(tid)
    }

    return pool.filter((file) => {
      const key = normalizePathKey(file.path)
      const fTags = fileTags[key] || []
      if (fTags.length === 0) return false
      for (const typeTagSet of groupsByType.values()) {
        const hasMatchInType = fTags.some((tid) => typeTagSet.has(tid))
        if (!hasMatchInType) return false
      }
      return true
    })
  },

  syncExplorerWithTagView: (preserveSelectionPath?: string) => {
    const { viewingTrash, selectedTagIds } = get()
    if (viewingTrash) {
      const trashFiles: FileEntry[] = get().tempTrash.map((item) => ({
        name: item.name,
        path: item.path,
        isDirectory: item.isDirectory,
        size: item.size,
        mtime: item.mtime,
        extension: item.extension,
        type: item.type
      }))
      useExplorerStore.getState().setVirtualFileList(trashFiles, 'trash', preserveSelectionPath)
      return
    }
    if (selectedTagIds.size > 0) {
      const matched = get().computeFilteredFiles()
      useExplorerStore.getState().setVirtualFileList(matched, 'tags', preserveSelectionPath)
    }
  },

  getTagFileCounts: () => {
    const pool = get().getActiveFilePool()
    const { fileTags } = get()
    const counts: Record<string, number> = {}
    for (const file of pool) {
      const key = normalizePathKey(file.path)
      const tagIds = fileTags[key] || []
      for (const tid of tagIds) {
        counts[tid] = (counts[tid] || 0) + 1
      }
    }
    return counts
  },

  getTagsForFile: (filePath: string) => {
    const key = normalizePathKey(filePath)
    const ids = get().fileTags[key] || []
    if (ids.length === 0) return []
    const tagMap = new Map(get().tags.map((t) => [t.id, t]))
    const result: Tag[] = []
    for (const id of ids) {
      const tag = tagMap.get(id)
      if (tag) result.push(tag)
    }
    return result
  },

  // --- Tag Slots & Presets ---
  setTagSlot: async (slotId: number, tagId: string | null) => {
    const updated = {
      ...get().tagSlots,
      [slotId]: tagId
    }
    set({ tagSlots: updated })
    if (typeof window !== 'undefined' && window.electronAPI?.saveTagSlots) {
      await window.electronAPI.saveTagSlots(updated)
    }
  },

  removeTagSlot: async (slotId: number) => {
    await get().setTagSlot(slotId, null)
  },

  setHighlightedTagSlot: (slotId: number, action: 'add' | 'remove', tagName: string) => {
    const prev = get().highlightTimer
    if (prev) clearTimeout(prev)
    set({
      highlightedTagSlot: { slotId, action, tagName, timestamp: Date.now() },
      highlightTimer: setTimeout(() => {
        set({ highlightedTagSlot: null, highlightTimer: null })
      }, 1000)
    })
  },

  applyTagToFiles: async (
    files: FileEntry[],
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ) => {
    if (files.length === 0) return null
    if (typeof window !== 'undefined' && window.electronAPI?.applyTagToFiles) {
      const res = await window.electronAPI.applyTagToFiles(files, tagId, action)
      await get().loadTagDb()
      if (useExplorerStore.getState().viewSource === 'tags') {
        const currentSelected = useExplorerStore.getState().selectedFile?.path
        get().syncExplorerWithTagView(currentSelected)
      }
      return res.actionPerformed
    }
    return null
  },

  applyTagSlotToSelectedFiles: async (slotId: number, advanceAfter = false) => {
    const { tagSlots, tags, applyTagToFiles, setHighlightedTagSlot } = get()
    const tagId = tagSlots[slotId]
    if (!tagId) return

    const tag = tags.find((t) => t.id === tagId)
    if (!tag) return

    const explorer = useExplorerStore.getState()
    let targetFiles = explorer.files.filter((f) => explorer.selectedFilePaths.has(f.path))
    if (targetFiles.length === 0 && explorer.selectedFile) {
      targetFiles = [explorer.selectedFile]
    }
    if (targetFiles.length === 0) return

    const actionPerformed = await applyTagToFiles(
      targetFiles,
      tagId,
      advanceAfter ? 'add' : 'toggle'
    )
    if (actionPerformed) {
      setHighlightedTagSlot(slotId, actionPerformed, tag.name)
    }

    if (advanceAfter && explorer.files.length > 1) {
      explorer.nextFile()
    }
  },

  saveTagSlotPreset: async (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return false
    if (typeof window !== 'undefined' && window.electronAPI?.saveTagSlotPreset) {
      await window.electronAPI.saveTagSlotPreset(trimmed, get().tagSlots)
      await get().loadTagDb()
      get().showToast(`태그 프리셋 '${trimmed}' 저장 완료`)
      return true
    }
    return false
  },

  applyTagSlotPreset: async (preset: TagSlotPreset) => {
    const normalized = { ...createEmptyTagSlots(), ...(preset.slots || {}) }
    set({ tagSlots: normalized })
    if (typeof window !== 'undefined' && window.electronAPI?.saveTagSlots) {
      await window.electronAPI.saveTagSlots(normalized)
    }
    get().showToast(`태그 프리셋 '${preset.name}' 적용됨`)
  },

  deleteTagSlotPreset: async (id: string) => {
    if (typeof window !== 'undefined' && window.electronAPI?.deleteTagSlotPreset) {
      await window.electronAPI.deleteTagSlotPreset(id)
      await get().loadTagDb()
    }
  },

  // --- Video Bookmarks ---
  addBookmark: async (
    filePath: string,
    input: { startTime: number; endTime?: number; label?: string }
  ) => {
    if (typeof window === 'undefined' || !window.electronAPI?.addBookmark) return null
    const created = await window.electronAPI.addBookmark(filePath, input)
    await get().loadTagDb()
    return created
  },

  updateBookmark: async (
    filePath: string,
    bookmarkId: string,
    patch: { startTime?: number; endTime?: number | null; label?: string }
  ) => {
    if (typeof window === 'undefined' || !window.electronAPI?.updateBookmark) return null
    const updated = await window.electronAPI.updateBookmark(filePath, bookmarkId, patch)
    await get().loadTagDb()
    return updated
  },

  deleteBookmark: async (filePath: string, bookmarkId: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.deleteBookmark) return false
    const ok = await window.electronAPI.deleteBookmark(filePath, bookmarkId)
    await get().loadTagDb()
    return ok
  },

  getBookmarksForFile: (filePath: string) => {
    const key = normalizePathKey(filePath)
    return get().bookmarks[key] || []
  },

  // --- Temporary Trash ---
  moveFilesToTempTrash: async (files: FileEntry[]) => {
    if (!files || files.length === 0) return
    if (typeof window !== 'undefined' && window.electronAPI?.moveToTempTrash) {
      const updatedTrash = await window.electronAPI.moveToTempTrash(files)
      set({ tempTrash: updatedTrash })
      const pathSet = new Set(files.map((f) => f.path))
      useExplorerStore.getState().removeFilesFromCurrentView(pathSet)
      get().showToast(
        `${files.length}개 항목을 임시휴지통으로 이동했습니다.`,
        files.map((f) => f.path)
      )
    }
  },

  restoreFromTempTrash: async (filePaths: string[]) => {
    if (!filePaths || filePaths.length === 0) return
    if (typeof window !== 'undefined' && window.electronAPI?.restoreFromTempTrash) {
      const updatedTrash = await window.electronAPI.restoreFromTempTrash(filePaths)
      set({ tempTrash: updatedTrash })
      const explorer = useExplorerStore.getState()
      if (explorer.viewSource === 'trash' || get().viewingTrash) {
        get().syncExplorerWithTagView()
      } else if (explorer.viewSource === 'folder') {
        await explorer.refreshCurrentTab()
      }
      get().showToast(`${filePaths.length}개 항목을 복원했습니다.`)
    }
  },

  restoreAllTempTrash: async () => {
    if (typeof window !== 'undefined' && window.electronAPI?.restoreAllTempTrash) {
      const updatedTrash = await window.electronAPI.restoreAllTempTrash()
      set({ tempTrash: updatedTrash })
      const explorer = useExplorerStore.getState()
      if (explorer.viewSource === 'trash' || get().viewingTrash) {
        get().syncExplorerWithTagView()
      } else if (explorer.viewSource === 'folder') {
        await explorer.refreshCurrentTab()
      }
      get().showToast('임시휴지통의 모든 항목을 복원했습니다.')
    }
  },

  emptyTempTrash: async () => {
    if (typeof window === 'undefined' || !window.electronAPI?.emptyTempTrash) return null
    const trashedKeys = new Set(get().tempTrash.map((t) => normalizePathKey(t.path)))
    // Unmount active preview/video element so Windows releases OS file handle before deletion
    useExplorerStore.getState().clearActivePreviewIfTrashed(trashedKeys)
    await new Promise((resolve) => setTimeout(resolve, 150))

    const res = await window.electronAPI.emptyTempTrash()
    await get().loadTagDb()
    set({ isEmptyTrashModalOpen: false })

    if (useExplorerStore.getState().viewSource === 'trash' || get().viewingTrash) {
      get().syncExplorerWithTagView()
    } else if (useExplorerStore.getState().viewSource === 'tags') {
      get().syncExplorerWithTagView()
    }

    if (res.failedItems.length > 0) {
      get().showToast(
        `${res.deletedCount}개 삭제됨, ${res.failedItems.length}개 파일 삭제 실패 (사용 중일 수 있음)`
      )
    } else {
      get().showToast(`임시휴지통 비우기 완료 (${res.deletedCount}개 영구 삭제됨)`)
    }
    return res
  }
}))

registerExplorerTagHooks({
  getTrashedKeys: () => new Set(useTagStore.getState().tempTrash.map((t) => normalizePathKey(t.path))),
  onFolderNavigation: () => {
    useTagStore.getState().clearFiltersSilently()
  },
  onRefreshVirtualView: async () => {
    await useTagStore.getState().loadTagDb()
    useTagStore.getState().syncExplorerWithTagView()
  }
})
