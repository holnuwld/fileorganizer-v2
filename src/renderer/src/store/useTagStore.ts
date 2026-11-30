import { create } from 'zustand'
import {
  FileEntry,
  Workspace,
  TagType,
  Tag,
  TagScope,
  TagFilterLogic,
  TagSlotPreset,
  VideoBookmark,
  IndexedFileEntry,
  TempTrashItem,
  TagDatabaseState,
  IndexResult,
  EmptyTrashResult
} from '../types'
import {
  useExplorerStore,
  registerExplorerTagHooks,
  getEntrySelectionKey
} from './useExplorerStore'
import { useSettingsStore } from './useSettingsStore'
import { useUndoStore, registerUndoTagHooks } from './useUndoStore'
import { normalizePathKey } from '../utils/pathKey'

export { normalizePathKey }

export type FolderTagStatus = {
  total: number
  tagged: number
  state: 'none' | 'partial' | 'complete'
}

/**
 * Aggregates recursive tag completion status per folder across indexed workspace media files.
 * Excludes non-media files and files currently in temporary trash.
 */
export function computeFolderTagStatusMap(
  indexedFiles: Record<string, IndexedFileEntry[]>,
  activeWorkspaceId: string | null,
  fileTags: Record<string, string[]>,
  tempTrash: TempTrashItem[]
): Map<string, FolderTagStatus> {
  const counts = new Map<string, { total: number; tagged: number }>()
  const trashSet = new Set(tempTrash.map((item) => normalizePathKey(item.path)))
  const seenFiles = new Set<string>()

  const orderedWsIds: string[] = []
  if (activeWorkspaceId && indexedFiles[activeWorkspaceId]) {
    orderedWsIds.push(activeWorkspaceId)
  }
  for (const wsId of Object.keys(indexedFiles)) {
    if (wsId !== activeWorkspaceId) orderedWsIds.push(wsId)
  }

  for (const wsId of orderedWsIds) {
    const entries = indexedFiles[wsId] || []
    for (const file of entries) {
      if (file.isDirectory || (file.type !== 'image' && file.type !== 'video')) continue
      const key = normalizePathKey(file.path)
      if (!key || seenFiles.has(key) || trashSet.has(key)) continue
      seenFiles.add(key)

      const isTagged = (fileTags[key]?.length ?? 0) > 0
      let cur = key
      while (true) {
        const lastSep = cur.lastIndexOf('\\')
        if (lastSep <= 0) break
        let parent = cur.slice(0, lastSep)
        if (/^[a-z]:$/i.test(parent)) {
          parent = `${parent}\\`
        }
        const prev = counts.get(parent)
        if (prev) {
          prev.total += 1
          if (isTagged) prev.tagged += 1
        } else {
          counts.set(parent, { total: 1, tagged: isTagged ? 1 : 0 })
        }
        if (/^[a-z]:\\$/i.test(parent)) break
        cur = parent
      }
    }
  }

  const result = new Map<string, FolderTagStatus>()
  for (const [folderKey, { total, tagged }] of counts.entries()) {
    result.set(folderKey, {
      total,
      tagged,
      state: total > 0 && tagged === total ? 'complete' : tagged > 0 ? 'partial' : 'none'
    })
  }
  return result
}

export const TAG_TYPE_SLOT_PREFIX = 'type:'
export const TEMP_TRASH_SLOT_VALUE = 'special:temp-trash'

export function isTempTrashSlotValue(slotValue: string | null | undefined): boolean {
  return slotValue === TEMP_TRASH_SLOT_VALUE
}

export function toTagTypeSlotValue(typeId: string): string {
  return `${TAG_TYPE_SLOT_PREFIX}${typeId}`
}

export function parseTagTypeSlotId(slotValue: string | null | undefined): string | null {
  if (!slotValue || typeof slotValue !== 'string') return null
  return slotValue.startsWith(TAG_TYPE_SLOT_PREFIX)
    ? slotValue.slice(TAG_TYPE_SLOT_PREFIX.length) || null
    : null
}

function createEmptyTagSlots(): Record<number, string | null> {
  const slots: Record<number, string | null> = {}
  for (let i = 1; i <= 18; i++) {
    slots[i] = null
  }
  return slots
}

