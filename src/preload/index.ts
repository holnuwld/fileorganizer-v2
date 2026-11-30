import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import {
  FileEntry,
  DriveInfo,
  TargetFolderSlot,
  ConflictResolution,
  Settings,
  UndoAction,
  FileOperationResult,
  PresetConfig,
  TagDatabaseState,
  Workspace,
  IndexResult,
  TagType,
  Tag,
  TagScope,
  TagSlotPreset,
  VideoBookmark,
  TempTrashItem,
  EmptyTrashResult,
  CustomThumbnailEntry,
  FolderLoadProgress,
  VideoProbeInfo,
  TransferProgress
} from './types'

export type CustomElectronAPI = {
  // Drive & Folder queries
  getDrives: () => Promise<DriveInfo[]>
  getFolderTree: (dirPath: string) => Promise<FileEntry[]>
  getFolderContents: (
    dirPath: string,
    sortBy?: 'isDirectory' | 'name' | 'mtime' | 'size',
    sortOrder?: 'asc' | 'desc'
  ) => Promise<FileEntry[]>
  readDirectory: (dirPath: string) => Promise<FileEntry[]>

  // File operations
  createFolder: (
    parentPath: string,
    folderName: string
  ) => Promise<{ success: boolean; path?: string; error?: string }>
  renameFile: (
    oldPath: string,
    newName: string
  ) => Promise<{ success: boolean; newPath?: string; error?: string }>
  moveFile: (
    sourcePath: string,
    targetDirPath: string,
    resolution?: ConflictResolution,
    slotNumber?: number
  ) => Promise<FileOperationResult>
  copyFile: (
    sourcePath: string,
    targetDirPath: string,
    resolution?: ConflictResolution,
    slotNumber?: number
  ) => Promise<FileOperationResult>

  // Undo engine
  undoOperation: (
    action: UndoAction
  ) => Promise<FileOperationResult & { undoneAction?: UndoAction }>
  undoAction: () => Promise<FileOperationResult & { undoneAction?: UndoAction }>
  getUndoHistory: () => Promise<UndoAction[]>
  redoAction: () => Promise<FileOperationResult & { redoneAction?: UndoAction }>
  getRedoHistory: () => Promise<UndoAction[]>

  // Native Thumbnail
  getFileThumbnail: (
    filePath: string,
    maxSize?: { width: number; height: number }
  ) => Promise<string | null>

  // Presets
  getPresets: () => Promise<PresetConfig[]>
  savePresets: (presets: PresetConfig[]) => Promise<boolean>

  // Store & Settings
  getSettings: () => Promise<Settings>
  saveSettings: (settings: Partial<Settings>) => Promise<boolean>
  getTargetSlots: () => Promise<TargetFolderSlot[]>
  saveTargetSlots: (
    slots: TargetFolderSlot[] | Record<number, TargetFolderSlot | null>
  ) => Promise<boolean>

  // Native Dialogs & Shell
  selectFolder: () => Promise<string | null>
  showItemInFolder: (filePath: string) => Promise<void>
  openFileLocation: (filePath: string) => Promise<void>
  openPath: (filePath: string) => Promise<string>

  // v2 Tag Database, Workspaces, Bookmarks & Temp Trash
  getTagDbState: () => Promise<TagDatabaseState>
  createWorkspace: (name: string, folders: string[]) => Promise<Workspace>
  updateWorkspace: (
    id: string,
    patch: { name?: string; folders?: string[] }
  ) => Promise<Workspace | null>
  deleteWorkspace: (id: string) => Promise<boolean>
  setActiveWorkspace: (id: string | null) => Promise<boolean>
  reindexWorkspace: (workspaceId: string) => Promise<IndexResult>
  createTagType: (name: string, color: string, scope?: TagScope) => Promise<TagType>
  updateTagType: (
    id: string,
    patch: { name?: string; color?: string; order?: number; showOnThumbnail?: boolean }
  ) => Promise<TagType | null>
  deleteTagType: (id: string) => Promise<boolean>
  reorderTagTypes: (orderedIds: string[]) => Promise<TagType[]>
  createTag: (name: string, typeId: string, color?: string, scope?: TagScope) => Promise<Tag>
  updateTag: (
    id: string,
    patch: { name?: string; typeId?: string; color?: string }
  ) => Promise<Tag | null>
  deleteTag: (id: string) => Promise<boolean>
  reorderTags: (updates: { id: string; typeId: string; order: number }[]) => Promise<Tag[]>
  applyTagToFiles: (
    files: FileEntry[],
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ) => Promise<{ actionPerformed: 'add' | 'remove'; updatedPaths: string[] }>
  clearTagsFromFiles: (files: FileEntry[]) => Promise<string[]>
  cycleTagTypeOnFiles: (
    files: FileEntry[],
    typeId: string
  ) => Promise<{ appliedTag: Tag | null; updatedPaths: string[]; clearedType?: boolean }>
  restoreFileTagsSnapshot: (entries: { file: FileEntry; tagIds: string[] }[]) => Promise<boolean>
  saveTagSlots: (
    slots: Record<number, string | null>,
    scope?: TagScope
  ) => Promise<Record<number, string | null>>
  saveTagSlotPreset: (
    name: string,
    slots: Record<number, string | null>,
    scope?: TagScope
  ) => Promise<TagSlotPreset>
  deleteTagSlotPreset: (id: string) => Promise<boolean>
  addBookmark: (
    filePath: string,
    input: { startTime: number; endTime?: number; label?: string }
  ) => Promise<VideoBookmark>
  updateBookmark: (
    filePath: string,
    bookmarkId: string,
    patch: { startTime?: number; endTime?: number | null; label?: string }
  ) => Promise<VideoBookmark | null>
  deleteBookmark: (filePath: string, bookmarkId: string) => Promise<boolean>
  clearBookmarksForFile: (filePath: string) => Promise<boolean>
  applyTagToBookmark: (
    filePath: string,
    bookmarkId: string,
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ) => Promise<{ actionPerformed: 'add' | 'remove'; bookmark: VideoBookmark | null }>
  cycleTagTypeOnBookmark: (
    filePath: string,
    bookmarkId: string,
    typeId: string
  ) => Promise<{ appliedTag: Tag | null; bookmark: VideoBookmark | null; clearedType?: boolean }>
  setBookmarkTags: (
    filePath: string,
    bookmarkId: string,
    tagIds: string[]
  ) => Promise<VideoBookmark | null>
  setCustomThumbnail: (filePath: string, dataUrl: string) => Promise<CustomThumbnailEntry | null>
  moveToTempTrash: (items: FileEntry[]) => Promise<TempTrashItem[]>
  restoreFromTempTrash: (filePaths: string[]) => Promise<TempTrashItem[]>
  restoreAllTempTrash: () => Promise<TempTrashItem[]>
  emptyTempTrash: () => Promise<EmptyTrashResult>

  // v2.2 Hybrid video pipeline & event subscriptions
  probeVideo: (filePath: string) => Promise<VideoProbeInfo>
  onFolderLoadProgress: (cb: (progress: FolderLoadProgress) => void) => () => void
  onDbRelinked: (
    cb: (payload: { relinkedCount: number; updatedPaths: string[]; silent?: boolean }) => void
  ) => () => void

  // Background Chunked File Transfers
  startTransfer: (request: {
    action: 'copy' | 'move'
    sourcePaths: string[]
    targetDir: string
    resolution?: ConflictResolution
  }) => Promise<TransferProgress>
  cancelTransfer: (jobId?: string) => Promise<boolean>
  getActiveTransfer: () => Promise<TransferProgress | null>
  onTransferProgress: (cb: (progress: TransferProgress) => void) => () => void

  // Media helper
  getMediaUrl: (filePath: string) => string
}

