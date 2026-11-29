import { create } from 'zustand'
import {
  FileEntry,
  TargetFolderSlot,
  ExplorerTab,
  ConflictResolution,
  PresetConfig,
  FolderLoadProgress
} from '../types'
import { useUndoStore } from './useUndoStore'
import { useSettingsStore } from './useSettingsStore'
import { useTransferStore } from './useTransferStore'
import { normalizePathKey } from '../utils/pathKey'

export type SortColumn = 'name' | 'size' | 'mtime' | 'type'
export type SortDirection = 'asc' | 'desc'
export type ViewSource = 'folder' | 'tags' | 'bookmarks' | 'trash'

export function getEntrySelectionKey(entry: FileEntry): string {
  return entry.entryKey || entry.path
}

function deduplicateByPath(items: FileEntry[]): FileEntry[] {
  const seen = new Set<string>()
  const out: FileEntry[] = []
  for (const item of items) {
    const key = normalizePathKey(item.path)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

let getTrashedKeysHook: () => Set<string> = () => new Set()
let onFolderNavigationHook: () => void = () => {}
let onRefreshVirtualViewHook: () => Promise<void> | void = () => {}
let onToastHook: (msg: string) => void = () => {}
let currentLoadSeq = 0

export function registerExplorerTagHooks(hooks: {
  getTrashedKeys: () => Set<string>
  onFolderNavigation: () => void
  onRefreshVirtualView?: () => Promise<void> | void
  onToast?: (msg: string) => void
}): void {
  getTrashedKeysHook = hooks.getTrashedKeys
  onFolderNavigationHook = hooks.onFolderNavigation
  if (hooks.onRefreshVirtualView) {
    onRefreshVirtualViewHook = hooks.onRefreshVirtualView
  }
  if (hooks.onToast) {
    onToastHook = hooks.onToast
  }
}

function sortFileEntries(
  entries: FileEntry[],
  column: SortColumn,
  direction: SortDirection
): FileEntry[] {
  return [...entries].sort((a, b) => {
    if (a.isDirectory && !b.isDirectory) return -1
    if (!a.isDirectory && b.isDirectory) return 1

    let comp = 0
    if (column === 'name') comp = a.name.localeCompare(b.name, undefined, { numeric: true })
    else if (column === 'size') comp = a.size - b.size
    else if (column === 'mtime') comp = a.mtime - b.mtime
    else if (column === 'type') comp = a.type.localeCompare(b.type)

    if (comp === 0 && (a.bookmarkStartTime !== undefined || b.bookmarkStartTime !== undefined)) {
      comp = (a.bookmarkStartTime ?? -1) - (b.bookmarkStartTime ?? -1)
    }

    return direction === 'asc' ? comp : -comp
  })
}

export interface PendingConflict {
  file: FileEntry
  slot: TargetFolderSlot
  isCopy: boolean
  destinationPath: string
}

interface ExplorerState {
  // Tabs
  tabs: ExplorerTab[]
  activeTabId: string

  // Current folder files
  viewSource: ViewSource
  files: FileEntry[]
  selectedFileIndex: number
  selectedFile: FileEntry | null
  selectedFilePaths: Set<string>
  gridColumns: number
  isLoadingFiles: boolean
  loadProgress: FolderLoadProgress | null
  setLoadProgress: (progress: FolderLoadProgress | null) => void
  sortColumn: SortColumn
  sortDirection: SortDirection

  // Clipboard
  clipboard: { files: FileEntry[]; op: 'copy' | 'cut' } | null
  copyToClipboard: (isCut?: boolean) => void
  clearClipboard: () => void
  pasteFromClipboard: () => Promise<void>

  // Target slots 1-18
  slots: Record<number, TargetFolderSlot | null>
  highlightedSlot: { slotId: number; type: 'move' | 'copy'; timestamp: number } | null
  highlightTimer: ReturnType<typeof setTimeout> | null

  // Conflict Modal State
  pendingConflict: PendingConflict | null

  // Renaming State
  renamingFile: FileEntry | null
  startRename: (file?: FileEntry) => void
  cancelRename: () => void
  commitRename: (newName: string) => Promise<boolean>

  // Methods - Tabs
  addTab: (path?: string) => void
  closeTab: (tabId: string) => void
  setActiveTab: (tabId: string) => void
  setTabPath: (tabId: string, newPath: string) => Promise<void>
  navigateBack: () => Promise<void>
  navigateForward: () => Promise<void>
  navigateUp: () => Promise<void>
  openSelectedFolder: () => Promise<void>
  refreshCurrentTab: () => Promise<void>
  refreshCurrentTabSilent: () => Promise<void>
  setTabViewMode: (mode: 'details' | 'grid') => void
  setThumbnailSize: (size: number) => void
  setSort: (column: SortColumn, direction?: SortDirection) => void
  toggleSortDirection: () => void

  // Methods - Files & Multi-selection
  loadDirectory: (dirPath: string, options?: { silent?: boolean }) => Promise<void>
  setVirtualFileList: (
    files: FileEntry[],
    source: 'tags' | 'bookmarks' | 'trash',
    preserveSelectionPath?: string
  ) => void
  exitVirtualViewAndReloadFolder: () => Promise<void>
  removeFilesFromCurrentView: (pathsToRemove: Set<string>) => void
  clearActivePreviewIfTrashed: (trashedKeys: Set<string>) => void
  selectFile: (index: number, options?: { toggle?: boolean; range?: boolean }) => void
  selectFileByName: (name: string) => void
  selectAll: () => void
  clearSelection: () => void
  setSelectionKeys: (keys: Set<string>) => void
  commitMarqueeSelection: (keys: Set<string>, primaryIndex?: number) => void
  setGridColumns: (cols: number) => void
  navigateGrid: (direction: 'up' | 'down' | 'left' | 'right') => void
  nextFile: () => void
  prevFile: () => void

  // Methods - Target Slots
  loadTargetSlots: () => Promise<void>
  setTargetSlot: (slotId: number, path: string, name?: string) => Promise<void>
  removeTargetSlot: (slotId: number) => Promise<void>
  setHighlightedSlot: (slotId: number, type: 'move' | 'copy') => void

  // File Operations
  moveSelectedFileToSlot: (slotId: number) => Promise<void>
  copySelectedFileToSlot: (slotId: number) => Promise<void>
  resolveConflict: (resolution: ConflictResolution, rememberForSession?: boolean) => Promise<void>
  cancelConflict: () => void

  // Auto-assign folder to next empty slot
  assignSelectedFolderToNextEmptySlot: () => Promise<boolean>

  // Tab navigation helpers
  nextTab: () => void
  prevTab: () => void
  closeCurrentTab: () => void
  reopenLastClosedTab: () => void
  createNewFolderInCurrentTab: (name?: string) => Promise<boolean>

  // Presets Management
  presets: PresetConfig[]
  loadPresets: () => Promise<void>
  saveCurrentAsPreset: (name: string) => Promise<boolean>
  applyPreset: (preset: PresetConfig) => Promise<void>
  deletePreset: (presetId: string) => Promise<void>
}

const initialTabs: ExplorerTab[] = [
  {
    id: 'tab-1',
    path: 'C:\\',
    history: ['C:\\'],
    historyIndex: 0,
    viewMode: 'details',
    thumbnailSize: 120
  }
]

const initialSlots: Record<number, TargetFolderSlot | null> = {
  1: null,
  2: null,
  3: null,
  4: null,
  5: null,
  6: null,
  7: null,
  8: null,
  9: null,
  10: null,
  11: null,
  12: null,
  13: null,
  14: null,
  15: null,
  16: null,
  17: null,
  18: null
}

// Closed tabs stack for Ctrl+Shift+T
const closedTabsHistory: string[] = []

export const useExplorerStore = create<ExplorerState>((set, get) => ({
  tabs: initialTabs,
  activeTabId: 'tab-1',

  viewSource: 'folder',
  files: [],
  selectedFileIndex: -1,
  selectedFile: null,
  selectedFilePaths: new Set<string>(),
  gridColumns: 1,
  isLoadingFiles: false,
  loadProgress: null,
  setLoadProgress: (progress) => set({ loadProgress: progress }),
  sortColumn: 'name',
  sortDirection: 'asc',

  // Clipboard
  clipboard: null,

  slots: initialSlots,
  highlightedSlot: null,
  highlightTimer: null,
  pendingConflict: null,

  // Renaming State
  renamingFile: null,

  startRename: (file) => {
    const target = file || get().selectedFile
    if (target) {
      set({ renamingFile: target })
    }
  },

  cancelRename: () => set({ renamingFile: null }),

  commitRename: async (newName: string) => {
    const { renamingFile, refreshCurrentTab } = get()
    if (!renamingFile || !newName.trim()) {
      set({ renamingFile: null })
      return false
    }

    try {
      if (typeof window !== 'undefined' && window.electronAPI?.renameFile) {
        const res = await window.electronAPI.renameFile(renamingFile.path, newName.trim())
        if (res.success) {
          if (res.newPath) {
            useUndoStore.getState().pushExplorerUndo({
              id: `rename-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              kind: 'fs-rename',
              label: `이름 변경: ${renamingFile.name} → ${newName.trim()}`,
              oldPath: renamingFile.path,
              newPath: res.newPath,
              oldName: renamingFile.name,
              newName: newName.trim()
            })
          }
          set({ renamingFile: null })
          await refreshCurrentTab()
          if (res.newPath) {
            get().selectFileByName(newName.trim())
          }
          return true
        } else {
          alert(res.error || '이름 변경에 실패했습니다.')
          return false
        }
      }
    } catch (err) {
      console.error('Rename error:', err)
      alert(String(err))
      return false
    }
    set({ renamingFile: null })
    return false
  },

  // --- Tabs Management ---
  addTab: (path?: string) => {
    const activeTab = get().tabs.find((t) => t.id === get().activeTabId)
    const targetPath = path || activeTab?.path || 'C:\\'
    const newTabId = `tab-${Date.now()}`
    const newTab: ExplorerTab = {
      id: newTabId,
      path: targetPath,
      history: [targetPath],
      historyIndex: 0,
      viewMode: activeTab?.viewMode || 'details',
      thumbnailSize: activeTab?.thumbnailSize || 120
    }

    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTabId: newTabId
    }))

    get().loadDirectory(targetPath)
  },

  closeTab: (tabId: string) => {
    const { tabs, activeTabId } = get()
    if (tabs.length <= 1) return // Don't close last tab

    const tabToClose = tabs.find((t) => t.id === tabId)
    if (tabToClose?.path) {
      closedTabsHistory.push(tabToClose.path)
    }

    const newTabs = tabs.filter((t) => t.id !== tabId)
    let newActiveId = activeTabId

    if (activeTabId === tabId) {
      const closedIndex = tabs.findIndex((t) => t.id === tabId)
      const nextTab = newTabs[Math.min(closedIndex, newTabs.length - 1)]
      newActiveId = nextTab.id
      get().loadDirectory(nextTab.path)
    }

    set({ tabs: newTabs, activeTabId: newActiveId })
  },

  setActiveTab: (tabId: string) => {
    const tab = get().tabs.find((t) => t.id === tabId)
    if (!tab) return
    onFolderNavigationHook()
    set({ activeTabId: tabId })
    get().loadDirectory(tab.path)
  },

  setTabPath: async (tabId: string, newPath: string) => {
    onFolderNavigationHook()
    set((state) => ({
      tabs: state.tabs.map((t) => {
        if (t.id !== tabId) return t
        const newHistory = [...t.history.slice(0, t.historyIndex + 1), newPath]
        return {
          ...t,
          path: newPath,
          history: newHistory,
          historyIndex: newHistory.length - 1
        }
      })
    }))

    if (get().activeTabId === tabId) {
      await get().loadDirectory(newPath)
    }
  },

  navigateBack: async () => {
    const { tabs, activeTabId } = get()
    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (!activeTab || activeTab.historyIndex <= 0) return

    const newIndex = activeTab.historyIndex - 1
    const prevPath = activeTab.history[newIndex]

    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === activeTabId ? { ...t, path: prevPath, historyIndex: newIndex } : t
      )
    }))

    await get().loadDirectory(prevPath)
  },

  navigateForward: async () => {
    const { tabs, activeTabId } = get()
    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (!activeTab || activeTab.historyIndex >= activeTab.history.length - 1) return

    const newIndex = activeTab.historyIndex + 1
    const nextPath = activeTab.history[newIndex]

    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === activeTabId ? { ...t, path: nextPath, historyIndex: newIndex } : t
      )
    }))

    await get().loadDirectory(nextPath)
  },

  navigateUp: async () => {
    const { tabs, activeTabId, setTabPath } = get()
    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (!activeTab) return
    const cur = activeTab.path.replace(/[\\/]+$/, '')
    const lastSlash = Math.max(cur.lastIndexOf('\\'), cur.lastIndexOf('/'))
    if (lastSlash > 0) {
      const parentPath = cur.slice(0, lastSlash)
      const normalizedParent = parentPath.endsWith(':') ? `${parentPath}\\` : parentPath
      if (normalizedParent.toLowerCase() !== activeTab.path.toLowerCase()) {
        await setTabPath(activeTabId, normalizedParent)
      }
    } else if (lastSlash === 0 && cur.length > 1) {
      await setTabPath(activeTabId, `${cur.slice(0, 1)}:\\`)
    }
  },

  openSelectedFolder: async () => {
    const { selectedFile, activeTabId, setTabPath } = get()
    if (selectedFile && selectedFile.isDirectory) {
      await setTabPath(activeTabId, selectedFile.path)
    }
  },

  refreshCurrentTab: async () => {
    const { viewSource, tabs, activeTabId, loadDirectory } = get()
    if (viewSource !== 'folder') {
      await onRefreshVirtualViewHook()
      return
    }
    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (activeTab) {
      await loadDirectory(activeTab.path)
    }
  },

  refreshCurrentTabSilent: async () => {
    const { viewSource, tabs, activeTabId, loadDirectory } = get()
    if (viewSource !== 'folder') {
      await onRefreshVirtualViewHook()
      return
    }
    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (activeTab) {
      await loadDirectory(activeTab.path, { silent: true })
    }
  },

  setTabViewMode: (mode: 'details' | 'grid') => {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === state.activeTabId ? { ...t, viewMode: mode } : t))
    }))
  },

  setThumbnailSize: (size: number) => {
    const clamped = Math.max(60, Math.min(260, size))
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === state.activeTabId ? { ...t, thumbnailSize: clamped } : t
      )
    }))
  },

  setSort: (column: SortColumn, direction?: SortDirection) => {
    const { sortColumn, sortDirection, files } = get()
    const newDirection =
      direction ?? (sortColumn === column && sortDirection === 'asc' ? 'desc' : 'asc')

    const sortedFiles = sortFileEntries(files, column, newDirection)

    const selectedFile = get().selectedFile
    const newSelectedIndex = selectedFile
      ? sortedFiles.findIndex((f) => f.path === selectedFile.path)
      : -1

    set({
      sortColumn: column,
      sortDirection: newDirection,
      files: sortedFiles,
      selectedFileIndex: newSelectedIndex >= 0 ? newSelectedIndex : sortedFiles.length > 0 ? 0 : -1,
      selectedFile: newSelectedIndex >= 0 ? sortedFiles[newSelectedIndex] : sortedFiles[0] || null
    })
  },

  toggleSortDirection: () => {
    const { sortColumn, sortDirection } = get()
    get().setSort(sortColumn, sortDirection === 'asc' ? 'desc' : 'asc')
  },

  // --- Directory & File Listing ---
  loadDirectory: async (dirPath: string, options?: { silent?: boolean }) => {
    const seq = ++currentLoadSeq
    const silent = Boolean(options?.silent)

    if (!silent) {
      set({
        isLoadingFiles: true,
        loadProgress: { folderPath: dirPath, loaded: 0, total: 0, percent: 0 },
        viewSource: 'folder'
      })
    }
    try {
      let entries: FileEntry[] = []
      if (typeof window !== 'undefined' && window.electronAPI?.readDirectory) {
        entries = await window.electronAPI.readDirectory(dirPath)
      } else {
        // Fallback placeholder files when electronAPI is not available
        entries = [
          {
            name: 'sample_photo_01.jpg',
            path: `${dirPath}\\sample_photo_01.jpg`,
            isDirectory: false,
            size: 2450000,
            mtime: Date.now() - 3600000,
            extension: 'jpg',
            type: 'image'
          },
          {
            name: 'vacation_clip.mp4',
            path: `${dirPath}\\vacation_clip.mp4`,
            isDirectory: false,
            size: 45600000,
            mtime: Date.now() - 86400000,
            extension: 'mp4',
            type: 'video'
          },
          {
            name: 'Documents',
            path: `${dirPath}\\Documents`,
            isDirectory: true,
            size: 0,
            mtime: Date.now() - 172800000,
            extension: '',
            type: 'folder'
          }
        ]
      }

      if (seq !== currentLoadSeq) return
      if (silent && get().viewSource !== 'folder') return

      const trashedKeys = getTrashedKeysHook()
      const visibleEntries =
        trashedKeys.size > 0
          ? entries.filter((e) => !trashedKeys.has(normalizePathKey(e.path)))
          : entries

      // Sort files based on current sort settings
      const { sortColumn, sortDirection, selectedFile, selectedFilePaths } = get()
      const sorted = sortFileEntries(visibleEntries, sortColumn, sortDirection)

      if (silent) {
        const preservedIdx = selectedFile
          ? sorted.findIndex((f) => normalizePathKey(f.path) === normalizePathKey(selectedFile.path))
          : -1
        const validSet = new Set(sorted.map((f) => getEntrySelectionKey(f)))
        const keptSelection = new Set(
          Array.from(selectedFilePaths).filter((k) => validSet.has(k))
        )
        const nextIndex =
          preservedIdx >= 0 ? preservedIdx : sorted.length > 0 ? 0 : -1
        const nextFile = nextIndex >= 0 ? sorted[nextIndex] : null
        if (keptSelection.size === 0 && nextFile) {
          keptSelection.add(getEntrySelectionKey(nextFile))
        }
        set({
          files: sorted,
          selectedFileIndex: nextIndex,
          selectedFile: nextFile,
          selectedFilePaths: keptSelection,
          isLoadingFiles: false,
          loadProgress: null
        })
      } else {
        const newIndex = sorted.length > 0 ? 0 : -1
        const firstItem = newIndex >= 0 ? sorted[newIndex] : null
        set({
          viewSource: 'folder',
          files: sorted,
          selectedFileIndex: newIndex,
          selectedFile: firstItem,
          selectedFilePaths: firstItem ? new Set([getEntrySelectionKey(firstItem)]) : new Set(),
          isLoadingFiles: false,
          loadProgress: null
        })
      }
    } catch (err) {
      if (seq !== currentLoadSeq) return
      console.error('Failed to load directory:', err)
      set({
        viewSource: 'folder',
        files: [],
        selectedFileIndex: -1,
        selectedFile: null,
        selectedFilePaths: new Set(),
        isLoadingFiles: false,
        loadProgress: null
      })
    }
  },

  setVirtualFileList: (
    entries: FileEntry[],
    source: 'tags' | 'bookmarks' | 'trash',
    preserveSelectionPath?: string
  ) => {
    const { sortColumn, sortDirection, selectedFile } = get()
    const sorted = sortFileEntries(entries, sortColumn, sortDirection)
    const targetKey =
      preserveSelectionPath ?? (selectedFile ? getEntrySelectionKey(selectedFile) : undefined)

    let nextIndex = sorted.length > 0 ? 0 : -1
    if (targetKey && sorted.length > 0) {
      let foundIdx = sorted.findIndex((f) => getEntrySelectionKey(f) === targetKey)
      if (foundIdx < 0) {
        const rawTargetKey = normalizePathKey(targetKey.split('::bm::')[0])
        foundIdx = sorted.findIndex((f) => normalizePathKey(f.path) === rawTargetKey)
      }
      if (foundIdx >= 0) nextIndex = foundIdx
    }

    const nextFile = nextIndex >= 0 ? sorted[nextIndex] : null
    set({
      viewSource: source,
      files: sorted,
      selectedFileIndex: nextIndex,
      selectedFile: nextFile,
      selectedFilePaths: nextFile ? new Set([getEntrySelectionKey(nextFile)]) : new Set(),
      isLoadingFiles: false
    })
  },

  exitVirtualViewAndReloadFolder: async () => {
    onFolderNavigationHook()
    const activeTab = get().tabs.find((t) => t.id === get().activeTabId)
    if (activeTab) {
      await get().loadDirectory(activeTab.path)
    } else {
      set({ viewSource: 'folder' })
    }
  },

  removeFilesFromCurrentView: (pathsToRemove: Set<string>) => {
    const { files, selectedFileIndex } = get()
    const removeKeys = new Set(Array.from(pathsToRemove).map((p) => normalizePathKey(p)))
    const remaining = files.filter((f) => !removeKeys.has(normalizePathKey(f.path)))
    const nextIndex = remaining.length > 0 ? Math.min(selectedFileIndex, remaining.length - 1) : -1
    const nextFile = nextIndex >= 0 ? remaining[nextIndex] : null

    set({
      files: remaining,
      selectedFileIndex: nextIndex,
      selectedFile: nextFile,
      selectedFilePaths: nextFile ? new Set([getEntrySelectionKey(nextFile)]) : new Set()
    })
  },

  clearActivePreviewIfTrashed: (trashedKeys: Set<string>) => {
    const { selectedFile, selectedFilePaths } = get()
    if (selectedFile && trashedKeys.has(normalizePathKey(selectedFile.path))) {
      const nextPaths = new Set(
        Array.from(selectedFilePaths).filter(
          (p) => !trashedKeys.has(normalizePathKey(p.split('::bm::')[0]))
        )
      )
      set({
        selectedFile: null,
        selectedFileIndex: -1,
        selectedFilePaths: nextPaths
      })
    }
  },

  selectFile: (index: number, options?: { toggle?: boolean; range?: boolean }) => {
    const { files, selectedFileIndex, selectedFilePaths } = get()
    if (index < 0 || index >= files.length) return
    const targetFile = files[index]
    const targetKey = getEntrySelectionKey(targetFile)

    const newSet = new Set(selectedFilePaths)

    if (options?.toggle) {
      if (newSet.has(targetKey)) {
        newSet.delete(targetKey)
      } else {
        newSet.add(targetKey)
      }
    } else if (options?.range && selectedFileIndex >= 0) {
      const start = Math.min(selectedFileIndex, index)
      const end = Math.max(selectedFileIndex, index)
      for (let i = start; i <= end; i++) {
        newSet.add(getEntrySelectionKey(files[i]))
      }
    } else {
      newSet.clear()
      newSet.add(targetKey)
    }

    set({
      selectedFileIndex: index,
      selectedFile: targetFile,
      selectedFilePaths: newSet
    })
  },

  selectFileByName: (name: string) => {
    const { files } = get()
    const index = files.findIndex((f) => f.name === name)
    if (index !== -1) {
      get().selectFile(index)
    }
  },

  selectAll: () => {
    const { files } = get()
    const allPaths = new Set(files.map((f) => getEntrySelectionKey(f)))
    set({ selectedFilePaths: allPaths })
  },

  clearSelection: () => {
    set({ selectedFilePaths: new Set() })
  },

  setSelectionKeys: (keys: Set<string>) => {
    set({ selectedFilePaths: keys })
  },

  commitMarqueeSelection: (keys: Set<string>, primaryIndex?: number) => {
    const { files } = get()
    if (keys.size === 0) {
      set({ selectedFilePaths: new Set() })
      return
    }
    let idx =
      primaryIndex !== undefined &&
      primaryIndex >= 0 &&
      primaryIndex < files.length &&
      keys.has(getEntrySelectionKey(files[primaryIndex]))
        ? primaryIndex
        : files.findIndex((f) => keys.has(getEntrySelectionKey(f)))

    if (idx < 0 && files.length > 0) idx = 0
    set({
      selectedFilePaths: keys,
      selectedFileIndex: idx,
      selectedFile: idx >= 0 ? files[idx] : null
    })
  },

  setGridColumns: (cols: number) => {
    set({ gridColumns: Math.max(1, cols) })
  },

  navigateGrid: (dir: 'up' | 'down' | 'left' | 'right') => {
    const { files, selectedFileIndex, gridColumns, selectFile } = get()
    if (files.length === 0) return
    const cur = selectedFileIndex >= 0 ? selectedFileIndex : 0
    let nextIdx = cur

    if (dir === 'left') nextIdx = Math.max(0, cur - 1)
    else if (dir === 'right') nextIdx = Math.min(files.length - 1, cur + 1)
    else if (dir === 'up') nextIdx = Math.max(0, cur - gridColumns)
    else if (dir === 'down') nextIdx = Math.min(files.length - 1, cur + gridColumns)

    selectFile(nextIdx)
  },

  nextFile: () => {
    get().navigateGrid('right')
  },

  prevFile: () => {
    get().navigateGrid('left')
  },

  copyToClipboard: (isCut = false) => {
    const { files, selectedFilePaths, selectedFile } = get()
    let targetFiles = deduplicateByPath(
      files.filter((f) => selectedFilePaths.has(getEntrySelectionKey(f)))
    )
    if (targetFiles.length === 0 && selectedFile) {
      targetFiles = [selectedFile]
    }
    if (targetFiles.length === 0) return

    set({
      clipboard: {
        files: targetFiles,
        op: isCut ? 'cut' : 'copy'
      }
    })
    onToastHook(
      `${targetFiles.length}개 항목 ${isCut ? '잘라내기됨' : '복사됨'} (대상 폴더 탭에서 Ctrl+V)`
    )
  },

  clearClipboard: () => {
    set({ clipboard: null })
  },

  pasteFromClipboard: async () => {
    const { clipboard, tabs, activeTabId, viewSource, selectedFile } = get()
    if (!clipboard || clipboard.files.length === 0) return
    if (viewSource !== 'folder') {
      onToastHook('폴더 탭으로 이동한 뒤 붙여넣기(Ctrl+V)를 실행해주세요.')
      return
    }
    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (!activeTab || !activeTab.path) return

    const destDir = activeTab.path
    const isCut = clipboard.op === 'cut'
    const sourcePaths = clipboard.files.map((f) => f.path)

    // Release active media preview if cutting a currently playing file or its parent folder
    if (isCut && selectedFile) {
      const selKey = normalizePathKey(selectedFile.path)
      const hitsPreview = clipboard.files.some((f) => {
        const k = normalizePathKey(f.path)
        return selKey === k || selKey.startsWith(`${k}\\`) || selKey.startsWith(`${k}/`)
      })
      if (hitsPreview) {
        get().clearActivePreviewIfTrashed(new Set([selKey]))
        await new Promise((r) => setTimeout(r, 120))
      }
    }

    if (isCut) {
      set({ clipboard: null })
    }

    await useTransferStore.getState().startTransfer({
      action: isCut ? 'move' : 'copy',
      sourcePaths,
      targetDir: destDir,
      resolution: 'rename'
    })
  },

  // --- Target Slots ---
  loadTargetSlots: async () => {
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.getTargetSlots) {
        const slots = await window.electronAPI.getTargetSlots()
        if (slots) {
          set({ slots: { ...initialSlots, ...slots } })
        }
      }
    } catch (e) {
      console.warn('Failed to load target slots from backend:', e)
    }
  },

  setTargetSlot: async (slotId: number, path: string, name?: string) => {
    const folderName = name || path.split('\\').pop() || path.split('/').pop() || path
    const updated = {
      ...get().slots,
      [slotId]: { id: slotId, path, name: folderName }
    }
    set({ slots: updated })

    try {
      if (typeof window !== 'undefined' && window.electronAPI?.saveTargetSlots) {
        await window.electronAPI.saveTargetSlots(updated)
      }
    } catch (e) {
      console.error('Failed to save target slots:', e)
    }
  },

  removeTargetSlot: async (slotId: number) => {
    const updated = { ...get().slots, [slotId]: null }
    set({ slots: updated })

    try {
      if (typeof window !== 'undefined' && window.electronAPI?.saveTargetSlots) {
        await window.electronAPI.saveTargetSlots(updated)
      }
    } catch (e) {
      console.error('Failed to save target slots:', e)
    }
  },

  setHighlightedSlot: (slotId: number, type: 'move' | 'copy') => {
    const { highlightTimer } = get()
    if (highlightTimer) {
      clearTimeout(highlightTimer)
    }

    set({
      highlightedSlot: { slotId, type, timestamp: Date.now() },
      highlightTimer: setTimeout(() => {
        set({ highlightedSlot: null, highlightTimer: null })
      }, 1000)
    })
  },

  // --- File Moving / Copying (Supports Batch Multiple Selection) ---
  moveSelectedFileToSlot: async (slotId: number) => {
    const { slots, selectedFile, selectedFileIndex, files, selectedFilePaths } = get()
    const targetSlot = slots[slotId]
    if (!targetSlot) return

    let targetFiles = deduplicateByPath(
      files.filter((f) => selectedFilePaths.has(getEntrySelectionKey(f)))
    )
    if (targetFiles.length === 0 && selectedFile) {
      targetFiles = [selectedFile]
    }
    if (targetFiles.length === 0) {
      console.log(`Slot ${slotId}: no files selected`)
      return
    }

    const policy = useSettingsStore.getState().settings.conflictPolicy
    get().setHighlightedSlot(slotId, 'move')
    const movedPaths = new Set<string>()

    for (const file of targetFiles) {
      try {
        if (typeof window !== 'undefined' && window.electronAPI?.moveFile) {
          const res = await window.electronAPI.moveFile(file.path, targetSlot.path, policy)

          if (res.conflict && policy === 'ask') {
            set({
              pendingConflict: {
                file,
                slot: targetSlot,
                isCopy: false,
                destinationPath: res.destinationPath || targetSlot.path
              }
            })
            break
          }

          if (res.success) {
            movedPaths.add(file.path)
            useUndoStore.getState().pushUndoAction({
              id: `undo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              type: 'move',
              sourcePath: file.path,
              destinationPath: res.destinationPath,
              timestamp: Date.now(),
              slotNumber: slotId
            })
          }
        } else {
          movedPaths.add(file.path)
        }
      } catch (err) {
        console.error('Failed to move file:', err)
      }
    }

    if (movedPaths.size > 0) {
      const remainingFiles = files.filter((f) => !movedPaths.has(f.path))
      const nextIndex = Math.min(selectedFileIndex, remainingFiles.length - 1)
      const nextFile = nextIndex >= 0 ? remainingFiles[nextIndex] : null

      set({
        files: remainingFiles,
        selectedFileIndex: nextIndex,
        selectedFile: nextFile,
        selectedFilePaths: nextFile ? new Set([getEntrySelectionKey(nextFile)]) : new Set()
      })
    }
  },

  copySelectedFileToSlot: async (slotId: number) => {
    const { slots, selectedFile, files, selectedFilePaths } = get()
    const targetSlot = slots[slotId]
    if (!targetSlot) return

    let targetFiles = deduplicateByPath(
      files.filter((f) => selectedFilePaths.has(getEntrySelectionKey(f)))
    )
    if (targetFiles.length === 0 && selectedFile) {
      targetFiles = [selectedFile]
    }
    if (targetFiles.length === 0) return

    const policy = useSettingsStore.getState().settings.conflictPolicy
    get().setHighlightedSlot(slotId, 'copy')

    for (const file of targetFiles) {
      try {
        if (typeof window !== 'undefined' && window.electronAPI?.copyFile) {
          const res = await window.electronAPI.copyFile(file.path, targetSlot.path, policy)

          if (res.conflict && policy === 'ask') {
            set({
              pendingConflict: {
                file,
                slot: targetSlot,
                isCopy: true,
                destinationPath: res.destinationPath || targetSlot.path
              }
            })
            break
          }

          if (res.success) {
            useUndoStore.getState().pushUndoAction({
              id: `undo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              type: 'copy',
              sourcePath: file.path,
              destinationPath: res.destinationPath,
              timestamp: Date.now(),
              slotNumber: slotId
            })
          }
        }
      } catch (err) {
        console.error('Failed to copy file:', err)
      }
    }
  },

  resolveConflict: async (resolution: ConflictResolution, rememberForSession?: boolean) => {
    const { pendingConflict, files, selectedFileIndex } = get()
    if (!pendingConflict) return

    if (rememberForSession) {
      await useSettingsStore.getState().updateSettings({ conflictPolicy: resolution })
    }

    const { file, slot, isCopy } = pendingConflict
    set({ pendingConflict: null })

    try {
      if (typeof window !== 'undefined' && window.electronAPI) {
        const apiMethod = isCopy ? window.electronAPI.copyFile : window.electronAPI.moveFile
        const res = await apiMethod(file.path, slot.path, resolution)

        if (res.success && !res.skipped) {
          get().setHighlightedSlot(slot.id, isCopy ? 'copy' : 'move')
          useUndoStore.getState().pushUndoAction({
            id: `undo-${Date.now()}`,
            type: isCopy ? 'copy' : 'move',
            sourcePath: file.path,
            destinationPath: res.destinationPath,
            timestamp: Date.now(),
            slotNumber: slot.id
          })

          if (!isCopy) {
            const remainingFiles = files.filter((f) => f.path !== file.path)
            const nextIndex = Math.min(selectedFileIndex, remainingFiles.length - 1)
            set({
              files: remainingFiles,
              selectedFileIndex: nextIndex,
              selectedFile: nextIndex >= 0 ? remainingFiles[nextIndex] : null
            })
          }
        }
      }
    } catch (e) {
      console.error('Error resolving conflict:', e)
    }
  },

  cancelConflict: () => set({ pendingConflict: null }),

  // Assign selected folder to next empty slot (1~18)
  assignSelectedFolderToNextEmptySlot: async () => {
    const { selectedFile, slots, setTargetSlot, setHighlightedSlot } = get()
    if (!selectedFile || !selectedFile.isDirectory) {
      return false
    }

    // Find first empty slot among 1..18
    let emptySlotId: number | null = null
    for (let id = 1; id <= 18; id++) {
      if (!slots[id]) {
        emptySlotId = id
        break
      }
    }

    if (!emptySlotId) {
      alert('타겟 폴더 슬롯(1~18)이 모두 채워져 있습니다. 슬롯을 비우거나 기존 슬롯을 교체해주세요.')
      return false
    }

    await setTargetSlot(emptySlotId, selectedFile.path, selectedFile.name)
    setHighlightedSlot(emptySlotId, 'copy')
    return true
  },

  // Preset management
  presets: [],

  loadPresets: async () => {
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.getPresets) {
        const list = await window.electronAPI.getPresets()
        set({ presets: list || [] })
      } else {
        const local = localStorage.getItem('fast_media_presets')
        if (local) {
          set({ presets: JSON.parse(local) })
        }
      }
    } catch (e) {
      console.error('Failed to load presets:', e)
    }
  },

  saveCurrentAsPreset: async (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return false

    const { tabs, activeTabId, slots, presets } = get()
    const activeTab = tabs.find((t) => t.id === activeTabId)
    const currentFolderPath = activeTab?.path || 'C:\\'

    const newPreset: PresetConfig = {
      id: `preset-${Date.now()}`,
      name: trimmed,
      createdAt: Date.now(),
      folderPath: currentFolderPath,
      targetSlots: { ...slots }
    }

    const updated = [newPreset, ...presets.filter((p) => p.name !== trimmed)]
    set({ presets: updated })

    try {
      if (typeof window !== 'undefined' && window.electronAPI?.savePresets) {
        await window.electronAPI.savePresets(updated)
      } else {
        localStorage.setItem('fast_media_presets', JSON.stringify(updated))
      }
      return true
    } catch (e) {
      console.error('Failed to save preset:', e)
      return false
    }
  },

  applyPreset: async (preset: PresetConfig) => {
    const { setTabPath, activeTabId } = get()

    // 1. Set current folder path
    if (preset.folderPath) {
      await setTabPath(activeTabId, preset.folderPath)
    }

    // 2. Set target slots
    if (preset.targetSlots) {
      set({ slots: { ...preset.targetSlots } })
      try {
        if (typeof window !== 'undefined' && window.electronAPI?.saveTargetSlots) {
          await window.electronAPI.saveTargetSlots(preset.targetSlots)
        }
      } catch (e) {
        console.error('Failed to persist preset slots:', e)
      }
    }
  },

  deletePreset: async (presetId: string) => {
    const updated = get().presets.filter((p) => p.id !== presetId)
    set({ presets: updated })
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.savePresets) {
        await window.electronAPI.savePresets(updated)
      } else {
        localStorage.setItem('fast_media_presets', JSON.stringify(updated))
      }
    } catch (e) {
      console.error('Failed to delete preset:', e)
    }
  },

  // Tab navigation helpers
  nextTab: () => {
    const { tabs, activeTabId, setActiveTab } = get()
    if (tabs.length <= 1) return
    const curIdx = tabs.findIndex((t) => t.id === activeTabId)
    const nextIdx = (curIdx + 1) % tabs.length
    setActiveTab(tabs[nextIdx].id)
  },

  prevTab: () => {
    const { tabs, activeTabId, setActiveTab } = get()
    if (tabs.length <= 1) return
    const curIdx = tabs.findIndex((t) => t.id === activeTabId)
    const prevIdx = (curIdx - 1 + tabs.length) % tabs.length
    setActiveTab(tabs[prevIdx].id)
  },

  closeCurrentTab: () => {
    const { tabs, activeTabId, closeTab } = get()
    if (tabs.length > 1) {
      closeTab(activeTabId)
    }
  },

  reopenLastClosedTab: () => {
    const lastPath = closedTabsHistory.pop()
    if (lastPath) {
      get().addTab(lastPath)
    }
  },

  createNewFolderInCurrentTab: async (name?: string) => {
    const { tabs, activeTabId, refreshCurrentTab, selectFileByName } = get()
    const activeTab = tabs.find((t) => t.id === activeTabId)
    if (!activeTab) return false

    const defaultName = name || '새 폴더'
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.createFolder) {
        const res = await window.electronAPI.createFolder(activeTab.path, defaultName)
        if (res.success) {
          await refreshCurrentTab()
          selectFileByName(defaultName)
          // Automatically start renaming the new folder
          setTimeout(() => {
            get().startRename()
          }, 100)
          return true
        } else {
          // If already exists, prompt user
          const userInput = window.prompt('폴더 이름을 입력하세요:', defaultName)
          if (userInput && userInput.trim()) {
            const retry = await window.electronAPI.createFolder(activeTab.path, userInput.trim())
            if (retry.success) {
              await refreshCurrentTab()
              selectFileByName(userInput.trim())
              return true
            } else {
              alert(retry.error || '새 폴더 생성에 실패했습니다.')
            }
          }
        }
      }
    } catch (err) {
      console.error('Failed to create folder:', err)
    }
    return false
  }
}))
