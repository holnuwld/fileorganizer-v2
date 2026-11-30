import { ipcMain, dialog, shell, nativeImage } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fsService } from './fs-service'
import { storeService } from './store'
import { tagDbService } from './tag-db'
import { videoPipelineService } from './video-pipeline'
import { transferManager } from './transfer-manager'
import {
  ConflictResolution,
  FileEntry,
  DriveInfo,
  FileOperationResult,
  Settings,
  TargetFolderSlot,
  UndoAction,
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
  VideoProbeInfo,
  TransferProgress
} from '../preload/types'

const MAX_THUMBNAIL_CONCURRENCY = 2
let activeThumbnailTasks = 0
const thumbnailQueue: Array<() => void> = []

function enqueueThumbnailTask<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = async () => {
      activeThumbnailTasks++
      try {
        const res = await fn()
        resolve(res)
      } catch (err) {
        reject(err)
      } finally {
        activeThumbnailTasks--
        const next = thumbnailQueue.shift()
        if (next) {
          setImmediate(next)
        }
      }
    }

    if (activeThumbnailTasks < MAX_THUMBNAIL_CONCURRENCY) {
      void run()
    } else {
      thumbnailQueue.push(() => {
        void run()
      })
    }
  })
}

/**
 * Register all IPC handlers using ipcMain.handle
 */
