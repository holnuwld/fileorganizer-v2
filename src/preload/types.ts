export type FileEntry = {
  name: string
  path: string
  isDirectory: boolean
  size: number
  mtime: number // timestamp
  extension: string
  type: 'image' | 'video' | 'folder' | 'other'
  entryKey?: string
  bookmarkId?: string
  bookmarkStartTime?: number
  bookmarkEndTime?: number
  bookmarkLabel?: string
}

export type DriveInfo = {
  path: string
  name: string
}

export type TargetFolderSlot = {
  id: number // 1 ~ 18
  path: string
  name: string
}

export type ConflictResolution = 'ask' | 'overwrite' | 'skip' | 'rename'

export type PresetConfig = {
  id: string
  name: string
  createdAt: number
  folderPath: string
  targetSlots: Record<number, TargetFolderSlot | null>
}

export type AppMode = 'move' | 'tag'

export type TagFilterLogic = 'type-and-within-or' | 'all-and' | 'any-or'

export type WindowBounds = {
  width: number
  height: number
  x?: number
  y?: number
  isMaximized?: boolean
}

export type Workspace = {
  id: string
  name: string
  folders: string[]
  createdAt: number
  lastIndexedAt?: number
}

export type TagScope = 'file' | 'bookmark'

export type TagType = {
  id: string
  name: string
  color: string
  order: number
  scope?: TagScope
  showOnThumbnail?: boolean
}

export type Tag = {
  id: string
  name: string
  typeId: string
  color?: string
  order?: number
  scope?: TagScope
  createdAt: number
}

export type TagSlotPreset = {
  id: string
  name: string
  createdAt: number
  scope?: TagScope
  slots: Record<number, string | null>
}

export type VideoBookmark = {
  id: string
  startTime: number
  endTime?: number
  label?: string
  tagIds?: string[]
  createdAt: number
}

export type CustomThumbnailEntry = {
  path: string
  updatedAt: number
}

export type TempTrashItem = FileEntry & {
  deletedAt: number
}

export type IndexedFileEntry = FileEntry & {
  workspaceFolder: string
}

export type IndexResult = {
  workspaceId: string
  totalFiles: number
  addedCount: number
  removedCount: number
  relinkedCount?: number
  durationMs: number
  indexedAt: number
}

export type FolderLoadProgress = {
  folderPath: string
  loaded: number
  total: number
  percent: number
}

export type FingerprintMetadata = {
  fingerprint: string
  size: number
  lastPath: string
  updatedAt: number
}

export type EmptyTrashResult = {
  deletedCount: number
  failedItems: { path: string; error: string }[]
}

export type TagDatabaseState = {
  workspaces: Workspace[]
  activeWorkspaceId: string | null
  tagTypes: TagType[]
  tags: Tag[]
  fileTags: Record<string, string[]>
  knownFiles: Record<string, FileEntry>
  tagSlots: Record<number, string | null>
  bookmarkTagSlots?: Record<number, string | null>
  tagSlotPresets: TagSlotPreset[]
  bookmarks: Record<string, VideoBookmark[]>
  tempTrash: TempTrashItem[]
  indexedFiles: Record<string, IndexedFileEntry[]>
  customThumbnails: Record<string, CustomThumbnailEntry>
  fileFingerprints?: Record<string, string>
  fingerprintMetadata?: Record<string, FingerprintMetadata>
}