// Custom APIs for renderer
export const customApi: CustomElectronAPI = {
  // Drive & Folder queries
  getDrives: (): Promise<DriveInfo[]> => ipcRenderer.invoke('fs:getDrives'),
  getFolderTree: (dirPath: string): Promise<FileEntry[]> =>
    ipcRenderer.invoke('fs:getFolderTree', dirPath),
  getFolderContents: (
    dirPath: string,
    sortBy: 'isDirectory' | 'name' | 'mtime' | 'size' = 'name',
    sortOrder: 'asc' | 'desc' = 'asc'
  ): Promise<FileEntry[]> => ipcRenderer.invoke('fs:getFolderContents', dirPath, sortBy, sortOrder),
  readDirectory: (dirPath: string): Promise<FileEntry[]> =>
    ipcRenderer.invoke('fs:readDirectory', dirPath),

  // File operations
  createFolder: (
    parentPath: string,
    folderName: string
  ): Promise<{ success: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('fs:createFolder', parentPath, folderName),
  renameFile: (
    oldPath: string,
    newName: string
  ): Promise<{ success: boolean; newPath?: string; error?: string }> =>
    ipcRenderer.invoke('fs:renameFile', oldPath, newName),
  moveFile: (
    sourcePath: string,
    targetDirPath: string,
    resolution: ConflictResolution = 'ask',
    slotNumber?: number
  ): Promise<FileOperationResult> =>
    ipcRenderer.invoke('fs:moveFile', sourcePath, targetDirPath, resolution, slotNumber),
  copyFile: (
    sourcePath: string,
    targetDirPath: string,
    resolution: ConflictResolution = 'ask',
    slotNumber?: number
  ): Promise<FileOperationResult> =>
    ipcRenderer.invoke('fs:copyFile', sourcePath, targetDirPath, resolution, slotNumber),

  // Undo engine
  undoOperation: (
    action: UndoAction
  ): Promise<FileOperationResult & { undoneAction?: UndoAction }> =>
    ipcRenderer.invoke('fs:undoOperation', action),
  undoAction: (): Promise<FileOperationResult & { undoneAction?: UndoAction }> =>
    ipcRenderer.invoke('fs:undoAction'),
  getUndoHistory: (): Promise<UndoAction[]> => ipcRenderer.invoke('fs:getUndoHistory'),
  redoAction: (): Promise<FileOperationResult & { redoneAction?: UndoAction }> =>
    ipcRenderer.invoke('fs:redoAction'),
  getRedoHistory: (): Promise<UndoAction[]> => ipcRenderer.invoke('fs:getRedoHistory'),

  // Native Thumbnail
  getFileThumbnail: (
    filePath: string,
    maxSize: { width: number; height: number } = { width: 320, height: 240 }
  ): Promise<string | null> => ipcRenderer.invoke('fs:getFileThumbnail', filePath, maxSize),

  // Presets
  getPresets: (): Promise<PresetConfig[]> => ipcRenderer.invoke('store:getPresets'),
  savePresets: (presets: PresetConfig[]): Promise<boolean> =>
    ipcRenderer.invoke('store:savePresets', presets),

  // Store & Settings
  getSettings: (): Promise<Settings> => ipcRenderer.invoke('store:getSettings'),
  saveSettings: (settings: Partial<Settings>): Promise<boolean> =>
    ipcRenderer.invoke('store:saveSettings', settings),
  getTargetSlots: (): Promise<TargetFolderSlot[]> => ipcRenderer.invoke('store:getTargetSlots'),
  saveTargetSlots: (
    slots: TargetFolderSlot[] | Record<number, TargetFolderSlot | null>
  ): Promise<boolean> => ipcRenderer.invoke('store:saveTargetSlots', slots),

  // Native Dialogs & Shell
  selectFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:selectFolder'),
  showItemInFolder: (filePath: string): Promise<void> =>
    ipcRenderer.invoke('shell:showItemInFolder', filePath),
  openFileLocation: (filePath: string): Promise<void> =>
    ipcRenderer.invoke('shell:openFileLocation', filePath),
  openPath: (filePath: string): Promise<string> => ipcRenderer.invoke('shell:openPath', filePath),

  // v2 Tag Database, Workspaces, Bookmarks & Temp Trash
  getTagDbState: (): Promise<TagDatabaseState> => ipcRenderer.invoke('db:getState'),
  createWorkspace: (name: string, folders: string[]): Promise<Workspace> =>
    ipcRenderer.invoke('workspace:create', name, folders),
  updateWorkspace: (
    id: string,
    patch: { name?: string; folders?: string[] }
  ): Promise<Workspace | null> => ipcRenderer.invoke('workspace:update', id, patch),
  deleteWorkspace: (id: string): Promise<boolean> => ipcRenderer.invoke('workspace:delete', id),
  setActiveWorkspace: (id: string | null): Promise<boolean> =>
    ipcRenderer.invoke('workspace:setActive', id),
  reindexWorkspace: (workspaceId: string): Promise<IndexResult> =>
    ipcRenderer.invoke('workspace:reindex', workspaceId),
  createTagType: (name: string, color: string, scope?: TagScope): Promise<TagType> =>
    ipcRenderer.invoke('tagType:create', name, color, scope),
  updateTagType: (
    id: string,
    patch: { name?: string; color?: string; order?: number }
  ): Promise<TagType | null> => ipcRenderer.invoke('tagType:update', id, patch),
  deleteTagType: (id: string): Promise<boolean> => ipcRenderer.invoke('tagType:delete', id),
  reorderTagTypes: (orderedIds: string[]): Promise<TagType[]> =>
    ipcRenderer.invoke('tagType:reorder', orderedIds),
  createTag: (name: string, typeId: string, color?: string, scope?: TagScope): Promise<Tag> =>
    ipcRenderer.invoke('tag:create', name, typeId, color, scope),
  updateTag: (
    id: string,
    patch: { name?: string; typeId?: string; color?: string }
  ): Promise<Tag | null> => ipcRenderer.invoke('tag:update', id, patch),
  deleteTag: (id: string): Promise<boolean> => ipcRenderer.invoke('tag:delete', id),
  reorderTags: (updates: { id: string; typeId: string; order: number }[]): Promise<Tag[]> =>
    ipcRenderer.invoke('tag:reorder', updates),
  applyTagToFiles: (
    files: FileEntry[],
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ): Promise<{ actionPerformed: 'add' | 'remove'; updatedPaths: string[] }> =>
    ipcRenderer.invoke('tag:applyToFiles', files, tagId, action),
  clearTagsFromFiles: (files: FileEntry[]): Promise<string[]> =>
    ipcRenderer.invoke('tag:clearFromFiles', files),
  cycleTagTypeOnFiles: (
    files: FileEntry[],
    typeId: string
  ): Promise<{ appliedTag: Tag | null; updatedPaths: string[] }> =>
    ipcRenderer.invoke('tag:cycleTypeOnFiles', files, typeId),
  restoreFileTagsSnapshot: (entries: { file: FileEntry; tagIds: string[] }[]): Promise<boolean> =>
    ipcRenderer.invoke('tag:restoreFileTagsSnapshot', entries),
  saveTagSlots: (
    slots: Record<number, string | null>,
    scope?: TagScope
  ): Promise<Record<number, string | null>> => ipcRenderer.invoke('tag:saveSlots', slots, scope),
  saveTagSlotPreset: (
    name: string,
    slots: Record<number, string | null>,
    scope?: TagScope
  ): Promise<TagSlotPreset> => ipcRenderer.invoke('tag:savePreset', name, slots, scope),
  deleteTagSlotPreset: (id: string): Promise<boolean> =>
    ipcRenderer.invoke('tag:deletePreset', id),
  addBookmark: (
    filePath: string,
    input: { startTime: number; endTime?: number; label?: string }
  ): Promise<VideoBookmark> => ipcRenderer.invoke('bookmark:add', filePath, input),
  updateBookmark: (
    filePath: string,
    bookmarkId: string,
    patch: { startTime?: number; endTime?: number | null; label?: string }
  ): Promise<VideoBookmark | null> =>
    ipcRenderer.invoke('bookmark:update', filePath, bookmarkId, patch),
  deleteBookmark: (filePath: string, bookmarkId: string): Promise<boolean> =>
    ipcRenderer.invoke('bookmark:delete', filePath, bookmarkId),
  clearBookmarksForFile: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke('bookmark:clearFile', filePath),
  applyTagToBookmark: (
    filePath: string,
    bookmarkId: string,
    tagId: string,
    action: 'add' | 'remove' | 'toggle'
  ): Promise<{ actionPerformed: 'add' | 'remove'; bookmark: VideoBookmark | null }> =>
    ipcRenderer.invoke('bookmark:applyTag', filePath, bookmarkId, tagId, action),
  cycleTagTypeOnBookmark: (
    filePath: string,
    bookmarkId: string,
    typeId: string
  ): Promise<{ appliedTag: Tag | null; bookmark: VideoBookmark | null }> =>
    ipcRenderer.invoke('bookmark:cycleType', filePath, bookmarkId, typeId),
  setBookmarkTags: (
    filePath: string,
    bookmarkId: string,
    tagIds: string[]
  ): Promise<VideoBookmark | null> =>
    ipcRenderer.invoke('bookmark:setTags', filePath, bookmarkId, tagIds),
  setCustomThumbnail: (
    filePath: string,
    dataUrl: string
  ): Promise<CustomThumbnailEntry | null> =>
    ipcRenderer.invoke('thumbnail:setCustom', filePath, dataUrl),
  moveToTempTrash: (items: FileEntry[]): Promise<TempTrashItem[]> =>
    ipcRenderer.invoke('trash:moveToTemp', items),
  restoreFromTempTrash: (filePaths: string[]): Promise<TempTrashItem[]> =>
    ipcRenderer.invoke('trash:restore', filePaths),
  restoreAllTempTrash: (): Promise<TempTrashItem[]> => ipcRenderer.invoke('trash:restoreAll'),
  emptyTempTrash: (): Promise<EmptyTrashResult> => ipcRenderer.invoke('trash:empty'),

  // v2.2 Hybrid video pipeline & event subscriptions
  probeVideo: (filePath: string): Promise<VideoProbeInfo> =>
    ipcRenderer.invoke('video:probe', filePath),
  onFolderLoadProgress: (cb: (progress: FolderLoadProgress) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: FolderLoadProgress) => {
      cb(progress)
    }
    ipcRenderer.on('fs:loadProgress', listener)
    return () => {
      ipcRenderer.removeListener('fs:loadProgress', listener)
    }
  },
  onDbRelinked: (
    cb: (payload: { relinkedCount: number; updatedPaths: string[]; silent?: boolean }) => void
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { relinkedCount: number; updatedPaths: string[]; silent?: boolean }
    ) => {
      cb(payload)
    }
    ipcRenderer.on('db:relinked', listener)
    return () => {
      ipcRenderer.removeListener('db:relinked', listener)
    }
  },

  // Background Chunked File Transfers
  startTransfer: (request: {
    action: 'copy' | 'move'
    sourcePaths: string[]
    targetDir: string
    resolution?: ConflictResolution
  }): Promise<TransferProgress> => ipcRenderer.invoke('transfer:start', request),
  cancelTransfer: (jobId?: string): Promise<boolean> =>
    ipcRenderer.invoke('transfer:cancel', jobId),
  getActiveTransfer: (): Promise<TransferProgress | null> =>
    ipcRenderer.invoke('transfer:getActive'),
  onTransferProgress: (cb: (progress: TransferProgress) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: TransferProgress) => {
      cb(progress)
    }
    ipcRenderer.on('transfer:progress', listener)
    return () => {
      ipcRenderer.removeListener('transfer:progress', listener)
    }
  },

  // Media helper
  getMediaUrl: (filePath: string): string => {
    const normalized = filePath.replace(/\\/g, '/')
    const encoded = encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F')
    return `media://local/${encoded}`
  }
}

// Expose safe Electron APIs to renderer
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('electronAPI', customApi)
    contextBridge.exposeInMainWorld('api', customApi)
  } catch (error) {
    console.error('[preload] contextBridge error:', error)
  }
} else {
  // @ts-ignore fallback when context isolation is disabled
  window.electron = electronAPI
  // @ts-ignore fallback
  window.electronAPI = customApi
  // @ts-ignore fallback
  window.api = customApi
}