const DEFAULT_TAG_TYPES: TagType[] = [
  { id: 'type-place', name: '장소', color: '#3b82f6', order: 0, scope: 'file' },
  { id: 'type-time', name: '시간', color: '#10b981', order: 1, scope: 'file' },
  { id: 'type-general', name: '기타', color: '#a855f7', order: 2, scope: 'file' }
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

export interface ActivePlaybackRange {
  filePath: string
  bookmarkId: string
  startTime: number
  endTime: number
  triggerId: number
}

function matchesTagSet(
  itemTagIds: string[],
  selectedSet: Set<string>,
  tagById: Map<string, Tag>,
  filterLogic: TagFilterLogic
): boolean {
  if (selectedSet.size === 0) return true
  if (itemTagIds.length === 0) return false

  if (filterLogic === 'any-or') {
    return itemTagIds.some((tid) => selectedSet.has(tid))
  }

  if (filterLogic === 'all-and') {
    for (const tid of selectedSet) {
      if (!itemTagIds.includes(tid)) return false
    }
    return true
  }

  const groupsByType = new Map<string, Set<string>>()
  for (const tid of selectedSet) {
    const tag = tagById.get(tid)
    const typeId = tag?.typeId || 'type-general'
    let setForType = groupsByType.get(typeId)
    if (!setForType) {
      setForType = new Set()
      groupsByType.set(typeId, setForType)
    }
    setForType.add(tid)
  }

  for (const typeTagSet of groupsByType.values()) {
    const hasMatchInType = itemTagIds.some((tid) => typeTagSet.has(tid))
    if (!hasMatchInType) return false
  }
  return true
}

interface TagStoreState extends TagDatabaseState {
  selectedFileTagIds: Set<string>
  selectedBookmarkTagIds: Set<string>
  tagPanelTab: 'file' | 'bookmark'
  crossSearchFileTags: boolean
  bookmarkTagSlots: Record<number, string | null>
  showBookmarksOnly: boolean
  showUntaggedOnly: boolean
  selectedBookmark: { filePath: string; bookmarkId: string } | null
  copiedTagClipboard: { scope: 'file' | 'bookmark'; tagIds: string[] } | null
  randomPlayEnabled: boolean
  randomRangeBookmarksOnly: boolean
  activePlaybackRange: ActivePlaybackRange | null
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
  setSelectedBookmark: (sel: { filePath: string; bookmarkId: string } | null) => void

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
  createTagType: (name: string, color: string, scope?: TagScope) => Promise<TagType | null>
  updateTagType: (
    id: string,
    patch: { name?: string; color?: string; order?: number; showOnThumbnail?: boolean }
  ) => Promise<TagType | null>
  deleteTagType: (id: string) => Promise<boolean>
  reorderTagTypes: (orderedIds: string[]) => Promise<void>

  // Tags
  createTag: (name: string, typeId: string, color?: string, scope?: TagScope) => Promise<Tag | null>
  updateTag: (
    id: string,
    patch: { name?: string; typeId?: string; color?: string }
  ) => Promise<Tag | null>
  deleteTag: (id: string) => Promise<boolean>
  reorderTags: (updates: { id: string; typeId: string; order: number }[]) => Promise<void>

  // Filtering & Virtual Views
  setTagPanelTab: (tab: 'file' | 'bookmark') => void
  setCrossSearchFileTags: (enabled: boolean) => void
  toggleFileTagFilter: (tagId: string, stayInBookmarkTab?: boolean) => void
  toggleBookmarkTagFilter: (tagId: string) => void
  setShowBookmarksOnly: (only: boolean) => void
  setShowUntaggedOnly: (only: boolean) => void
  clearTagFilters: () => void
  clearFiltersSilently: () => void
  setViewingTrash: (viewing: boolean) => void
  activateTagTab: () => void
  activateBookmarkTab: () => void
  syncExplorerWithTagView: (preserveSelectionPath?: string) => void
  getActiveFilePool: () => FileEntry[]
  computeFileTagFilteredFiles: () => FileEntry[]
  computeBookmarkFilteredFiles: () => FileEntry[]
  computeFilteredFiles: () => FileEntry[]
  getFileTagCounts: () => Record<string, number>
  getBookmarkTagCounts: () => Record<string, number>
  getTagsForFile: (filePath: string) => Tag[]
  getPreferredBookmarkForFile: (filePath: string) => VideoBookmark | null

  // Tag Slots & Presets
  setTagSlot: (slotId: number, tagId: string | null, scope?: TagScope) => Promise<void>
  removeTagSlot: (slotId: number, scope?: TagScope) => Promise<void>
  applyTagToFiles: (
    files: FileEntry[],
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ) => Promise<'add' | 'remove' | null>
  clearTagsFromFiles: (files: FileEntry[]) => Promise<boolean>
  clearTagsFromBookmarks: (targets: { filePath: string; bookmarkId: string }[]) => Promise<boolean>
  copyTagIds: (tagIds: string[], scope: 'file' | 'bookmark') => void
  clearCopiedTagClipboard: () => void
  pasteTagsToFiles: (files: FileEntry[]) => Promise<boolean>
  pasteTagsToBookmarks: (targets: { filePath: string; bookmarkId: string }[]) => Promise<boolean>
  cycleTagTypeOnFiles: (
    files: FileEntry[],
    typeId: string
  ) => Promise<{ appliedTag: Tag | null; clearedType: boolean }>
  applyTagToBookmark: (
    filePath: string,
    bookmarkId: string,
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ) => Promise<'add' | 'remove' | null>
  cycleTagTypeOnBookmark: (
    filePath: string,
    bookmarkId: string,
    typeId: string
  ) => Promise<{ appliedTag: Tag | null; clearedType: boolean }>
  applyTagSlotToSelectedFiles: (slotId: number, advanceAfter?: boolean) => Promise<void>
  setHighlightedTagSlot: (slotId: number, action: 'add' | 'remove', tagName: string) => void
  saveTagSlotPreset: (name: string, scope?: TagScope) => Promise<boolean>
  applyTagSlotPreset: (preset: TagSlotPreset) => Promise<void>
  deleteTagSlotPreset: (id: string) => Promise<void>

  // Video Bookmarks & Custom Thumbnails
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
  clearBookmarksForFile: (filePath: string) => Promise<boolean>
  getBookmarksForFile: (filePath: string) => VideoBookmark[]
  setCustomThumbnail: (filePath: string, dataUrl: string) => Promise<boolean>

  // Random Playback
  setRandomRangeBookmarksOnly: (enabled: boolean) => void
  toggleRandomPlay: () => void
  playNextRandom: () => void
  clearActivePlaybackRange: () => void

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
  bookmarkTagSlots: createEmptyTagSlots(),
  tagSlotPresets: [],
  bookmarks: {},
  tempTrash: [],
  indexedFiles: {},
  customThumbnails: {},

  selectedFileTagIds: new Set<string>(),
  selectedBookmarkTagIds: new Set<string>(),
  tagPanelTab: 'file',
  crossSearchFileTags: false,
  showBookmarksOnly: false,
  showUntaggedOnly: false,
  selectedBookmark: null,
  copiedTagClipboard: null,
  randomPlayEnabled: false,
  randomRangeBookmarksOnly: false,
  activePlaybackRange: null,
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
  setSelectedBookmark: (sel) => set({ selectedBookmark: sel }),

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
            bookmarkTagSlots: {
              ...createEmptyTagSlots(),
              ...(state.bookmarkTagSlots || {})
            },
            tagSlotPresets: state.tagSlotPresets || [],
            bookmarks: state.bookmarks || {},
            tempTrash: state.tempTrash || [],
            indexedFiles: state.indexedFiles || {},
            customThumbnails: state.customThumbnails || {}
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
    if (
      (get().selectedFileTagIds.size > 0 ||
        get().selectedBookmarkTagIds.size > 0 ||
        get().showUntaggedOnly) &&
      !get().viewingTrash
    ) {
      get().syncExplorerWithTagView()
    }
    return ok
  },

  setActiveWorkspace: async (id: string | null) => {
    if (typeof window === 'undefined' || !window.electronAPI?.setActiveWorkspace) return false
    const ok = await window.electronAPI.setActiveWorkspace(id)
    await get().loadTagDb()
    if (
      (get().selectedFileTagIds.size > 0 ||
        get().selectedBookmarkTagIds.size > 0 ||
        get().showUntaggedOnly) &&
      !get().viewingTrash
    ) {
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
      if (
        (get().selectedFileTagIds.size > 0 ||
          get().selectedBookmarkTagIds.size > 0 ||
          get().showUntaggedOnly) &&
        !get().viewingTrash
      ) {
        get().syncExplorerWithTagView()
      }
      const relinkText =
        res.relinkedCount && res.relinkedCount > 0 ? `, 태그 복구 ${res.relinkedCount}개` : ''
      get().showToast(`색인 완료: 총 ${res.totalFiles}개 파일${relinkText} (${res.durationMs}ms)`)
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
  createTagType: async (name: string, color: string, scope?: TagScope) => {
    if (typeof window === 'undefined' || !window.electronAPI?.createTagType) return null
    const created = await window.electronAPI.createTagType(name, color, scope)
    await get().loadTagDb()
    return created
  },

  updateTagType: async (
    id: string,
    patch: { name?: string; color?: string; order?: number; showOnThumbnail?: boolean }
  ) => {
    if (typeof window === 'undefined' || !window.electronAPI?.updateTagType) return null
    set((s) => ({
      tagTypes: s.tagTypes.map((t) => (t.id === id ? { ...t, ...patch } : t))
    }))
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
      const nextFileSelected = new Set(
        Array.from(get().selectedFileTagIds).filter((tid) => !removedTagIds.has(tid))
      )
      const nextBmSelected = new Set(
        Array.from(get().selectedBookmarkTagIds).filter((tid) => !removedTagIds.has(tid))
      )
      set({ selectedFileTagIds: nextFileSelected, selectedBookmarkTagIds: nextBmSelected })
      await get().loadTagDb()
      const vs = useExplorerStore.getState().viewSource
      if (!get().viewingTrash && (vs === 'tags' || vs === 'bookmarks')) {
        if (nextFileSelected.size > 0 || nextBmSelected.size > 0 || get().showUntaggedOnly) {
          get().syncExplorerWithTagView()
        } else {
          await useExplorerStore.getState().exitVirtualViewAndReloadFolder()
        }
      }
    }
    return ok
  },

  reorderTagTypes: async (orderedIds: string[]) => {
    if (typeof window === 'undefined' || !window.electronAPI?.reorderTagTypes) return
    const updated = await window.electronAPI.reorderTagTypes(orderedIds)
    set({ tagTypes: updated })
  },

  // --- Tags ---
  createTag: async (name: string, typeId: string, color?: string, scope?: TagScope) => {
    if (typeof window === 'undefined' || !window.electronAPI?.createTag) return null
    const created = await window.electronAPI.createTag(name, typeId, color, scope)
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
      const nextFileSelected = new Set(get().selectedFileTagIds)
      nextFileSelected.delete(id)
      const nextBmSelected = new Set(get().selectedBookmarkTagIds)
      nextBmSelected.delete(id)
      set({ selectedFileTagIds: nextFileSelected, selectedBookmarkTagIds: nextBmSelected })
      await get().loadTagDb()
      const vs = useExplorerStore.getState().viewSource
      if (!get().viewingTrash && (vs === 'tags' || vs === 'bookmarks')) {
        if (nextFileSelected.size > 0 || nextBmSelected.size > 0 || get().showUntaggedOnly) {
          get().syncExplorerWithTagView()
        } else {
          await useExplorerStore.getState().exitVirtualViewAndReloadFolder()
        }
      }
    }
    return ok
  },

  reorderTags: async (updates: { id: string; typeId: string; order: number }[]) => {
    if (typeof window === 'undefined' || !window.electronAPI?.reorderTags) return
    const updated = await window.electronAPI.reorderTags(updates)
    set({ tags: updated })
    const vs = useExplorerStore.getState().viewSource
    if (!get().viewingTrash && (vs === 'tags' || vs === 'bookmarks')) {
      get().syncExplorerWithTagView()
    }
  },

  // --- Filtering & Virtual Views ---
  setTagPanelTab: (tab: 'file' | 'bookmark') => {
    set({ tagPanelTab: tab })
  },

  setCrossSearchFileTags: (enabled: boolean) => {
    set({ crossSearchFileTags: enabled })
    if (useExplorerStore.getState().viewSource === 'bookmarks') {
      get().activateBookmarkTab()
    }
  },

  toggleFileTagFilter: (tagId: string, stayInBookmarkTab = false) => {
    const next = new Set(get().selectedFileTagIds)
    if (next.has(tagId)) next.delete(tagId)
    else next.add(tagId)

    set({ selectedFileTagIds: next, showUntaggedOnly: false, viewingTrash: false })
    if (stayInBookmarkTab) {
      get().activateBookmarkTab()
    } else {
      get().activateTagTab()
    }
  },

  toggleBookmarkTagFilter: (tagId: string) => {
    const next = new Set(get().selectedBookmarkTagIds)
    if (next.has(tagId)) next.delete(tagId)
    else next.add(tagId)

    set({ selectedBookmarkTagIds: next, viewingTrash: false })
    get().activateBookmarkTab()
  },

  setShowBookmarksOnly: (only: boolean) => {
    set({
      showBookmarksOnly: only,
      ...(only ? { showUntaggedOnly: false } : {})
    })
  },

  setShowUntaggedOnly: (only: boolean) => {
    if (only) {
      set({
        showUntaggedOnly: true,
        showBookmarksOnly: false,
        selectedFileTagIds: new Set(),
        viewingTrash: false
      })
      get().activateTagTab()
    } else {
      set({ showUntaggedOnly: false })
      if (useExplorerStore.getState().viewSource === 'tags') {
        get().activateTagTab()
      }
    }
  },

  clearTagFilters: () => {
    const viewSource = useExplorerStore.getState().viewSource
    if (viewSource === 'bookmarks') {
      set({
        selectedBookmarkTagIds: new Set(),
        ...(get().crossSearchFileTags ? { selectedFileTagIds: new Set() } : {}),
        viewingTrash: false
      })
      get().activateBookmarkTab()
    } else {
      set({
        selectedFileTagIds: new Set(),
        showUntaggedOnly: false,
        viewingTrash: false
      })
      if (viewSource === 'tags') {
        get().activateTagTab()
      } else {
        useExplorerStore.getState().exitVirtualViewAndReloadFolder()
      }
    }
  },

  clearFiltersSilently: () => {
    if (get().viewingTrash) {
      set({ viewingTrash: false })
    }
  },

  activateTagTab: () => {
    set({ viewingTrash: false })
    const matched = get().computeFileTagFilteredFiles()
    useExplorerStore.getState().setVirtualFileList(matched, 'tags')
  },

  activateBookmarkTab: () => {
    set({ viewingTrash: false })
    const matched = get().computeBookmarkFilteredFiles()
    useExplorerStore.getState().setVirtualFileList(matched, 'bookmarks')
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
      if (
        get().selectedFileTagIds.size > 0 ||
        get().selectedBookmarkTagIds.size > 0 ||
        get().showUntaggedOnly
      ) {
        get().syncExplorerWithTagView()
      } else {
        useExplorerStore.getState().exitVirtualViewAndReloadFolder()
      }
    }
  },

  getActiveFilePool: () => {
    const {
      activeWorkspaceId,
      workspaces,
      indexedFiles,
      knownFiles,
      fileTags,
      bookmarks,
      tempTrash
    } = get()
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
    }

    // Merge all non-trashed knownFiles that carry tags or bookmarks (or all knownFiles when no workspace)
    for (const [key, entry] of Object.entries(knownFiles)) {
      if (trashedKeys.has(key) || map.has(key)) continue
      const hasTags = (fileTags[key] || []).length > 0
      const hasBookmarks = (bookmarks[key] || []).length > 0
      if (!activeWs || hasTags || hasBookmarks) {
        map.set(key, entry)
      }
    }

    return Array.from(map.values())
  },

  computeFileTagFilteredFiles: () => {
    const { selectedFileTagIds, showUntaggedOnly, tags, fileTags } = get()
    const pool = get().getActiveFilePool()
    if (showUntaggedOnly) {
      return pool.filter((file) => {
        if (file.isDirectory) return false
        const key = normalizePathKey(file.path)
        return (fileTags[key] || []).length === 0
      })
    }
    if (selectedFileTagIds.size === 0) return []

    const settings = useSettingsStore.getState().settings
    const filterLogic =
      settings.fileTagFilterLogic || settings.tagFilterLogic || 'type-and-within-or'
    const tagById = new Map(tags.map((t) => [t.id, t]))

    return pool.filter((file) => {
      const key = normalizePathKey(file.path)
      const fTags = fileTags[key] || []
      return matchesTagSet(fTags, selectedFileTagIds, tagById, filterLogic)
    })
  },

  computeBookmarkFilteredFiles: () => {
    const {
      selectedBookmarkTagIds,
      selectedFileTagIds,
      crossSearchFileTags,
      tags,
      fileTags,
      bookmarks
    } = get()
    const pool = get().getActiveFilePool()
    const settings = useSettingsStore.getState().settings
    const bmFilterLogic =
      settings.bookmarkTagFilterLogic || settings.tagFilterLogic || 'type-and-within-or'
    const fileFilterLogic =
      settings.fileTagFilterLogic || settings.tagFilterLogic || 'type-and-within-or'
    const tagById = new Map(tags.map((t) => [t.id, t]))
    const result: FileEntry[] = []

    for (const file of pool) {
      const key = normalizePathKey(file.path)
      if (crossSearchFileTags && selectedFileTagIds.size > 0) {
        const fTags = fileTags[key] || []
        if (!matchesTagSet(fTags, selectedFileTagIds, tagById, fileFilterLogic)) {
          continue
        }
      }
      const bms = bookmarks[key] || []
      if (bms.length === 0) continue

      const sortedBms = [...bms].sort((a, b) => a.startTime - b.startTime)
      for (const bm of sortedBms) {
        if (
          selectedBookmarkTagIds.size > 0 &&
          !matchesTagSet(bm.tagIds || [], selectedBookmarkTagIds, tagById, bmFilterLogic)
        ) {
          continue
        }
        result.push({
          ...file,
          entryKey: `${file.path}::bm::${bm.id}`,
          bookmarkId: bm.id,
          bookmarkStartTime: bm.startTime,
          bookmarkEndTime: bm.endTime,
          bookmarkLabel: bm.label
        })
      }
    }

    return result
  },

  computeFilteredFiles: () => {
    if (useExplorerStore.getState().viewSource === 'bookmarks') {
      return get().computeBookmarkFilteredFiles()
    }
    return get().computeFileTagFilteredFiles()
  },

  syncExplorerWithTagView: (preserveSelectionPath?: string) => {
    const { viewingTrash } = get()
    const viewSource = useExplorerStore.getState().viewSource
    if (viewingTrash || viewSource === 'trash') {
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
    if (viewSource === 'bookmarks') {
      const matched = get().computeBookmarkFilteredFiles()
      useExplorerStore.getState().setVirtualFileList(matched, 'bookmarks', preserveSelectionPath)
      return
    }
    if (viewSource === 'tags') {
      const matched = get().computeFileTagFilteredFiles()
      useExplorerStore.getState().setVirtualFileList(matched, 'tags', preserveSelectionPath)
    }
  },

  getFileTagCounts: () => {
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

  getBookmarkTagCounts: () => {
    const { bookmarks, tempTrash } = get()
    const trashedKeys = new Set(tempTrash.map((t) => normalizePathKey(t.path)))
    const counts: Record<string, number> = {}
    for (const [key, bms] of Object.entries(bookmarks)) {
      if (trashedKeys.has(key)) continue
      for (const bm of bms) {
        for (const tid of bm.tagIds || []) {
          counts[tid] = (counts[tid] || 0) + 1
        }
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

  getPreferredBookmarkForFile: (filePath: string) => {
    const key = normalizePathKey(filePath)
    const list = get().bookmarks[key] || []
    if (list.length === 0) return null
    const { selectedBookmarkTagIds, tags } = get()
    if (selectedBookmarkTagIds.size > 0) {
      const settings = useSettingsStore.getState().settings
      const filterLogic =
        settings.bookmarkTagFilterLogic || settings.tagFilterLogic || 'type-and-within-or'
      const tagById = new Map(tags.map((t) => [t.id, t]))
      const matched = list.find((bm) =>
        matchesTagSet(bm.tagIds || [], selectedBookmarkTagIds, tagById, filterLogic)
      )
      if (matched) return matched
    }
    return list[0]
  },

  // --- Tag Slots & Presets ---
  setTagSlot: async (slotId: number, tagId: string | null, scopeOverride?: TagScope) => {
    const scope: TagScope = scopeOverride || get().tagPanelTab
    const prevSlots = scope === 'bookmark' ? get().bookmarkTagSlots : get().tagSlots
    const updated = {
      ...prevSlots,
      [slotId]: tagId
    }
    if (scope === 'bookmark') {
      set({ bookmarkTagSlots: updated })
    } else {
      set({ tagSlots: updated })
    }
    if (typeof window !== 'undefined' && window.electronAPI?.saveTagSlots) {
      await window.electronAPI.saveTagSlots(updated, scope)
    }
  },

  removeTagSlot: async (slotId: number, scopeOverride?: TagScope) => {
    await get().setTagSlot(slotId, null, scopeOverride)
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
      const prevMap = get().fileTags
      const before = files.map((file) => ({
        file,
        tagIds: [...(prevMap[normalizePathKey(file.path)] || [])]
      }))
      const res = await window.electronAPI.applyTagToFiles(files, tagId, action)
      await get().loadTagDb()
      const nextMap = get().fileTags
      const after = files.map((file) => ({
        file,
        tagIds: [...(nextMap[normalizePathKey(file.path)] || [])]
      }))
      if (res.updatedPaths.length > 0) {
        const tagName = get().tags.find((t) => t.id === tagId)?.name || '태그'
        useUndoStore.getState().pushExplorerUndo({
          id: `ftag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'file-tags',
          label: `${tagName} ${res.actionPerformed === 'add' ? '적용' : '해제'} (${files.length}개)`,
          before,
          after
        })
      }
      const vs = useExplorerStore.getState().viewSource
      if (vs === 'tags' || vs === 'bookmarks') {
        const sel = useExplorerStore.getState().selectedFile
        get().syncExplorerWithTagView(sel ? getEntrySelectionKey(sel) : undefined)
      }
      return res.actionPerformed
    }
    return null
  },

  clearTagsFromFiles: async (files: FileEntry[]) => {
    if (files.length === 0) return false
    if (typeof window !== 'undefined' && window.electronAPI?.clearTagsFromFiles) {
      const prevMap = get().fileTags
      const before = files.map((file) => ({
        file,
        tagIds: [...(prevMap[normalizePathKey(file.path)] || [])]
      }))
      const clearedPaths = await window.electronAPI.clearTagsFromFiles(files)
      await get().loadTagDb()
      if (clearedPaths.length > 0) {
        const after = files.map((file) => ({ file, tagIds: [] }))
        useUndoStore.getState().pushExplorerUndo({
          id: `fclear-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'file-tags',
          label: `태그 전체 삭제 (${clearedPaths.length}개)`,
          before,
          after
        })
      }
      const vs = useExplorerStore.getState().viewSource
      if (vs === 'tags' || vs === 'bookmarks') {
        const sel = useExplorerStore.getState().selectedFile
        get().syncExplorerWithTagView(sel ? getEntrySelectionKey(sel) : undefined)
      }
      return true
    }
    return false
  },

  clearTagsFromBookmarks: async (targets: { filePath: string; bookmarkId: string }[]) => {
    if (targets.length === 0) return false
    if (typeof window !== 'undefined' && window.electronAPI?.setBookmarkTags) {
      let modified = false
      for (const t of targets) {
        const prevList = get().bookmarks[normalizePathKey(t.filePath)] || []
        const before = [...(prevList.find((b) => b.id === t.bookmarkId)?.tagIds || [])]
        if (before.length === 0) continue
        await window.electronAPI.setBookmarkTags(t.filePath, t.bookmarkId, [])
        modified = true
        useUndoStore.getState().pushExplorerUndo({
          id: `bmclear-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'bookmark-tags',
          label: '북마크 태그 전체 삭제',
          filePath: t.filePath,
          bookmarkId: t.bookmarkId,
          before,
          after: []
        })
      }
      await get().loadTagDb()
      const vs = useExplorerStore.getState().viewSource
      if (vs === 'tags' || vs === 'bookmarks') {
        const sel = useExplorerStore.getState().selectedFile
        get().syncExplorerWithTagView(sel ? getEntrySelectionKey(sel) : undefined)
      }
      return modified
    }
    return false
  },

  copyTagIds: (tagIds: string[], scope: 'file' | 'bookmark') => {
    const unique = Array.from(new Set(tagIds)).filter(Boolean)
    if (unique.length === 0) return
    set({ copiedTagClipboard: { scope, tagIds: unique } })
    get().showToast(
      `${unique.length}개 태그 복사됨 — 다른 항목 선택 후 '태그 붙여넣기'를 클릭하세요`
    )
  },

  clearCopiedTagClipboard: () => {
    set({ copiedTagClipboard: null })
  },

  pasteTagsToFiles: async (files: FileEntry[]) => {
    const clip = get().copiedTagClipboard
    if (!clip || clip.scope !== 'file' || clip.tagIds.length === 0 || files.length === 0) {
      return false
    }
    const validFileTagIds = new Set(
      get()
        .tags.filter((t) => (t.scope || 'file') === 'file')
        .map((t) => t.id)
    )
    const toApply = clip.tagIds.filter((tid) => validFileTagIds.has(tid))
    if (toApply.length === 0) {
      get().showToast('붙여넣을 수 있는 유효한 파일 태그가 없습니다.')
      return false
    }

    const prevMap = get().fileTags
    const before = files.map((file) => ({
      file,
      tagIds: [...(prevMap[normalizePathKey(file.path)] || [])]
    }))
    const after = files.map((file) => {
      const existing = prevMap[normalizePathKey(file.path)] || []
      return {
        file,
        tagIds: Array.from(new Set([...existing, ...toApply]))
      }
    })

    if (typeof window !== 'undefined' && window.electronAPI?.restoreFileTagsSnapshot) {
      await window.electronAPI.restoreFileTagsSnapshot(after)
      await get().loadTagDb()
      useUndoStore.getState().pushExplorerUndo({
        id: `fpaste-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'file-tags',
        label: `태그 붙여넣기 (${files.length}개)`,
        before,
        after
      })
      const vs = useExplorerStore.getState().viewSource
      if (vs === 'tags' || vs === 'bookmarks') {
        const sel = useExplorerStore.getState().selectedFile
        get().syncExplorerWithTagView(sel ? getEntrySelectionKey(sel) : undefined)
      }
      get().showToast(`${toApply.length}개 태그를 ${files.length}개 파일에 붙여넣었습니다.`)
      return true
    }
    return false
  },

  pasteTagsToBookmarks: async (targets: { filePath: string; bookmarkId: string }[]) => {
    const clip = get().copiedTagClipboard
    if (!clip || clip.scope !== 'bookmark' || clip.tagIds.length === 0 || targets.length === 0) {
      return false
    }
    const validBmTagIds = new Set(
      get()
        .tags.filter((t) => (t.scope || 'file') === 'bookmark')
        .map((t) => t.id)
    )
    const toApply = clip.tagIds.filter((tid) => validBmTagIds.has(tid))
    if (toApply.length === 0) {
      get().showToast('붙여넣을 수 있는 유효한 북마크 태그가 없습니다.')
      return false
    }

    if (typeof window !== 'undefined' && window.electronAPI?.setBookmarkTags) {
      for (const t of targets) {
        const prevList = get().bookmarks[normalizePathKey(t.filePath)] || []
        const before = [...(prevList.find((b) => b.id === t.bookmarkId)?.tagIds || [])]
        const after = Array.from(new Set([...before, ...toApply]))
        await window.electronAPI.setBookmarkTags(t.filePath, t.bookmarkId, after)
        useUndoStore.getState().pushExplorerUndo({
          id: `bmpaste-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'bookmark-tags',
          label: `북마크 태그 붙여넣기 (${toApply.length}개)`,
          filePath: t.filePath,
          bookmarkId: t.bookmarkId,
          before,
          after
        })
      }
      await get().loadTagDb()
      const vs = useExplorerStore.getState().viewSource
      if (vs === 'tags' || vs === 'bookmarks') {
        const sel = useExplorerStore.getState().selectedFile
        get().syncExplorerWithTagView(sel ? getEntrySelectionKey(sel) : undefined)
      }
      get().showToast(`${toApply.length}개 태그를 ${targets.length}개 북마크에 붙여넣었습니다.`)
      return true
    }
    return false
  },

  cycleTagTypeOnFiles: async (files: FileEntry[], typeId: string) => {
    if (files.length === 0) return { appliedTag: null, clearedType: false }
    if (typeof window !== 'undefined' && window.electronAPI?.cycleTagTypeOnFiles) {
      const prevMap = get().fileTags
      const before = files.map((file) => ({
        file,
        tagIds: [...(prevMap[normalizePathKey(file.path)] || [])]
      }))
      const res = await window.electronAPI.cycleTagTypeOnFiles(files, typeId)
      await get().loadTagDb()
      const clearedType = Boolean(res.clearedType)
      if (res.appliedTag || clearedType) {
        const nextMap = get().fileTags
        const after = files.map((file) => ({
          file,
          tagIds: [...(nextMap[normalizePathKey(file.path)] || [])]
        }))
        const typeName = get().tagTypes.find((tt) => tt.id === typeId)?.name || '타입'
        useUndoStore.getState().pushExplorerUndo({
          id: `fcycle-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'file-tags',
          label: res.appliedTag ? `타입 순환: ${res.appliedTag.name}` : `타입 해제: ${typeName}`,
          before,
          after
        })
      }
      const vs = useExplorerStore.getState().viewSource
      if (vs === 'tags' || vs === 'bookmarks') {
        const sel = useExplorerStore.getState().selectedFile
        get().syncExplorerWithTagView(sel ? getEntrySelectionKey(sel) : undefined)
      }
      return { appliedTag: res.appliedTag, clearedType }
    }
    return { appliedTag: null, clearedType: false }
  },

  applyTagToBookmark: async (
    filePath: string,
    bookmarkId: string,
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ) => {
    if (typeof window !== 'undefined' && window.electronAPI?.applyTagToBookmark) {
      const prevList = get().bookmarks[normalizePathKey(filePath)] || []
      const before = [...(prevList.find((b) => b.id === bookmarkId)?.tagIds || [])]
      const res = await window.electronAPI.applyTagToBookmark(filePath, bookmarkId, tagId, action)
      await get().loadTagDb()
      if (res.bookmark) {
        const after = [...(res.bookmark.tagIds || [])]
        const tagName = get().tags.find((t) => t.id === tagId)?.name || '북마크 태그'
        useUndoStore.getState().pushExplorerUndo({
          id: `bmtag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'bookmark-tags',
          label: `북마크 ${tagName} ${res.actionPerformed === 'add' ? '적용' : '해제'}`,
          filePath,
          bookmarkId,
          before,
          after
        })
      }
      const vs = useExplorerStore.getState().viewSource
      if (vs === 'tags' || vs === 'bookmarks') {
        const sel = useExplorerStore.getState().selectedFile
        get().syncExplorerWithTagView(sel ? getEntrySelectionKey(sel) : undefined)
      }
      return res.actionPerformed
    }
    return null
  },

  cycleTagTypeOnBookmark: async (filePath: string, bookmarkId: string, typeId: string) => {
    if (typeof window !== 'undefined' && window.electronAPI?.cycleTagTypeOnBookmark) {
      const prevList = get().bookmarks[normalizePathKey(filePath)] || []
      const before = [...(prevList.find((b) => b.id === bookmarkId)?.tagIds || [])]
      const res = await window.electronAPI.cycleTagTypeOnBookmark(filePath, bookmarkId, typeId)
      await get().loadTagDb()
      const clearedType = Boolean(res.clearedType)
      if ((res.appliedTag || clearedType) && res.bookmark) {
        const after = [...(res.bookmark.tagIds || [])]
        const typeName = get().tagTypes.find((tt) => tt.id === typeId)?.name || '타입'
        useUndoStore.getState().pushExplorerUndo({
          id: `bmcycle-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'bookmark-tags',
          label: res.appliedTag
            ? `북마크 타입 순환: ${res.appliedTag.name}`
            : `북마크 타입 해제: ${typeName}`,
          filePath,
          bookmarkId,
          before,
          after
        })
      }
      const vs = useExplorerStore.getState().viewSource
      if (vs === 'tags' || vs === 'bookmarks') {
        const sel = useExplorerStore.getState().selectedFile
        get().syncExplorerWithTagView(sel ? getEntrySelectionKey(sel) : undefined)
      }
      return { appliedTag: res.appliedTag, clearedType }
    }
    return { appliedTag: null, clearedType: false }
  },

  applyTagSlotToSelectedFiles: async (slotId: number, advanceAfter = false) => {
    const {
      tagPanelTab,
      tagSlots,
      bookmarkTagSlots,
      tagTypes,
      tags,
      selectedBookmark,
      applyTagToFiles,
      cycleTagTypeOnFiles,
      applyTagToBookmark,
      cycleTagTypeOnBookmark,
      moveFilesToTempTrash,
      setHighlightedTagSlot,
      showToast
    } = get()
    const activeScope: TagScope = tagPanelTab
    const activeSlots = activeScope === 'bookmark' ? bookmarkTagSlots : tagSlots
    const slotValue = activeSlots[slotId]
    if (!slotValue) return

    const explorer = useExplorerStore.getState()

    const collectTargetFiles = (): FileEntry[] => {
      const rawTargetFiles = explorer.files.filter((f) =>
        explorer.selectedFilePaths.has(getEntrySelectionKey(f))
      )
      const seenPaths = new Set<string>()
      const deduped = rawTargetFiles.filter((f) => {
        const k = normalizePathKey(f.path)
        if (seenPaths.has(k)) return false
        seenPaths.add(k)
        return true
      })
      if (deduped.length === 0 && explorer.selectedFile) {
        return [explorer.selectedFile]
      }
      return deduped
    }

    if (isTempTrashSlotValue(slotValue)) {
      const targetFiles = collectTargetFiles()
      if (targetFiles.length === 0) return
      await moveFilesToTempTrash(targetFiles)
      setHighlightedTagSlot(slotId, 'remove', '임시휴지통')
      return
    }

    const cycleTypeId = parseTagTypeSlotId(slotValue)

    if (activeScope === 'bookmark') {
      const selectedBmEntries =
        explorer.viewSource === 'bookmarks'
          ? explorer.files.filter(
              (f) => Boolean(f.bookmarkId) && explorer.selectedFilePaths.has(getEntrySelectionKey(f))
            )
          : []
      const bookmarkTargets: { filePath: string; bookmarkId: string }[] =
        selectedBmEntries.length > 0
          ? selectedBmEntries.map((f) => ({ filePath: f.path, bookmarkId: f.bookmarkId! }))
          : selectedBookmark &&
              explorer.selectedFile &&
              normalizePathKey(selectedBookmark.filePath) ===
                normalizePathKey(explorer.selectedFile.path)
            ? [{ filePath: selectedBookmark.filePath, bookmarkId: selectedBookmark.bookmarkId }]
            : []

      if (bookmarkTargets.length === 0) {
        showToast('북마크를 먼저 선택하세요 (미리보기 하단 북마크 클릭 또는 V키로 추가)')
        return
      }

      if (cycleTypeId) {
        const tagType = tagTypes.find((tt) => tt.id === cycleTypeId)
        if (!tagType) return
        let lastResult: { appliedTag: Tag | null; clearedType: boolean } = {
          appliedTag: null,
          clearedType: false
        }
        for (const t of bookmarkTargets) {
          lastResult = await cycleTagTypeOnBookmark(t.filePath, t.bookmarkId, cycleTypeId)
        }
        if (lastResult.appliedTag) {
          setHighlightedTagSlot(slotId, 'add', `★ ↻ ${lastResult.appliedTag.name}`)
        } else if (lastResult.clearedType) {
          setHighlightedTagSlot(slotId, 'remove', '★ ↻ 해제')
        } else {
          showToast(`'${tagType.name}' 타입에 등록된 태그가 없습니다.`)
        }
        if (advanceAfter && explorer.files.length > 1) {
          explorer.nextFile()
        }
        return
      }

      const tag = tags.find((t) => t.id === slotValue)
      if (!tag) return
      let lastAction: 'add' | 'remove' | null = null
      for (const t of bookmarkTargets) {
        const act = await applyTagToBookmark(
          t.filePath,
          t.bookmarkId,
          slotValue,
          advanceAfter ? 'add' : 'toggle'
        )
        if (act) lastAction = act
      }
      if (lastAction) {
        setHighlightedTagSlot(slotId, lastAction, `★ ${tag.name}`)
      }
      if (advanceAfter && explorer.files.length > 1) {
        explorer.nextFile()
      }
      return
    }

    // File tag slot mode
    const targetFiles = collectTargetFiles()
    if (targetFiles.length === 0) return

    if (cycleTypeId) {
      const tagType = tagTypes.find((tt) => tt.id === cycleTypeId)
      if (!tagType) return
      const res = await cycleTagTypeOnFiles(targetFiles, cycleTypeId)
      if (res.appliedTag) {
        setHighlightedTagSlot(slotId, 'add', `↻ ${res.appliedTag.name}`)
      } else if (res.clearedType) {
        setHighlightedTagSlot(slotId, 'remove', '↻ 해제')
      } else {
        showToast(`'${tagType.name}' 타입에 등록된 태그가 없습니다.`)
      }
      if (advanceAfter && explorer.files.length > 1) {
        explorer.nextFile()
      }
      return
    }

    const tagId = slotValue
    const tag = tags.find((t) => t.id === tagId)
    if (!tag) return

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

  saveTagSlotPreset: async (name: string, scopeOverride?: TagScope) => {
    const trimmed = name.trim()
    if (!trimmed) return false
    const scope: TagScope = scopeOverride || get().tagPanelTab
    const slots = scope === 'bookmark' ? get().bookmarkTagSlots : get().tagSlots
    if (typeof window !== 'undefined' && window.electronAPI?.saveTagSlotPreset) {
      await window.electronAPI.saveTagSlotPreset(trimmed, slots, scope)
      await get().loadTagDb()
      get().showToast(
        `${scope === 'bookmark' ? '북마크 ' : ''}태그 프리셋 '${trimmed}' 저장 완료`
      )
      return true
    }
    return false
  },

  applyTagSlotPreset: async (preset: TagSlotPreset) => {
    const scope: TagScope = preset.scope === 'bookmark' ? 'bookmark' : 'file'
    const normalized = { ...createEmptyTagSlots(), ...(preset.slots || {}) }
    if (scope === 'bookmark') {
      set({ bookmarkTagSlots: normalized })
    } else {
      set({ tagSlots: normalized })
    }
    if (typeof window !== 'undefined' && window.electronAPI?.saveTagSlots) {
      await window.electronAPI.saveTagSlots(normalized, scope)
    }
    get().showToast(
      `${scope === 'bookmark' ? '북마크 ' : ''}태그 프리셋 '${preset.name}' 적용됨`
    )
  },

  deleteTagSlotPreset: async (id: string) => {
    if (typeof window !== 'undefined' && window.electronAPI?.deleteTagSlotPreset) {
      await window.electronAPI.deleteTagSlotPreset(id)
      await get().loadTagDb()
    }
  },

  // --- Video Bookmarks & Custom Thumbnails ---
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
    if (get().selectedBookmark?.bookmarkId === bookmarkId) {
      set({ selectedBookmark: null })
    }
    await get().loadTagDb()
    return ok
  },

  clearBookmarksForFile: async (filePath: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.clearBookmarksForFile) return false
    const ok = await window.electronAPI.clearBookmarksForFile(filePath)
    if (
      get().selectedBookmark &&
      normalizePathKey(get().selectedBookmark!.filePath) === normalizePathKey(filePath)
    ) {
      set({ selectedBookmark: null })
    }
    await get().loadTagDb()
    const vs = useExplorerStore.getState().viewSource
    if ((vs === 'tags' || vs === 'bookmarks') && get().selectedBookmarkTagIds.size > 0) {
      get().syncExplorerWithTagView()
    }
    return ok
  },

  getBookmarksForFile: (filePath: string) => {
    const key = normalizePathKey(filePath)
    return get().bookmarks[key] || []
  },

  setCustomThumbnail: async (filePath: string, dataUrl: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.setCustomThumbnail) return false
    const entry = await window.electronAPI.setCustomThumbnail(filePath, dataUrl)
    if (entry) {
      const key = normalizePathKey(filePath)
      set((state) => ({
        customThumbnails: {
          ...state.customThumbnails,
          [key]: entry
        }
      }))
      get().showToast('현재 화면으로 썸네일이 교체되었습니다.')
      return true
    }
    return false
  },

  // --- Random Playback ---
  setRandomRangeBookmarksOnly: (enabled: boolean) => {
    set({ randomRangeBookmarksOnly: enabled })
  },

  clearActivePlaybackRange: () => {
    set({ activePlaybackRange: null })
  },

  toggleRandomPlay: () => {
    const currentlyOn = get().randomPlayEnabled
    if (currentlyOn) {
      set({ randomPlayEnabled: false, activePlaybackRange: null })
      get().showToast('랜덤 재생을 중지했습니다.')
    } else {
      set({ randomPlayEnabled: true })
      get().playNextRandom()
    }
  },

  playNextRandom: () => {
    const { randomRangeBookmarksOnly, bookmarks, activePlaybackRange, showToast } = get()
    const explorer = useExplorerStore.getState()
    const files = explorer.files

    if (randomRangeBookmarksOnly) {
      const rangePool: Array<{ file: FileEntry; fileIdx: number; bookmark: VideoBookmark }> = []
      files.forEach((file, fileIdx) => {
        if (file.type !== 'video') return
        const bms = bookmarks[normalizePathKey(file.path)] || []
        for (const bm of bms) {
          if (bm.endTime !== undefined && bm.endTime > bm.startTime) {
            rangePool.push({ file, fileIdx, bookmark: bm })
          }
        }
      })

      if (rangePool.length === 0) {
        set({ randomPlayEnabled: false, activePlaybackRange: null })
        showToast('현재 목록에 구간 북마크가 있는 동영상이 없습니다.')
        return
      }

      const candidates =
        rangePool.length > 1 && activePlaybackRange
          ? rangePool.filter((item) => item.bookmark.id !== activePlaybackRange.bookmarkId)
          : rangePool
      const picked = candidates[Math.floor(Math.random() * candidates.length)]

      set({
        activePlaybackRange: {
          filePath: picked.file.path,
          bookmarkId: picked.bookmark.id,
          startTime: picked.bookmark.startTime,
          endTime: picked.bookmark.endTime!,
          triggerId: Date.now()
        }
      })
      explorer.selectFile(picked.fileIdx)
    } else {
      const videoPool: Array<{ file: FileEntry; fileIdx: number }> = []
      files.forEach((file, fileIdx) => {
        if (file.type === 'video') {
          videoPool.push({ file, fileIdx })
        }
      })

      if (videoPool.length === 0) {
        set({ randomPlayEnabled: false, activePlaybackRange: null })
        showToast('현재 목록에 재생할 동영상이 없습니다.')
        return
      }

      const currentPathKey = explorer.selectedFile
        ? normalizePathKey(explorer.selectedFile.path)
        : ''
      const candidates =
        videoPool.length > 1 && currentPathKey
          ? videoPool.filter((item) => normalizePathKey(item.file.path) !== currentPathKey)
          : videoPool
      const picked = candidates[Math.floor(Math.random() * candidates.length)]

      set({ activePlaybackRange: null })
      explorer.selectFile(picked.fileIdx)
    }
  },

  // --- Temporary Trash ---
  moveFilesToTempTrash: async (files: FileEntry[]) => {
    if (!files || files.length === 0) return
    if (typeof window !== 'undefined' && window.electronAPI?.moveToTempTrash) {
      const updatedTrash = await window.electronAPI.moveToTempTrash(files)
      set({ tempTrash: updatedTrash })
      const pathSet = new Set(files.map((f) => f.path))
      useExplorerStore.getState().removeFilesFromCurrentView(pathSet)
      useUndoStore.getState().pushExplorerUndo({
        id: `trash-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'temp-trash',
        label: `임시휴지통 이동 (${files.length}개)`,
        items: files,
        direction: 'to-trash'
      })
      get().showToast(
        `${files.length}개 항목을 임시휴지통으로 이동했습니다.`,
        files.map((f) => f.path)
      )
    }
  },

  restoreFromTempTrash: async (filePaths: string[]) => {
    if (!filePaths || filePaths.length === 0) return
    if (typeof window !== 'undefined' && window.electronAPI?.restoreFromTempTrash) {
      const pathKeys = new Set(filePaths.map((p) => normalizePathKey(p)))
      const restoredEntries: FileEntry[] = get()
        .tempTrash.filter((t) => pathKeys.has(normalizePathKey(t.path)))
        .map((item) => ({
          name: item.name,
          path: item.path,
          isDirectory: item.isDirectory,
          size: item.size,
          mtime: item.mtime,
          extension: item.extension,
          type: item.type
        }))
      const updatedTrash = await window.electronAPI.restoreFromTempTrash(filePaths)
      set({ tempTrash: updatedTrash })
      if (restoredEntries.length > 0) {
        useUndoStore.getState().pushExplorerUndo({
          id: `restore-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'temp-trash',
          label: `임시휴지통 복원 (${restoredEntries.length}개)`,
          items: restoredEntries,
          direction: 'restore'
        })
      }
      const explorer = useExplorerStore.getState()
      if (explorer.viewSource === 'trash' || get().viewingTrash) {
        get().syncExplorerWithTagView()
      } else if (explorer.viewSource === 'folder') {
        await explorer.refreshCurrentTab()
      } else {
        get().syncExplorerWithTagView()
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
    useExplorerStore.getState().clearActivePreviewIfTrashed(trashedKeys)
    await new Promise((resolve) => setTimeout(resolve, 150))

    const res = await window.electronAPI.emptyTempTrash()
    await get().loadTagDb()
    set({ isEmptyTrashModalOpen: false })

    const vs = useExplorerStore.getState().viewSource
    if (vs === 'trash' || get().viewingTrash || vs === 'tags' || vs === 'bookmarks') {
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
  },
  onToast: (msg: string) => {
    useTagStore.getState().showToast(msg)
  }
})

registerUndoTagHooks({
  refreshTagDb: async () => {
    await useTagStore.getState().loadTagDb()
    const vs = useExplorerStore.getState().viewSource
    if (vs === 'tags' || vs === 'bookmarks' || vs === 'trash') {
      useTagStore.getState().syncExplorerWithTagView()
    }
  },
  showToast: (msg: string) => {
    useTagStore.getState().showToast(msg)
  }
})