export type Settings = {
  // Appearance
  theme: 'dark' | 'light'

  // v2 Mode & Options
  appMode: AppMode
  playFromBookmark: boolean
  tagFilterLogic: TagFilterLogic
  fileTagFilterLogic?: TagFilterLogic
  bookmarkTagFilterLogic?: TagFilterLogic

  // Settings schema version for safe defaults migration
  settingsVersion?: number

  // Video settings
  autoPlayVideo: boolean
  videoMuted: boolean
  videoVolume: number // 0 ~ 1
  seekFrames?: number // Frame-step count (default: 1)
  seekSecCtrl: number // Tier 1 sec (default: 5, ArrowLeft/Right)
  seekSecShift: number // Tier 2 sec (default: 15, Shift+ArrowLeft/Right)
  seekSecCtrlAlt: number // Tier 3 sec (default: 60, Alt+ArrowLeft/Right)
  seekSecExtra?: number // Tier 4 sec (default: 180, Ctrl+Alt+ArrowLeft/Right)

  // File operations
  conflictPolicy: ConflictResolution

  // Custom hotkeys (Key binding string representation, e.g. "Space", "Ctrl+Z", "F2", "Ctrl+Alt+1", etc.)
  hotkeys: {
    moveSlot1: string
    moveSlot2: string
    moveSlot3: string
    moveSlot4: string
    moveSlot5: string
    moveSlot6: string
    moveSlot7: string
    moveSlot8: string
    moveSlot9: string
    moveSlot10: string
    moveSlot11: string
    moveSlot12: string
    moveSlot13: string
    moveSlot14: string
    moveSlot15: string
    moveSlot16: string
    moveSlot17: string
    moveSlot18: string
    copySlot1: string
    copySlot2: string
    copySlot3: string
    copySlot4: string
    copySlot5: string
    copySlot6: string
    copySlot7: string
    copySlot8: string
    copySlot9: string
    copySlot10: string
    copySlot11: string
    copySlot12: string
    copySlot13: string
    copySlot14: string
    copySlot15: string
    copySlot16: string
    copySlot17: string
    copySlot18: string
    playPause: string
    muteToggle: string
    undo: string
    redo: string
    rename: string
    refresh: string
    assignNextSlot: string // e.g. "Ctrl+Shift+ArrowUp"
    bookmarkNew?: string // e.g. "V"
    bookmark: string
    bookmarkEnd: string
    bookmarkRange?: string
    setThumbnail: string
    seekBackFrame?: string
    seekForwardFrame?: string
    seekBackX: string
    seekForwardX: string
    seekBackY: string
    seekForwardY: string
    seekBackZ: string
    seekForwardZ: string
    seekBackW?: string
    seekForwardW?: string
    deleteToTrash: string
    reindex: string
    toggleMode: string
  }
  renameFile?: (
    oldPath: string,
    newName: string
  ) => Promise<{ success: boolean; newPath?: string; error?: string }>
}

export type UndoAction = {
  id: string
  type: 'move' | 'copy'
  sourcePath: string
  destinationPath: string
  timestamp: number
  slotNumber?: number
}

export type FileOperationResult = {
  success: boolean
  action: 'move' | 'copy'
  sourcePath: string
  destinationPath: string
  error?: string
  skipped?: boolean
  conflict?: boolean
}

export type VideoDecodeMode = 'hw-direct' | 'sw-ffmpeg'

export type ColorStandard = 'bt709' | 'bt601' | 'srgb'

export type VideoProbeInfo = {
  filePath: string
  codecName: string
  pixelFormat: string
  colorSpace: string
  colorPrimaries: string
  colorTransfer: string
  colorRange: string
  width: number
  height: number
  fps: number
  durationSec: number
  hasAudio: boolean
  audioCodec?: string
  recommendedMode: VideoDecodeMode
  reason: string
  targetColorStandard: ColorStandard
  needsColorCorrection: boolean
  needsTimestampRepair: boolean
  streamUrl?: string
}

export type TransferStatus = 'running' | 'completed' | 'cancelled' | 'error'

export type TransferProgress = {
  id: string
  action: 'copy' | 'move'
  status: TransferStatus
  targetDir: string
  currentFileName: string
  completedFiles: number
  totalFiles: number
  copiedBytes: number
  totalBytes: number
  percent: number
  bytesPerSec: number
  etaSeconds: number | null
  error?: string
  movedPairs?: { sourcePath: string; destinationPath: string }[]
  copiedPairs?: { sourcePath: string; destinationPath: string }[]
}