export function registerIpcHandlers(): void {
  // --- Filesystem Operations ---
  ipcMain.handle('fs:getDrives', async (): Promise<DriveInfo[]> => {
    return await fsService.getDrives()
  })

  ipcMain.handle('fs:getFolderTree', async (_event, dirPath: string): Promise<FileEntry[]> => {
    return await fsService.getFolderTree(dirPath)
  })

  const canSendTo = (sender?: Electron.WebContents): boolean =>
    Boolean(
      sender &&
        typeof sender.send === 'function' &&
        (typeof sender.isDestroyed !== 'function' || !sender.isDestroyed())
    )

  let reconcileInFlight = false
  let pendingReconcileJob: { sender: Electron.WebContents; entries: FileEntry[] } | null = null

  const triggerBackgroundRelink = (sender: Electron.WebContents, entries: FileEntry[]): void => {
    pendingReconcileJob = { sender, entries }
    if (reconcileInFlight) return

    const pump = async () => {
      reconcileInFlight = true
      try {
        while (pendingReconcileJob) {
          const job = pendingReconcileJob
          pendingReconcileJob = null
          try {
            const relink = await tagDbService.reconcileFilesByFingerprint(job.entries)
            if (relink.relinkedCount > 0 && canSendTo(job.sender)) {
              job.sender.send('db:relinked', relink)
            }
          } catch (err) {
            console.warn('[ipc] Background fingerprint relink check failed:', err)
          }
        }
      } finally {
        reconcileInFlight = false
      }
    }

    setImmediate(() => {
      void pump()
    })
  }

  const loadFolderWithProgressAndRelink = async (
    sender: Electron.WebContents,
    dirPath: string,
    sortBy: 'isDirectory' | 'name' | 'mtime' | 'size' = 'name',
    sortOrder: 'asc' | 'desc' = 'asc'
  ): Promise<FileEntry[]> => {
    const entries = await fsService.getFolderContents(
      dirPath,
      sortBy,
      sortOrder,
      (loaded, total, percent) => {
        if (canSendTo(sender)) {
          sender.send('fs:loadProgress', { folderPath: dirPath, loaded, total, percent })
        }
      }
    )
    // Run fingerprint reconciliation asynchronously after returning directory entries
    triggerBackgroundRelink(sender, entries)
    return entries
  }

  ipcMain.handle(
    'fs:getFolderContents',
    async (
      event,
      dirPath: string,
      sortBy: 'isDirectory' | 'name' | 'mtime' | 'size' = 'name',
      sortOrder: 'asc' | 'desc' = 'asc'
    ): Promise<FileEntry[]> => {
      return await loadFolderWithProgressAndRelink(event.sender, dirPath, sortBy, sortOrder)
    }
  )

  // Alias for getFolderContents to match renderer's readDirectory call
  ipcMain.handle('fs:readDirectory', async (event, dirPath: string): Promise<FileEntry[]> => {
    return await loadFolderWithProgressAndRelink(event.sender, dirPath)
  })

  ipcMain.handle(
    'fs:createFolder',
    async (
      _event,
      parentPath: string,
      folderName: string
    ): Promise<{ success: boolean; path?: string; error?: string }> => {
      return await fsService.createFolder(parentPath, folderName)
    }
  )

  const notifyPathChanged = (
    sender: Electron.WebContents,
    oldPath: string,
    newPath: string
  ): void => {
    const changed = tagDbService.handleFilePathChanged(oldPath, newPath)
    if (changed && canSendTo(sender)) {
      sender.send('db:relinked', { relinkedCount: 0, updatedPaths: [newPath], silent: true })
    }
  }

  ipcMain.handle(
    'fs:renameFile',
    async (
      event,
      oldPath: string,
      newName: string
    ): Promise<{ success: boolean; newPath?: string; error?: string }> => {
      const res = await fsService.renameFile(oldPath, newName)
      if (res.success && res.newPath) {
        notifyPathChanged(event.sender, oldPath, res.newPath)
      }
      return res
    }
  )

  ipcMain.handle(
    'fs:moveFile',
    async (
      event,
      sourcePath: string,
      targetDirPath: string,
      resolution: ConflictResolution = 'ask',
      slotNumber?: number
    ): Promise<FileOperationResult> => {
      const res = await fsService.moveFile(sourcePath, targetDirPath, resolution, slotNumber)
      if (res.success && !res.skipped && res.destinationPath) {
        notifyPathChanged(event.sender, sourcePath, res.destinationPath)
      }
      return res
    }
  )

  ipcMain.handle(
    'fs:copyFile',
    async (
      _event,
      sourcePath: string,
      targetDirPath: string,
      resolution: ConflictResolution = 'ask',
      slotNumber?: number
    ): Promise<FileOperationResult> => {
      return await fsService.copyFile(sourcePath, targetDirPath, resolution, slotNumber)
    }
  )

  ipcMain.handle(
    'fs:undoOperation',
    async (
      event,
      action: UndoAction
    ): Promise<FileOperationResult & { undoneAction?: UndoAction }> => {
      const res = await fsService.undoOperation(action)
      if (res.success && action.type === 'move' && res.sourcePath && res.destinationPath) {
        notifyPathChanged(event.sender, res.sourcePath, res.destinationPath)
      }
      return res
    }
  )

  ipcMain.handle(
    'fs:undoAction',
    async (event): Promise<FileOperationResult & { undoneAction?: UndoAction }> => {
      const res = await fsService.undoLatestAction()
      if (res.success && res.undoneAction?.type === 'move' && res.sourcePath && res.destinationPath) {
        notifyPathChanged(event.sender, res.sourcePath, res.destinationPath)
      }
      return res
    }
  )

  ipcMain.handle('fs:getUndoHistory', async (): Promise<UndoAction[]> => {
    return storeService.getUndoHistory()
  })

  ipcMain.handle(
    'fs:redoAction',
    async (event): Promise<FileOperationResult & { redoneAction?: UndoAction }> => {
      const res = await fsService.redoLatestAction()
      if (res.success && res.redoneAction?.type === 'move' && res.sourcePath && res.destinationPath) {
        notifyPathChanged(event.sender, res.sourcePath, res.destinationPath)
      }
      return res
    }
  )

  ipcMain.handle('fs:getRedoHistory', async (): Promise<UndoAction[]> => {
    return storeService.getRedoHistory()
  })

  // Native Windows Shell Thumbnail generation (throttled to avoid starving IPC)
  ipcMain.handle(
    'fs:getFileThumbnail',
    async (
      _event,
      filePath: string,
      maxSize: { width: number; height: number } = { width: 320, height: 240 }
    ): Promise<string | null> => {
      return enqueueThumbnailTask(async () => {
        try {
          if (nativeImage && typeof nativeImage.createThumbnailFromPath === 'function') {
            const thumb = await nativeImage.createThumbnailFromPath(filePath, {
              width: maxSize.width,
              height: maxSize.height
            })
            if (thumb && !thumb.isEmpty()) {
              return thumb.toDataURL()
            }
          }
        } catch {
          // Fallback silently if format has no OS shell thumbnail
        }
        return null
      })
    }
  )

  // --- Configuration & Store Operations ---
  ipcMain.handle('store:getSettings', async (): Promise<Settings> => {
    return storeService.getSettings()
  })

  ipcMain.handle(
    'store:saveSettings',
    async (_event, settings: Partial<Settings>): Promise<boolean> => {
      storeService.saveSettings(settings)
      return true
    }
  )

  ipcMain.handle('store:getPresets', async () => {
    return storeService.getPresets()
  })

  ipcMain.handle('store:savePresets', async (_event, presets) => {
    storeService.savePresets(presets)
    return true
  })

  ipcMain.handle('store:getTargetSlots', async (): Promise<TargetFolderSlot[]> => {
    return storeService.getTargetSlots()
  })

  ipcMain.handle(
    'store:saveTargetSlots',
    async (
      _event,
      slots: TargetFolderSlot[] | Record<number, TargetFolderSlot | null>
    ): Promise<boolean> => {
      storeService.saveTargetSlots(slots)
      return true
    }
  )

  // --- Dialogs ---
  ipcMain.handle('dialog:selectFolder', async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog({
      title: 'Select Folder',
      properties: ['openDirectory', 'createDirectory']
    })

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    return result.filePaths[0]
  })

  // --- Shell Utilities ---
  ipcMain.handle('shell:showItemInFolder', async (_event, filePath: string): Promise<void> => {
    shell.showItemInFolder(filePath)
  })

  ipcMain.handle('shell:openFileLocation', async (_event, filePath: string): Promise<void> => {
    const normalized = path.resolve(filePath)
    if (process.platform === 'win32') {
      try {
        const targetExists = fs.existsSync(normalized)
        const args = targetExists
          ? [`/n,/select,"${normalized.replace(/"/g, '')}"`]
          : [`/n,"${path.dirname(normalized).replace(/"/g, '')}"`]
        const child = spawn('explorer.exe', args, {
          windowsVerbatimArguments: true,
          detached: true,
          stdio: 'ignore'
        })
        child.unref()
        return
      } catch {
        // Fallback to shell.showItemInFolder
      }
    }
    shell.showItemInFolder(normalized)
  })

  ipcMain.handle('shell:openPath', async (_event, filePath: string): Promise<string> => {
    return await shell.openPath(filePath)
  })

  // --- v2 Tag Database, Workspaces, Bookmarks & Temporary Trash ---
  ipcMain.handle('db:getState', async (): Promise<TagDatabaseState> => {
    return tagDbService.getState()
  })

  ipcMain.handle(
    'workspace:create',
    async (_event, name: string, folders: string[]): Promise<Workspace> => {
      return tagDbService.createWorkspace(name, folders)
    }
  )

  ipcMain.handle(
    'workspace:update',
    async (
      _event,
      id: string,
      patch: { name?: string; folders?: string[] }
    ): Promise<Workspace | null> => {
      return tagDbService.updateWorkspace(id, patch)
    }
  )

  ipcMain.handle('workspace:delete', async (_event, id: string): Promise<boolean> => {
    return tagDbService.deleteWorkspace(id)
  })

  ipcMain.handle('workspace:setActive', async (_event, id: string | null): Promise<boolean> => {
    return tagDbService.setActiveWorkspace(id)
  })

  ipcMain.handle('workspace:reindex', async (_event, workspaceId: string): Promise<IndexResult> => {
    return await tagDbService.reindexWorkspace(workspaceId)
  })

  ipcMain.handle(
    'tagType:create',
    async (_event, name: string, color: string, scope?: TagScope): Promise<TagType> => {
      return tagDbService.createTagType(name, color, scope)
    }
  )

  ipcMain.handle(
    'tagType:update',
    async (
      _event,
      id: string,
      patch: { name?: string; color?: string; order?: number; showOnThumbnail?: boolean }
    ): Promise<TagType | null> => {
      return tagDbService.updateTagType(id, patch)
    }
  )

  ipcMain.handle('tagType:delete', async (_event, id: string): Promise<boolean> => {
    return tagDbService.deleteTagType(id)
  })

  ipcMain.handle(
    'tagType:reorder',
    async (_event, orderedIds: string[]): Promise<TagType[]> => {
      return tagDbService.reorderTagTypes(orderedIds)
    }
  )

  ipcMain.handle(
    'tag:create',
    async (_event, name: string, typeId: string, color?: string, scope?: TagScope): Promise<Tag> => {
      return tagDbService.createTag(name, typeId, color, scope)
    }
  )

  ipcMain.handle(
    'tag:update',
    async (
      _event,
      id: string,
      patch: { name?: string; typeId?: string; color?: string }
    ): Promise<Tag | null> => {
      return tagDbService.updateTag(id, patch)
    }
  )

  ipcMain.handle('tag:delete', async (_event, id: string): Promise<boolean> => {
    return tagDbService.deleteTag(id)
  })

  ipcMain.handle(
    'tag:reorder',
    async (_event, updates: { id: string; typeId: string; order: number }[]): Promise<Tag[]> => {
      return tagDbService.reorderTags(updates)
    }
  )

  ipcMain.handle(
    'tag:applyToFiles',
    async (
      _event,
      files: FileEntry[],
      tagId: string,
      action: 'add' | 'remove' | 'toggle'
    ): Promise<{ actionPerformed: 'add' | 'remove'; updatedPaths: string[] }> => {
      return tagDbService.applyTagToFiles(files, tagId, action)
    }
  )

  ipcMain.handle('tag:clearFromFiles', async (_event, files: FileEntry[]): Promise<string[]> => {
    return tagDbService.clearTagsFromFiles(files)
  })

  ipcMain.handle(
    'tag:cycleTypeOnFiles',
    async (
      _event,
      files: FileEntry[],
      typeId: string
    ): Promise<{ appliedTag: Tag | null; updatedPaths: string[]; clearedType?: boolean }> => {
      return tagDbService.cycleTagTypeOnFiles(files, typeId)
    }
  )

  ipcMain.handle(
    'tag:restoreFileTagsSnapshot',
    async (_event, entries: { file: FileEntry; tagIds: string[] }[]): Promise<boolean> => {
      return tagDbService.restoreFileTagsSnapshot(entries)
    }
  )

  ipcMain.handle(
    'tag:saveSlots',
    async (
      _event,
      slots: Record<number, string | null>,
      scope?: TagScope
    ): Promise<Record<number, string | null>> => {
      return tagDbService.saveTagSlots(slots, scope)
    }
  )

  ipcMain.handle(
    'tag:savePreset',
    async (
      _event,
      name: string,
      slots: Record<number, string | null>,
      scope?: TagScope
    ): Promise<TagSlotPreset> => {
      return tagDbService.saveTagSlotPreset(name, slots, scope)
    }
  )

  ipcMain.handle('tag:deletePreset', async (_event, id: string): Promise<boolean> => {
    return tagDbService.deleteTagSlotPreset(id)
  })

  ipcMain.handle(
    'bookmark:add',
    async (
      _event,
      filePath: string,
      input: { startTime: number; endTime?: number; label?: string }
    ): Promise<VideoBookmark> => {
      return tagDbService.addBookmark(filePath, input)
    }
  )

  ipcMain.handle(
    'bookmark:update',
    async (
      _event,
      filePath: string,
      bookmarkId: string,
      patch: { startTime?: number; endTime?: number | null; label?: string }
    ): Promise<VideoBookmark | null> => {
      return tagDbService.updateBookmark(filePath, bookmarkId, patch)
    }
  )

  ipcMain.handle(
    'bookmark:delete',
    async (_event, filePath: string, bookmarkId: string): Promise<boolean> => {
      return tagDbService.deleteBookmark(filePath, bookmarkId)
    }
  )

  ipcMain.handle('bookmark:clearFile', async (_event, filePath: string): Promise<boolean> => {
    return tagDbService.clearBookmarksForFile(filePath)
  })

  ipcMain.handle(
    'bookmark:applyTag',
    async (
      _event,
      filePath: string,
      bookmarkId: string,
      tagId: string,
      action: 'add' | 'remove' | 'toggle'
    ): Promise<{ actionPerformed: 'add' | 'remove'; bookmark: VideoBookmark | null }> => {
      return tagDbService.applyTagToBookmark(filePath, bookmarkId, tagId, action)
    }
  )

  ipcMain.handle(
    'bookmark:cycleType',
    async (
      _event,
      filePath: string,
      bookmarkId: string,
      typeId: string
    ): Promise<{ appliedTag: Tag | null; bookmark: VideoBookmark | null; clearedType?: boolean }> => {
      return tagDbService.cycleTagTypeOnBookmark(filePath, bookmarkId, typeId)
    }
  )

  ipcMain.handle(
    'bookmark:setTags',
    async (
      _event,
      filePath: string,
      bookmarkId: string,
      tagIds: string[]
    ): Promise<VideoBookmark | null> => {
      return tagDbService.setBookmarkTags(filePath, bookmarkId, tagIds)
    }
  )

  ipcMain.handle(
    'thumbnail:setCustom',
    async (_event, filePath: string, dataUrl: string): Promise<CustomThumbnailEntry | null> => {
      return tagDbService.setCustomThumbnail(filePath, dataUrl)
    }
  )

  ipcMain.handle(
    'trash:moveToTemp',
    async (_event, items: FileEntry[]): Promise<TempTrashItem[]> => {
      return tagDbService.moveToTempTrash(items)
    }
  )

  ipcMain.handle(
    'trash:restore',
    async (_event, filePaths: string[]): Promise<TempTrashItem[]> => {
      return tagDbService.restoreFromTempTrash(filePaths)
    }
  )

  ipcMain.handle('trash:restoreAll', async (): Promise<TempTrashItem[]> => {
    return tagDbService.restoreAllTempTrash()
  })

  ipcMain.handle('trash:empty', async (): Promise<EmptyTrashResult> => {
    return await tagDbService.emptyTempTrash()
  })

  // --- Hybrid Video Pipeline ---
  ipcMain.handle('video:probe', async (_event, filePath: string): Promise<VideoProbeInfo> => {
    return await videoPipelineService.probeVideo(filePath)
  })

  // --- Background Chunked File Transfer Manager ---
  ipcMain.handle(
    'transfer:start',
    async (
      event,
      request: {
        action: 'copy' | 'move'
        sourcePaths: string[]
        targetDir: string
        resolution?: ConflictResolution
      }
    ): Promise<TransferProgress> => {
      const res = await transferManager.startTransfer(request, (progress) => {
        if (canSendTo(event.sender)) {
          event.sender.send('transfer:progress', progress)
        }
      })
      if (res.movedPairs && res.movedPairs.length > 0 && canSendTo(event.sender)) {
        event.sender.send('db:relinked', {
          relinkedCount: 0,
          updatedPaths: res.movedPairs.map((p) => p.destinationPath),
          silent: true
        })
      }
      return res
    }
  )

  ipcMain.handle('transfer:cancel', async (_event, jobId?: string): Promise<boolean> => {
    return transferManager.cancelTransfer(jobId)
  })

  ipcMain.handle('transfer:getActive', async (): Promise<TransferProgress | null> => {
    return transferManager.getActiveTransfer()
  })
}
