import React, { useState, useRef, useEffect } from 'react'
import {
  Folder,
  FolderUp,
  FolderPlus,
  Image as ImageIcon,
  Video as VideoIcon,
  File as FileIcon,
  Plus,
  X,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  Check,
  FolderOpen,
  Trash2,
  RotateCcw,
  Edit2,
  BookmarkCheck,
  Star,
  Tag as TagIcon,
  Shuffle,
  SkipForward,
  Copy,
  Scissors,
  ClipboardPaste
} from 'lucide-react'
import { useExplorerStore, SortColumn, getEntrySelectionKey } from '../store/useExplorerStore'
import { useTagStore, normalizePathKey, computeFolderTagStatusMap } from '../store/useTagStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { FileEntry, TagType, Tag } from '../types'

import { VideoThumbnail } from './VideoThumbnail'

function formatDuration(sec: number): string {
  if (isNaN(sec) || sec < 0) return '00:00'
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  if (h > 0) {
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}

function formatDate(timestamp: number): string {
  if (!timestamp) return '-'
  const d = new Date(timestamp)
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export const FolderContents: React.FC = () => {
  const {
    tabs,
    activeTabId,
    addTab,
    closeTab,
    setActiveTab,
    setTabPath,
    navigateBack,
    navigateForward,
    navigateUp,
    refreshCurrentTab,
    viewSource,
    files,
    selectedFileIndex,
    selectedFile,
    selectedFilePaths,
    clearSelection,
    clipboard,
    copyToClipboard,
    clearClipboard,
    pasteFromClipboard,
    selectFile,
    setSelectionKeys,
    commitMarqueeSelection,
    exitVirtualViewAndReloadFolder,
    isLoadingFiles,
    loadProgress,
    sortColumn,
    sortDirection,
    setSort,
    toggleSortDirection,
    renamingFile,
    startRename,
    cancelRename,
    commitRename,
    createNewFolderInCurrentTab
  } = useExplorerStore()

  const {
    tags,
    tagTypes,
    fileTags,
    bookmarks,
    indexedFiles,
    activeWorkspaceId,
    crossSearchFileTags,
    selectedFileTagIds,
    selectedBookmarkTagIds,
    showUntaggedOnly,
    randomPlayEnabled,
    randomRangeBookmarksOnly,
    tempTrash,
    toggleFileTagFilter,
    toggleBookmarkTagFilter,
    activateTagTab,
    activateBookmarkTab,
    clearTagFilters,
    applyTagToFiles,
    clearTagsFromFiles,
    applyTagToBookmark,
    clearTagsFromBookmarks,
    copiedTagClipboard,
    copyTagIds,
    clearCopiedTagClipboard,
    pasteTagsToFiles,
    pasteTagsToBookmarks,
    deleteBookmark,
    toggleRandomPlay,
    playNextRandom,
    setRandomRangeBookmarksOnly,
    moveFilesToTempTrash,
    restoreFromTempTrash,
    restoreAllTempTrash,
    setEmptyTrashModalOpen
  } = useTagStore()

  const { settings, setPlayFromBookmark } = useSettingsStore()

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0]
  const viewMode = activeTab?.viewMode || 'details'
  const thumbnailSize = activeTab?.thumbnailSize || 120

  const containerRef = useRef<HTMLDivElement>(null)
  const didMarqueeDragRef = useRef(false)
  const [marqueeRect, setMarqueeRect] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)
  const [isEditingPath, setIsEditingPath] = useState(false)
  const [pathInputValue, setPathInputValue] = useState('')
  const pathInputRef = useRef<HTMLInputElement>(null)

  const [renameInputValue, setRenameInputValue] = useState('')
  const renameInputRef = useRef<HTMLInputElement>(null)

  const [isSortMenuOpen, setIsSortMenuOpen] = useState(false)
  const sortMenuRef = useRef<HTMLDivElement>(null)

  const [fileContextMenu, setFileContextMenu] = useState<{
    x: number
    y: number
    file: FileEntry
  } | null>(null)
  const [bgPasteMenu, setBgPasteMenu] = useState<{ x: number; y: number } | null>(null)

  const tagMap = React.useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags])
  const typeMap = React.useMemo(() => new Map(tagTypes.map((t) => [t.id, t])), [tagTypes])
  const folderTagStatusMap = React.useMemo(
    () => computeFolderTagStatusMap(indexedFiles, activeWorkspaceId, fileTags, tempTrash),
    [indexedFiles, activeWorkspaceId, fileTags, tempTrash]
  )

  // Close context menu on outside click, Escape, or scroll
  useEffect(() => {
    if (!fileContextMenu && !bgPasteMenu) return
    const close = () => {
      setFileContextMenu(null)
      setBgPasteMenu(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    const el = containerRef.current
    el?.addEventListener('scroll', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
      el?.removeEventListener('scroll', close)
    }
  }, [fileContextMenu, bgPasteMenu])

  // Close sort menu on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setIsSortMenuOpen(false)
      }
    }
    if (isSortMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isSortMenuOpen])

  const getSortLabel = (col: SortColumn) => {
    switch (col) {
      case 'name':
        return '이름순'
      case 'mtime':
        return '수정일순'
      case 'size':
        return '크기순'
      case 'type':
        return '유형순'
      default:
        return '이름순'
    }
  }

  // Sync path input value with activeTab.path
  useEffect(() => {
    setPathInputValue(activeTab?.path || '')
  }, [activeTab?.path])

  // Focus path input when editing starts
  useEffect(() => {
    if (isEditingPath && pathInputRef.current) {
      pathInputRef.current.focus()
      pathInputRef.current.select()
    }
  }, [isEditingPath])

  // Focus rename input when renaming begins
  useEffect(() => {
    if (renamingFile) {
      setRenameInputValue(renamingFile.name)
      setTimeout(() => {
        if (renameInputRef.current) {
          renameInputRef.current.focus()
          // Select file name without extension if it's not a directory
          if (!renamingFile.isDirectory) {
            const dotIdx = renamingFile.name.lastIndexOf('.')
            if (dotIdx > 0) {
              renameInputRef.current.setSelectionRange(0, dotIdx)
              return
            }
          }
          renameInputRef.current.select()
        }
      }, 50)
    }
  }, [renamingFile])

  // Dynamic grid column count calculation for 2D keyboard navigation
  useEffect(() => {
    if (viewMode === 'details') {
      useExplorerStore.getState().setGridColumns(1)
      return
    }

    const measureGrid = () => {
      if (containerRef.current) {
        const gridEl = containerRef.current.querySelector('.grid') as HTMLElement | null
        if (gridEl) {
          const style = window.getComputedStyle(gridEl)
          const cols = style.gridTemplateColumns.split(' ').filter(Boolean).length
          if (cols > 0) {
            useExplorerStore.getState().setGridColumns(cols)
          }
        }
      }
    }

    measureGrid()
    window.addEventListener('resize', measureGrid)
    return () => window.removeEventListener('resize', measureGrid)
  }, [viewMode, thumbnailSize, files.length])

  const handlePathSubmit = () => {
    const trimmed = pathInputValue.trim()
    if (trimmed && trimmed !== activeTab?.path) {
      setTabPath(activeTabId, trimmed)
    }
    setIsEditingPath(false)
  }

  const handleRenameSubmit = async () => {
    const trimmed = renameInputValue.trim()
    if (trimmed && renamingFile && trimmed !== renamingFile.name) {
      await commitRename(trimmed)
    } else {
      cancelRename()
    }
  }

  // Auto scroll to selected item on arrow key or change
  useEffect(() => {
    if (selectedFileIndex >= 0 && containerRef.current) {
      const selectedEl = containerRef.current.querySelector(
        `[data-index="${selectedFileIndex}"]`
      ) as HTMLElement | null
      if (selectedEl) {
        selectedEl.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }
  }, [selectedFileIndex])

  const handleRowDoubleClick = (file: FileEntry) => {
    if (file.isDirectory) {
      setTabPath(activeTabId, file.path)
    }
  }

  const handleFileContextMenu = (e: React.MouseEvent, file: FileEntry, idx: number) => {
    e.preventDefault()
    e.stopPropagation()
    const key = getEntrySelectionKey(file)
    if (!selectedFilePaths.has(key)) {
      selectFile(idx)
    }
    setFileContextMenu({ x: e.clientX, y: e.clientY, file })
  }

  const getContextTargetFiles = (clickedFile: FileEntry): FileEntry[] => {
    const selected = files.filter((f) => selectedFilePaths.has(getEntrySelectionKey(f)))
    const raw = selected.length > 0 ? selected : [clickedFile]
    const seen = new Set<string>()
    return raw.filter((f) => {
      const k = normalizePathKey(f.path)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }

  const getFileTagObjects = (filePath: string) => {
    const ids = fileTags[normalizePathKey(filePath)] || []
    return ids
      .map((id) => tagMap.get(id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t))
      .sort((a, b) => {
        const orderA = typeMap.get(a.typeId)?.order ?? 999
        const orderB = typeMap.get(b.typeId)?.order ?? 999
        if (orderA !== orderB) return orderA - orderB
        return (a.order ?? a.createdAt) - (b.order ?? b.createdAt)
      })
  }

  const getEntryTagObjects = (entry: FileEntry) => {
    if (viewSource === 'bookmarks' && entry.bookmarkId) {
      const bmList = bookmarks[normalizePathKey(entry.path)] || []
      const bm = bmList.find((b) => b.id === entry.bookmarkId)
      const ids = bm?.tagIds || []
      return ids
        .map((id) => tagMap.get(id))
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
        .sort((a, b) => {
          const orderA = typeMap.get(a.typeId)?.order ?? 999
          const orderB = typeMap.get(b.typeId)?.order ?? 999
          if (orderA !== orderB) return orderA - orderB
          return (a.order ?? a.createdAt) - (b.order ?? b.createdAt)
        })
    }
    return getFileTagObjects(entry.path)
  }

  const getBookmarkRangeText = (entry: FileEntry): string => {
    const start = formatDuration(entry.bookmarkStartTime ?? 0)
    if (entry.bookmarkEndTime !== undefined && entry.bookmarkEndTime > (entry.bookmarkStartTime ?? 0)) {
      return `${start}~${formatDuration(entry.bookmarkEndTime)}`
    }
    return start
  }

  const buildDragTransfer = (e: React.DragEvent, file: FileEntry) => {
    if (viewSource === 'bookmarks' && file.bookmarkId) {
      const selectedBms = files.filter(
        (f) => f.bookmarkId && selectedFilePaths.has(getEntrySelectionKey(f))
      )
      const bmPayloadItems = (selectedBms.length > 0 ? selectedBms : [file]).map((f) => ({
        filePath: f.path,
        bookmarkId: f.bookmarkId!
      }))
      e.dataTransfer.setData('text/plain', file.path)
      e.dataTransfer.setData(
        'application/x-fmo-bookmark',
        JSON.stringify({
          filePath: file.path,
          bookmarkId: file.bookmarkId,
          items: bmPayloadItems
        })
      )
      e.dataTransfer.effectAllowed = 'copy'
      return
    }

    const rawSelected = files.filter((f) => selectedFilePaths.has(getEntrySelectionKey(f)))
    const seen = new Set<string>()
    const deduped = rawSelected.filter((f) => {
      const k = normalizePathKey(f.path)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    const dragPayload = deduped.length > 0 ? deduped : [file]
    e.dataTransfer.setData('text/plain', file.path)
    e.dataTransfer.setData(
      'application/json',
      JSON.stringify({
        path: file.path,
        name: file.name,
        isDirectory: file.isDirectory,
        items: dragPayload
      })
    )
    e.dataTransfer.effectAllowed = 'copyMove'
  }

  const handleContainerMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || renamingFile) return
    const target = e.target as HTMLElement | null
    if (!target || target.closest('button, input, select, a, thead, [data-drag-item="true"]')) {
      return
    }
    const container = containerRef.current
    if (!container) return

    const cRect = container.getBoundingClientRect()
    const startX = e.clientX - cRect.left + container.scrollLeft
    const startY = e.clientY - cRect.top + container.scrollTop
    const baseKeys =
      e.ctrlKey || e.metaKey || e.shiftKey ? new Set(selectedFilePaths) : new Set<string>()

    let isMarqueeActive = false
    let latestKeys = new Set(baseKeys)
    let latestHitIdx = -1

    const updateMarqueeHit = (clientX: number, clientY: number) => {
      const rect = container.getBoundingClientRect()
      const curX = Math.max(
        0,
        Math.min(container.scrollWidth, clientX - rect.left + container.scrollLeft)
      )
      const curY = Math.max(
        0,
        Math.min(container.scrollHeight, clientY - rect.top + container.scrollTop)
      )

      const boxLeft = Math.min(startX, curX)
      const boxTop = Math.min(startY, curY)
      const boxRight = Math.max(startX, curX)
      const boxBottom = Math.max(startY, curY)

      setMarqueeRect({
        left: boxLeft,
        top: boxTop,
        width: boxRight - boxLeft,
        height: boxBottom - boxTop
      })

      const nextKeys = new Set(baseKeys)
      let hitIdx = -1
      const itemEls = container.querySelectorAll<HTMLElement>('[data-index]')
      const curFiles = useExplorerStore.getState().files

      itemEls.forEach((el) => {
        const idxAttr = el.getAttribute('data-index')
        if (idxAttr === null) return
        const idx = Number(idxAttr)
        const item = curFiles[idx]
        if (!item) return

        const elRect = el.getBoundingClientRect()
        const elLeft = elRect.left - rect.left + container.scrollLeft
        const elTop = elRect.top - rect.top + container.scrollTop
        const elRight = elLeft + elRect.width
        const elBottom = elTop + elRect.height

        const intersects =
          elLeft <= boxRight && elRight >= boxLeft && elTop <= boxBottom && elBottom >= boxTop
        if (intersects) {
          nextKeys.add(getEntrySelectionKey(item))
          hitIdx = idx
        }
      })

      latestKeys = nextKeys
      latestHitIdx = hitIdx
      setSelectionKeys(nextKeys)
    }

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const rect = container.getBoundingClientRect()
      const dx = moveEvent.clientX - rect.left + container.scrollLeft - startX
      const dy = moveEvent.clientY - rect.top + container.scrollTop - startY

      if (!isMarqueeActive && Math.hypot(dx, dy) < 5) {
        return
      }
      isMarqueeActive = true
      didMarqueeDragRef.current = true

      if (moveEvent.clientY < rect.top + 24) {
        container.scrollTop = Math.max(0, container.scrollTop - 10)
      } else if (moveEvent.clientY > rect.bottom - 24) {
        container.scrollTop += 10
      }

      updateMarqueeHit(moveEvent.clientX, moveEvent.clientY)
    }

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      setMarqueeRect(null)

      if (isMarqueeActive) {
        commitMarqueeSelection(latestKeys, latestHitIdx >= 0 ? latestHitIdx : undefined)
        setTimeout(() => {
          didMarqueeDragRef.current = false
        }, 0)
      } else if (!target.closest('[data-index]') && !(e.ctrlKey || e.metaKey || e.shiftKey)) {
        clearSelection()
      }
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }

  const getFileBookmarkCount = (filePath: string) => {
    return (bookmarks[normalizePathKey(filePath)] || []).length
  }

  const renderSortIcon = (col: SortColumn) => {
    if (sortColumn !== col) {
      return <ArrowUpDown className="w-3 h-3 text-zinc-600 opacity-0 group-hover:opacity-100" />
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-400" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-400" />
    )
  }

  const getFileIcon = (file: FileEntry) => {
    if (file.isDirectory) {
      const folderStatus = folderTagStatusMap.get(normalizePathKey(file.path))
      const badgeState = folderStatus?.state ?? 'none'
      const badgeTitle =
        badgeState === 'complete'
          ? `태그 완료 (${folderStatus!.tagged}/${folderStatus!.total})`
          : badgeState === 'partial'
            ? `일부 태그 (${folderStatus!.tagged}/${folderStatus!.total})`
            : undefined
      return (
        <span className="relative inline-flex shrink-0" title={badgeTitle}>
          <Folder className="w-4 h-4 text-amber-400 shrink-0" />
          {badgeState !== 'none' && (
            <span
              className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-1 ring-zinc-950 ${
                badgeState === 'complete' ? 'bg-blue-500' : 'bg-amber-400'
              }`}
            />
          )}
        </span>
      )
    }
    if (file.type === 'image') return <ImageIcon className="w-4 h-4 text-emerald-400 shrink-0" />
    if (file.type === 'video') return <VideoIcon className="w-4 h-4 text-purple-400 shrink-0" />
    return <FileIcon className="w-4 h-4 text-zinc-400 shrink-0" />
  }

  return (
    <div className="flex flex-col h-full bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* 1. Multi-Tab Bar & Path Navigation Header */}
      <div className="bg-zinc-900/70 border-b border-zinc-800 flex flex-col">
        {/* Tabs Row */}
        <div className="flex items-center px-2 pt-1 gap-1 overflow-x-auto select-none no-scrollbar">
          {/* Pinned Virtual Tab: File Tags */}
          <button
            type="button"
            onClick={() => activateTagTab()}
            title="태그 탭: 선택된 파일 태그 또는 미태그 파일 보기"
            className={`group flex items-center gap-1.5 px-3 py-1.5 rounded-t-lg text-xs cursor-pointer border-t border-x transition shrink-0 ${
              viewSource === 'tags'
                ? 'bg-zinc-900 text-blue-300 border-zinc-700 font-semibold border-b border-b-zinc-900 -mb-px'
                : 'bg-zinc-950/60 text-zinc-400 border-transparent hover:bg-zinc-900/50 hover:text-zinc-200'
            }`}
          >
            <TagIcon
              className={`w-3.5 h-3.5 shrink-0 ${
                viewSource === 'tags' ? 'text-blue-400' : 'text-zinc-500'
              }`}
            />
            <span>태그</span>
            {(selectedFileTagIds.size > 0 || showUntaggedOnly) && (
              <span className="px-1 rounded bg-blue-500/20 text-blue-300 font-mono text-[10px]">
                {showUntaggedOnly ? '0' : selectedFileTagIds.size}
              </span>
            )}
          </button>

          {/* Pinned Virtual Tab: Bookmarks */}
          <button
            type="button"
            onClick={() => activateBookmarkTab()}
            title="북마크 탭: 선택된 북마크 태그 또는 북마크가 있는 영상 보기"
            className={`group flex items-center gap-1.5 px-3 py-1.5 rounded-t-lg text-xs cursor-pointer border-t border-x transition shrink-0 ${
              viewSource === 'bookmarks'
                ? 'bg-zinc-900 text-red-300 border-zinc-700 font-semibold border-b border-b-zinc-900 -mb-px'
                : 'bg-zinc-950/60 text-zinc-400 border-transparent hover:bg-zinc-900/50 hover:text-zinc-200'
            }`}
          >
            <Star
              className={`w-3.5 h-3.5 shrink-0 ${
                viewSource === 'bookmarks' ? 'text-red-400 fill-red-400' : 'text-zinc-500'
              }`}
            />
            <span>북마크</span>
            {selectedBookmarkTagIds.size > 0 && (
              <span className="px-1 rounded bg-red-500/20 text-red-300 font-mono text-[10px]">
                {selectedBookmarkTagIds.size}
              </span>
            )}
          </button>

          {/* Dynamic Folder Tabs */}
          {tabs.map((tab) => {
            const isActive = viewSource === 'folder' && tab.id === activeTabId
            const folderName = tab.path.split('\\').pop() || tab.path.split('/').pop() || tab.path

            return (
              <div
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`group flex items-center gap-2 px-3 py-1.5 rounded-t-lg text-xs cursor-pointer border-t border-x transition-all duration-100 max-w-[180px] shrink-0 ${
                  isActive
                    ? 'bg-zinc-950 border-zinc-700 text-zinc-100 font-medium'
                    : 'bg-zinc-900/40 border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/40'
                }`}
              >
                <Folder className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <span className="truncate flex-1">{folderName || 'Tab'}</span>
                {tabs.length > 1 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      closeTab(tab.id)
                    }}
                    className="opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-zinc-200 hover:bg-zinc-700/50 p-0.5 rounded transition"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )
          })}

          <button
            onClick={() => addTab()}
            title="새 탭 열기"
            className="p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 rounded transition shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Path Navigation bar */}
        <div className="flex items-center gap-2 px-3 py-1.5 bg-zinc-950/80 border-t border-zinc-800/60 text-xs">
          <div className="flex items-center gap-1 text-zinc-400">
            <button
              onClick={navigateBack}
              disabled={activeTab.historyIndex <= 0}
              className="p-1 rounded hover:bg-zinc-800 disabled:opacity-30 disabled:hover:bg-transparent transition"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={navigateForward}
              disabled={activeTab.historyIndex >= activeTab.history.length - 1}
              className="p-1 rounded hover:bg-zinc-800 disabled:opacity-30 disabled:hover:bg-transparent transition"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={refreshCurrentTab}
              title="새로고침"
              className="p-1 rounded hover:bg-zinc-800 transition"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingFiles ? 'animate-spin text-blue-400' : ''}`}
              />
            </button>
            <button
              onClick={navigateUp}
              title="상위 폴더로 이동 (Alt + ↑ / Backspace)"
              className="p-1 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white transition flex items-center gap-1"
            >
              <FolderUp className="w-3.5 h-3.5 text-amber-400" />
            </button>
            <button
              onClick={() => createNewFolderInCurrentTab()}
              title="새 폴더 만들기 (Ctrl+N)"
              className="p-1 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white transition flex items-center gap-1"
            >
              <FolderPlus className="w-3.5 h-3.5 text-blue-400" />
            </button>
          </div>

          {isEditingPath ? (
            <input
              ref={pathInputRef}
              type="text"
              value={pathInputValue}
              onChange={(e) => setPathInputValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handlePathSubmit()
                } else if (e.key === 'Escape') {
                  setPathInputValue(activeTab.path)
                  setIsEditingPath(false)
                }
              }}
              onBlur={handlePathSubmit}
              className="flex-1 bg-zinc-900 border border-blue-500 rounded px-2 py-0.5 font-mono text-[11px] text-zinc-100 outline-none"
              placeholder="경로를 입력하거나 붙여넣고 Enter를 누르세요"
            />
          ) : (
            <div
              onClick={() => setIsEditingPath(true)}
              title="클릭하여 경로 직접 입력/복사/붙여넣기"
              className="flex-1 bg-zinc-900 hover:bg-zinc-800/80 hover:border-zinc-700 border border-zinc-800 rounded px-2 py-0.5 font-mono text-[11px] text-zinc-300 truncate cursor-text transition"
            >
              {activeTab.path}
            </div>
          )}

          {/* Sorting Controls */}
          <div className="flex items-center gap-1 shrink-0">
            <div className="relative" ref={sortMenuRef}>
              <button
                type="button"
                onClick={() => setIsSortMenuOpen(!isSortMenuOpen)}
                className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white border border-zinc-800 hover:border-zinc-700 transition text-[11px]"
                title="정렬 기준 선택"
              >
                <ArrowUpDown className="w-3 h-3 text-blue-400" />
                <span>{getSortLabel(sortColumn)}</span>
                {sortDirection === 'asc' ? (
                  <ArrowUp className="w-2.5 h-2.5 text-blue-400" />
                ) : (
                  <ArrowDown className="w-2.5 h-2.5 text-blue-400" />
                )}
              </button>

              {/* Dropdown Menu */}
              {isSortMenuOpen && (
                <div className="absolute right-0 top-full mt-1 w-44 bg-zinc-900 border border-zinc-800 rounded-lg shadow-2xl py-1.5 z-50 text-xs animate-in fade-in zoom-in-95 duration-100">
                  <div className="px-2.5 py-1 text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">
                    정렬 기준
                  </div>
                  {(
                    [
                      { key: 'name', label: '이름순 (Name)' },
                      { key: 'mtime', label: '수정일순 (Date)' },
                      { key: 'size', label: '크기순 (Size)' },
                      { key: 'type', label: '유형순 (Type)' }
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => {
                        setSort(opt.key, sortDirection)
                        setIsSortMenuOpen(false)
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 hover:bg-zinc-800/80 text-left text-zinc-200 transition"
                    >
                      <span className={sortColumn === opt.key ? 'text-blue-400 font-medium' : ''}>
                        {opt.label}
                      </span>
                      {sortColumn === opt.key && <Check className="w-3.5 h-3.5 text-blue-400" />}
                    </button>
                  ))}

                  <div className="my-1 border-t border-zinc-800/80" />

                  <div className="px-2.5 py-1 text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">
                    정렬 방향
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSort(sortColumn, 'asc')
                      setIsSortMenuOpen(false)
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 hover:bg-zinc-800/80 text-left text-zinc-200 transition"
                  >
                    <span className={sortDirection === 'asc' ? 'text-blue-400 font-medium' : ''}>
                      오름차순 (Ascending)
                    </span>
                    {sortDirection === 'asc' && <Check className="w-3.5 h-3.5 text-blue-400" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSort(sortColumn, 'desc')
                      setIsSortMenuOpen(false)
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 hover:bg-zinc-800/80 text-left text-zinc-200 transition"
                  >
                    <span className={sortDirection === 'desc' ? 'text-blue-400 font-medium' : ''}>
                      내림차순 (Descending)
                    </span>
                    {sortDirection === 'desc' && <Check className="w-3.5 h-3.5 text-blue-400" />}
                  </button>
                </div>
              )}
            </div>

            {/* Quick Toggle Asc/Desc Button */}
            <button
              type="button"
              onClick={() => toggleSortDirection()}
              title={
                sortDirection === 'asc'
                  ? '내림차순으로 전환 (현재: 오름차순)'
                  : '오름차순으로 전환 (현재: 내림차순)'
              }
              className="p-1 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white border border-zinc-800 hover:border-zinc-700 transition"
            >
              {sortDirection === 'asc' ? (
                <ArrowUp className="w-3.5 h-3.5 text-blue-400" />
              ) : (
                <ArrowDown className="w-3.5 h-3.5 text-blue-400" />
              )}
            </button>
          </div>

          {selectedFilePaths.size > 1 && (
            <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-blue-950/80 border border-blue-500/50 text-[11px] text-blue-300 shrink-0">
              <span className="font-medium">{selectedFilePaths.size}개 선택됨</span>
              <button
                type="button"
                onClick={() => clearSelection()}
                className="hover:text-white p-0.5 rounded hover:bg-blue-900/50"
                title="선택 해제"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Random Play Controls */}
          <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-zinc-900/80 border border-zinc-800 shrink-0">
            <button
              type="button"
              onClick={toggleRandomPlay}
              title="현재 목록의 동영상을 랜덤으로 연속 재생"
              className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium transition ${
                randomPlayEnabled
                  ? 'bg-emerald-600 text-white shadow'
                  : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
              }`}
            >
              <Shuffle className="w-3 h-3" />
              <span>랜덤 재생</span>
            </button>
            {randomPlayEnabled && (
              <button
                type="button"
                onClick={playNextRandom}
                title="다음 랜덤 항목 재생"
                className="p-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-emerald-300 transition"
              >
                <SkipForward className="w-3 h-3" />
              </button>
            )}
            <label
              className="flex items-center gap-1 cursor-pointer text-[10px] text-zinc-300 hover:text-white select-none pl-1 border-l border-zinc-800"
              title="체크 시 시작~끝 범위가 지정된 구간 북마크만 랜덤 재생합니다"
            >
              <input
                type="checkbox"
                checked={randomRangeBookmarksOnly}
                onChange={(e) => setRandomRangeBookmarksOnly(e.target.checked)}
                className="rounded bg-zinc-950 border-zinc-700 text-red-500 focus:ring-0 cursor-pointer"
              />
              <span>구간 북마크만</span>
            </label>
          </div>

          <div className="text-[11px] text-zinc-500 font-mono shrink-0">{files.length} 항목</div>
        </div>

        {/* Virtual View Banner: File Tags / Bookmarks / Temporary Trash */}
        {(viewSource === 'tags' || viewSource === 'bookmarks') && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-t text-xs ${
              viewSource === 'bookmarks'
                ? 'bg-red-950/25 border-red-500/30'
                : 'bg-blue-950/30 border-blue-500/30'
            }`}
          >
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {viewSource === 'bookmarks' ? (
                <>
                  <span className="flex items-center gap-1 text-[11px] font-semibold text-red-300 mr-1">
                    <Star className="w-3.5 h-3.5 fill-red-400 text-red-400" />
                    <span>
                      {selectedBookmarkTagIds.size > 0
                        ? `북마크 태그 필터 (${files.length})`
                        : `전체 북마크 영상 (${files.length})`}
                    </span>
                  </span>
                  {selectedBookmarkTagIds.size === 0 && (
                    <span className="text-[11px] text-zinc-400">
                      우측 &lsquo;북마크 태그&rsquo; 탭에서 태그를 선택해 필터링하세요
                    </span>
                  )}
                  {Array.from(selectedBookmarkTagIds).map((tid) => {
                    const tag = tagMap.get(tid)
                    if (!tag) return null
                    return (
                      <span
                        key={`bt-${tid}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-red-500/60 bg-red-950/40 text-[11px] text-red-200"
                      >
                        <Star className="w-2.5 h-2.5 text-red-400 fill-red-400" />
                        <span>{tag.name}</span>
                        <button
                          type="button"
                          onClick={() => toggleBookmarkTagFilter(tid)}
                          className="text-red-300 hover:text-white ml-0.5"
                          title="북마크 필터에서 제거"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    )
                  })}
                  {crossSearchFileTags && selectedFileTagIds.size > 0 && (
                    <>
                      <span className="px-1.5 py-0 rounded bg-zinc-900 border border-zinc-700 text-[10px] font-mono text-zinc-300">
                        AND
                      </span>
                      {Array.from(selectedFileTagIds).map((tid) => {
                        const tag = tagMap.get(tid)
                        if (!tag) return null
                        const type = typeMap.get(tag.typeId)
                        const color = tag.color || type?.color || '#3b82f6'
                        return (
                          <span
                            key={`bm-ft-${tid}`}
                            style={{ borderColor: `${color}88`, backgroundColor: `${color}22` }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] text-zinc-100"
                          >
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: color }}
                            />
                            <span>{tag.name}</span>
                            <button
                              type="button"
                              onClick={() => toggleFileTagFilter(tid, true)}
                              className="text-zinc-400 hover:text-white ml-0.5"
                              title="파일 태그 교차 필터에서 제거"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        )
                      })}
                    </>
                  )}
                </>
              ) : (
                <>
                  <span className="flex items-center gap-1 text-[11px] font-semibold text-blue-300 mr-1">
                    <TagIcon className="w-3.5 h-3.5" />
                    <span>
                      {showUntaggedOnly
                        ? `미태그 파일 목록 (${files.length})`
                        : selectedFileTagIds.size > 0
                          ? `태그 필터 결과 (${files.length})`
                          : `태그 미선택 (우측에서 파일 태그 선택)`}
                    </span>
                  </span>
                  {Array.from(selectedFileTagIds).map((tid) => {
                    const tag = tagMap.get(tid)
                    if (!tag) return null
                    const type = typeMap.get(tag.typeId)
                    const color = tag.color || type?.color || '#3b82f6'
                    return (
                      <span
                        key={`ft-${tid}`}
                        style={{ borderColor: `${color}88`, backgroundColor: `${color}22` }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] text-zinc-100"
                      >
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                        <span>{tag.name}</span>
                        <button
                          type="button"
                          onClick={() => toggleFileTagFilter(tid)}
                          className="text-zinc-400 hover:text-white ml-0.5"
                          title="필터에서 제거"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    )
                  })}
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-amber-300 hover:text-amber-200 select-none">
                <input
                  type="checkbox"
                  checked={settings.playFromBookmark}
                  onChange={(e) => setPlayFromBookmark(e.target.checked)}
                  className="rounded bg-zinc-900 border-zinc-700 text-amber-500 focus:ring-0 cursor-pointer"
                />
                <BookmarkCheck className="w-3.5 h-3.5" />
                <span>북마크 위치부터 재생</span>
              </label>

              <button
                type="button"
                onClick={clearTagFilters}
                className="px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-200 transition"
              >
                폴더 보기로 돌아가기
              </button>
            </div>
          </div>
        )}

        {viewSource === 'trash' && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-red-950/30 border-t border-red-500/30 text-xs">
            <div className="flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-red-400" />
              <span className="font-semibold text-red-200">
                임시휴지통 ({tempTrash.length}개 ·{' '}
                {formatBytes(tempTrash.reduce((acc, item) => acc + (item.size || 0), 0))})
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={selectedFilePaths.size === 0}
                onClick={() => restoreFromTempTrash(Array.from(selectedFilePaths))}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-emerald-300 disabled:opacity-40 transition"
              >
                <RotateCcw className="w-3 h-3" />
                <span>선택 복원</span>
              </button>
              <button
                type="button"
                disabled={tempTrash.length === 0}
                onClick={() => restoreAllTempTrash()}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-200 disabled:opacity-40 transition"
              >
                <span>모두 복원</span>
              </button>
              <button
                type="button"
                disabled={tempTrash.length === 0}
                onClick={() => setEmptyTrashModalOpen(true)}
                className="flex items-center gap-1 px-2.5 py-0.5 rounded bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold disabled:opacity-40 transition"
              >
                <Trash2 className="w-3 h-3" />
                <span>휴지통 비우기</span>
              </button>
              <button
                type="button"
                onClick={() => exitVirtualViewAndReloadFolder()}
                className="px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-300 transition"
              >
                닫기
              </button>
            </div>
          </div>
        )}

        {/* Clipboard Action Banner (Copy / Cut waiting items) */}
        {clipboard && clipboard.files.length > 0 && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-t text-xs ${
              clipboard.op === 'cut'
                ? 'bg-amber-950/30 border-amber-500/40 text-amber-200'
                : 'bg-blue-950/30 border-blue-500/40 text-blue-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {clipboard.op === 'cut' ? (
                <Scissors className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              )}
              <span className="font-semibold shrink-0">
                {clipboard.op === 'cut' ? '잘라내기 대기' : '복사 대기'} ({clipboard.files.length}
                개):
              </span>
              <span className="truncate text-[11px] opacity-90">
                {clipboard.files[0].name}
                {clipboard.files.length > 1 ? ` 외 ${clipboard.files.length - 1}개` : ''}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={viewSource !== 'folder'}
                onClick={() => pasteFromClipboard()}
                title={
                  viewSource === 'folder'
                    ? '현재 폴더에 붙여넣기 (Ctrl+V)'
                    : '폴더 탭으로 이동한 뒤 붙여넣을 수 있습니다'
                }
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-emerald-300 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <ClipboardPaste className="w-3 h-3" />
                <span>
                  {viewSource === 'folder' ? '여기에 붙여넣기 (Ctrl+V)' : '폴더 탭에서 Ctrl+V'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => clearClipboard()}
                className="px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] text-zinc-300 transition"
              >
                취소
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. Main Contents Body (Details Table vs Thumbnail Grid + Marquee Selection) */}
      <div
        ref={containerRef}
        onMouseDown={handleContainerMouseDown}
        onContextMenu={(e) => {
          const target = e.target as HTMLElement | null
          if (target?.closest('[data-index]')) return
          if (clipboard && clipboard.files.length > 0 && viewSource === 'folder') {
            e.preventDefault()
            setFileContextMenu(null)
            setBgPasteMenu({ x: e.clientX, y: e.clientY })
          }
        }}
        className="flex-1 overflow-auto relative select-none"
      >
        {marqueeRect && marqueeRect.width > 2 && marqueeRect.height > 2 && (
          <div
            style={{
              left: marqueeRect.left,
              top: marqueeRect.top,
              width: marqueeRect.width,
              height: marqueeRect.height
            }}
            className="absolute pointer-events-none z-30 border border-blue-400 bg-blue-500/20 rounded-xs"
          />
        )}

        {isLoadingFiles ? (
          <div className="flex flex-col items-center justify-center h-full text-zinc-500 gap-2">
            <RefreshCw className="w-6 h-6 animate-spin text-blue-400" />
            <span className="text-xs">폴더 내용을 불러오는 중...</span>
          </div>
        ) : files.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-zinc-500 gap-2">
            {viewSource === 'trash' ? (
              <>
                <Trash2 className="w-10 h-10 stroke-[1.2] text-zinc-600" />
                <span className="text-xs">임시휴지통이 비어 있습니다</span>
              </>
            ) : viewSource === 'bookmarks' ? (
              <>
                <Star className="w-10 h-10 stroke-[1.2] text-zinc-600" />
                <span className="text-xs">조건에 일치하는 북마크가 없습니다</span>
              </>
            ) : viewSource === 'tags' ? (
              <>
                <TagIcon className="w-10 h-10 stroke-[1.2] text-zinc-600" />
                <span className="text-xs">선택한 태그 조건에 일치하는 파일이 없습니다</span>
              </>
            ) : (
              <>
                <Folder className="w-10 h-10 stroke-[1.2] text-zinc-600" />
                <span className="text-xs">폴더가 비어 있습니다</span>
              </>
            )}
          </div>
        ) : viewMode === 'details' ? (
          /* DETAILS VIEW: Sortable Table */
          <div className="pb-16 min-h-full">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-zinc-900 border-b border-zinc-800 text-zinc-400 select-none z-10">
                <tr>
                  <th
                    onClick={() => setSort('name')}
                    className="py-2 px-3 font-medium cursor-pointer group hover:text-zinc-200 transition"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>{viewSource === 'bookmarks' ? '동영상 / 북마크' : '이름'}</span>
                      {renderSortIcon('name')}
                    </div>
                  </th>
                  <th
                    onClick={() => setSort('size')}
                    className="py-2 px-3 font-medium cursor-pointer group hover:text-zinc-200 transition w-28 text-right"
                  >
                    <div className="flex items-center justify-end gap-1.5">
                      <span>크기</span>
                      {renderSortIcon('size')}
                    </div>
                  </th>
                  <th
                    onClick={() => setSort('type')}
                    className="py-2 px-3 font-medium cursor-pointer group hover:text-zinc-200 transition w-24"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>유형</span>
                      {renderSortIcon('type')}
                    </div>
                  </th>
                  <th
                    onClick={() => setSort('mtime')}
                    className="py-2 px-3 font-medium cursor-pointer group hover:text-zinc-200 transition w-40"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>수정된 날짜</span>
                      {renderSortIcon('mtime')}
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/40">
                {files.map((file, idx) => {
                  const entryKey = getEntrySelectionKey(file)
                  const isSelected = selectedFilePaths.has(entryKey)
                  const isCut =
                    clipboard?.op === 'cut' && clipboard.files.some((f) => f.path === file.path)
                  const entryTagList = getEntryTagObjects(file)
                  const bmCount = file.bookmarkId ? 0 : getFileBookmarkCount(file.path)
                  return (
                    <tr
                      key={entryKey}
                      data-index={idx}
                      onClick={(e) => {
                        if (didMarqueeDragRef.current) return
                        if (e.ctrlKey || e.metaKey) {
                          selectFile(idx, { toggle: true })
                        } else if (e.shiftKey) {
                          selectFile(idx, { range: true })
                        } else {
                          selectFile(idx)
                        }
                      }}
                      onDoubleClick={() => handleRowDoubleClick(file)}
                      onContextMenu={(e) => handleFileContextMenu(e, file, idx)}
                      className={`cursor-pointer transition select-none ${
                        isCut ? 'opacity-40' : ''
                      } ${
                        isSelected
                          ? 'bg-blue-600/30 text-blue-100 font-medium'
                          : 'hover:bg-zinc-800/50 text-zinc-300'
                      }`}
                    >
                      <td className="py-1.5 px-3 truncate max-w-xs">
                        <div
                          data-drag-item="true"
                          draggable={renamingFile?.path !== file.path}
                          onDragStart={(e) => buildDragTransfer(e, file)}
                          className="flex items-center gap-2 min-w-0 cursor-grab active:cursor-grabbing"
                        >
                          {getFileIcon(file)}
                          {file.bookmarkId && (
                            <span
                              title={`북마크 구간: ${getBookmarkRangeText(file)}`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded bg-red-500/20 border border-red-500/50 text-red-200 text-[10px] font-mono shrink-0"
                            >
                              <Star className="w-2.5 h-2.5 fill-red-400 text-red-400" />
                              <span>{getBookmarkRangeText(file)}</span>
                            </span>
                          )}
                          {renamingFile?.path === file.path ? (
                            <input
                              ref={renameInputRef}
                              type="text"
                              value={renameInputValue}
                              onChange={(e) => setRenameInputValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  handleRenameSubmit()
                                } else if (e.key === 'Escape') {
                                  cancelRename()
                                }
                              }}
                              onBlur={handleRenameSubmit}
                              onClick={(e) => e.stopPropagation()}
                              className="bg-zinc-900 border border-blue-500 rounded px-1.5 py-0.5 text-xs text-white outline-none w-full max-w-sm"
                            />
                          ) : (
                            <span className="truncate">{file.name}</span>
                          )}

                          {bmCount > 0 && (
                            <span
                              title={`동영상 북마크 ${bmCount}개`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-mono shrink-0"
                            >
                              <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                              <span>{bmCount}</span>
                            </span>
                          )}

                          {entryTagList.length > 0 && (
                            <div className="flex items-center gap-1 shrink-0 ml-auto">
                              {entryTagList.slice(0, 3).map((tag) => {
                                const tColor = tag.color || typeMap.get(tag.typeId)?.color || '#3b82f6'
                                return (
                                  <span
                                    key={tag.id}
                                    style={{
                                      borderColor: `${tColor}66`,
                                      backgroundColor: `${tColor}20`
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0 rounded border text-[10px] text-zinc-200"
                                  >
                                    <span
                                      className="w-1.5 h-1.5 rounded-full"
                                      style={{ backgroundColor: tColor }}
                                    />
                                    <span className="max-w-[60px] truncate">{tag.name}</span>
                                  </span>
                                )
                              })}
                              {entryTagList.length > 3 && (
                                <span className="text-[10px] text-zinc-400 font-mono">
                                  +{entryTagList.length - 3}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-1.5 px-3 text-right text-zinc-400 font-mono text-[11px]">
                        {file.isDirectory ? '-' : formatBytes(file.size)}
                      </td>
                      <td className="py-1.5 px-3 text-zinc-400 uppercase text-[10px]">
                        {file.bookmarkId ? '북마크' : file.isDirectory ? '폴더' : file.extension || file.type}
                      </td>
                      <td className="py-1.5 px-3 text-zinc-400 text-[11px] font-mono">
                        {formatDate(file.mtime)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* GRID VIEW: Scalable Thumbnails */
          <div
            className="p-3 pb-16 min-h-full grid gap-3 content-start"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(${thumbnailSize}px, 1fr))`
            }}
          >
            {files.map((file, idx) => {
              const entryKey = getEntrySelectionKey(file)
              const isSelected = selectedFilePaths.has(entryKey)
              const isCut =
                clipboard?.op === 'cut' && clipboard.files.some((f) => f.path === file.path)
              const mediaSrc =
                typeof window !== 'undefined' && window.electronAPI?.getMediaUrl
                  ? window.electronAPI.getMediaUrl(file.path)
                  : `media://local/${encodeURI(file.path.replace(/\\/g, '/'))}`
              const isTypeShownOnThumb = (tt: TagType | undefined) =>
                Boolean(
                  tt &&
                    (tt.showOnThumbnail !== undefined
                      ? tt.showOnThumbnail
                      : (tt.scope || 'file') === 'bookmark')
                )
              const entryTagList = getEntryTagObjects(file)
              const checkedTagRows: { type: TagType; tags: Tag[] }[] = []
              const rowByTypeId = new Map<string, { type: TagType; tags: Tag[] }>()
              const remainingDotTags: Tag[] = []
              for (const tag of entryTagList) {
                const tt = typeMap.get(tag.typeId)
                if (isTypeShownOnThumb(tt) && tt) {
                  let row = rowByTypeId.get(tt.id)
                  if (!row) {
                    row = { type: tt, tags: [] }
                    rowByTypeId.set(tt.id, row)
                    checkedTagRows.push(row)
                  }
                  row.tags.push(tag)
                } else {
                  remainingDotTags.push(tag)
                }
              }
              const bmCount = file.bookmarkId ? 0 : getFileBookmarkCount(file.path)

              return (
                <div
                  key={entryKey}
                  data-index={idx}
                  data-drag-item="true"
                  draggable={renamingFile?.path !== file.path}
                  onDragStart={(e) => buildDragTransfer(e, file)}
                  onClick={(e) => {
                    if (didMarqueeDragRef.current) return
                    if (e.ctrlKey || e.metaKey) {
                      selectFile(idx, { toggle: true })
                    } else if (e.shiftKey) {
                      selectFile(idx, { range: true })
                    } else {
                      selectFile(idx)
                    }
                  }}
                  onDoubleClick={() => handleRowDoubleClick(file)}
                  onContextMenu={(e) => handleFileContextMenu(e, file, idx)}
                  className={`group flex flex-col rounded-lg border overflow-hidden cursor-pointer transition-all duration-100 ${
                    isCut ? 'opacity-40' : ''
                  } ${
                    isSelected
                      ? 'border-blue-500 bg-blue-950/60 shadow-md ring-2 ring-blue-500/60 text-blue-100'
                      : 'border-zinc-800/80 bg-zinc-900/60 hover:bg-zinc-800/80 hover:border-zinc-700 text-zinc-300'
                  }`}
                >
                  {/* Thumbnail area */}
                  <div
                    style={{ height: `${thumbnailSize * 0.75}px` }}
                    className="relative bg-zinc-950/60 flex items-center justify-center overflow-hidden"
                  >
                    {file.isDirectory ? (
                      (() => {
                        const folderStatus = folderTagStatusMap.get(normalizePathKey(file.path))
                        const badgeState = folderStatus?.state ?? 'none'
                        const badgeTitle =
                          badgeState === 'complete'
                            ? `태그 완료 (${folderStatus!.tagged}/${folderStatus!.total})`
                            : badgeState === 'partial'
                              ? `일부 태그 (${folderStatus!.tagged}/${folderStatus!.total})`
                              : undefined
                        return (
                          <div
                            className="relative inline-flex items-center justify-center"
                            title={badgeTitle}
                          >
                            <Folder className="w-10 h-10 text-amber-400/80" />
                            {badgeState !== 'none' && (
                              <span
                                className={`absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-zinc-950 shadow ${
                                  badgeState === 'complete' ? 'bg-blue-500' : 'bg-amber-400'
                                }`}
                              />
                            )}
                          </div>
                        )
                      })()
                    ) : file.type === 'image' ? (
                      <img
                        src={mediaSrc}
                        alt={file.name}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        onError={(e) => {
                          // Fallback to icon on error
                          ;(e.target as HTMLElement).style.display = 'none'
                        }}
                      />
                    ) : file.type === 'video' ? (
                      <VideoThumbnail
                        filePath={file.path}
                        mediaSrc={mediaSrc}
                        alt={file.name}
                      />
                    ) : (
                      <FileIcon className="w-8 h-8 text-zinc-500" />
                    )}

                    {/* Checked TagTypes overlay: top-left, one compact line per TagType */}
                    {checkedTagRows.length > 0 && (
                      <div
                        className={`absolute top-1 left-1 ${
                          remainingDotTags.length > 0 ? 'right-9' : 'right-1'
                        } flex flex-col items-start gap-[2px] pointer-events-none z-10 overflow-hidden max-h-[calc(100%-1.5rem)]`}
                      >
                        {checkedTagRows.map(({ type: tt, tags: rowTags }) => (
                          <div
                            key={tt.id}
                            className="flex flex-wrap items-center gap-[2px] max-w-full"
                          >
                            {rowTags.map((tag) => {
                              const tColor = tag.color || tt.color || '#3b82f6'
                              return (
                                <span
                                  key={tag.id}
                                  style={{
                                    borderColor: `${tColor}cc`,
                                    backgroundColor: 'rgba(9, 9, 11, 0.84)'
                                  }}
                                  className="inline-flex items-center px-1 py-0 rounded border text-[9.5px] leading-[13px] font-medium text-zinc-100 shadow max-w-full"
                                >
                                  <span className="truncate">{tag.name}</span>
                                </span>
                              )
                            })}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Bookmark time badge OR count badge */}
                    {file.bookmarkId ? (
                      <span
                        title={`북마크 구간: ${getBookmarkRangeText(file)}`}
                        className="absolute bottom-1 left-1 inline-flex items-center gap-0.5 bg-red-950/90 border border-red-500/60 px-1.5 py-0.5 rounded text-[9px] font-mono text-red-200 z-10"
                      >
                        <Star className="w-2.5 h-2.5 fill-red-400 text-red-400" />
                        <span>{getBookmarkRangeText(file)}</span>
                      </span>
                    ) : (
                      bmCount > 0 && (
                        <span
                          title={`동영상 북마크 ${bmCount}개`}
                          className={`absolute ${
                            checkedTagRows.length > 0 ? 'bottom-1' : 'top-1'
                          } left-1 inline-flex items-center gap-0.5 bg-black/80 border border-amber-500/50 px-1 py-0.5 rounded text-[9px] font-mono text-amber-300 z-10`}
                        >
                          <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                          <span>{bmCount}</span>
                        </span>
                      )
                    )}

                    {/* Tag dots overlay (for unchecked TagTypes) */}
                    {remainingDotTags.length > 0 && (
                      <div className="absolute top-1 right-1 flex items-center gap-0.5 bg-black/75 px-1 py-0.5 rounded z-10">
                        {remainingDotTags.slice(0, 3).map((tag) => {
                          const tColor = tag.color || typeMap.get(tag.typeId)?.color || '#3b82f6'
                          return (
                            <span
                              key={tag.id}
                              title={tag.name}
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: tColor }}
                            />
                          )
                        })}
                        {remainingDotTags.length > 3 && (
                          <span className="text-[9px] text-zinc-300 font-mono">
                            +{remainingDotTags.length - 3}
                          </span>
                        )}
                      </div>
                    )}

                    {/* File type badge */}
                    {file.type === 'video' && (
                      <span className="absolute bottom-1 right-1 bg-black/80 px-1 py-0.5 rounded text-[9px] font-mono text-purple-300">
                        VIDEO
                      </span>
                    )}
                  </div>

                  {/* Name & Size / Bookmark Caption */}
                  <div className="p-1.5 text-center">
                    {renamingFile?.path === file.path ? (
                      <input
                        ref={renameInputRef}
                        type="text"
                        value={renameInputValue}
                        onChange={(e) => setRenameInputValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            handleRenameSubmit()
                          } else if (e.key === 'Escape') {
                            cancelRename()
                          }
                        }}
                        onBlur={handleRenameSubmit}
                        onClick={(e) => e.stopPropagation()}
                        className="bg-zinc-900 border border-blue-500 rounded px-1 py-0.5 text-[11px] text-white outline-none w-full text-center"
                      />
                    ) : (
                      <p className="text-[11px] font-medium truncate" title={file.name}>
                        {file.name}
                      </p>
                    )}
                    <p className="text-[10px] text-zinc-500 font-mono mt-0.5">
                      {file.bookmarkId
                        ? `★ ${getBookmarkRangeText(file)}`
                        : file.isDirectory
                          ? '폴더'
                          : formatBytes(file.size)}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 3. Bottom Strip: Selected File(s) OR Bookmark(s) Applied Tags + Bulk Clear + Folder Loading % */}
      {(() => {
        const isBookmarkView = viewSource === 'bookmarks'
        const rawSelectedList = files.filter((f) => selectedFilePaths.has(getEntrySelectionKey(f)))
        if (rawSelectedList.length === 0 && selectedFile) {
          rawSelectedList.push(selectedFile)
        }

        if (isBookmarkView) {
          const selectedBms = rawSelectedList.filter((f) => Boolean(f.bookmarkId))
          const bmTagCounts = new Map<string, number>()
          for (const entry of selectedBms) {
            const bm = (bookmarks[normalizePathKey(entry.path)] || []).find(
              (b) => b.id === entry.bookmarkId
            )
            for (const tid of bm?.tagIds || []) {
              bmTagCounts.set(tid, (bmTagCounts.get(tid) || 0) + 1)
            }
          }
          const appliedBmTagEntries = Array.from(bmTagCounts.entries())
            .map(([tid, count]) => ({ tag: tagMap.get(tid), count }))
            .filter((item): item is { tag: NonNullable<typeof item.tag>; count: number } =>
              Boolean(item.tag)
            )
            .sort((a, b) => {
              const typeOrderA = typeMap.get(a.tag.typeId)?.order ?? 999
              const typeOrderB = typeMap.get(b.tag.typeId)?.order ?? 999
              if (typeOrderA !== typeOrderB) return typeOrderA - typeOrderB
              return (a.tag.order ?? a.tag.createdAt) - (b.tag.order ?? b.tag.createdAt)
            })

          return (
            <div className="shrink-0 min-h-[34px] px-3 py-1.5 border-t border-zinc-800/80 bg-zinc-900/50 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                <span className="inline-flex items-center gap-1 text-[11px] text-red-300 shrink-0 mr-0.5">
                  <Star className="w-3 h-3 fill-red-400 text-red-400" />
                  <span>
                    {selectedBms.length > 1
                      ? `선택 북마크 ${selectedBms.length}개 태그:`
                      : '북마크 태그:'}
                  </span>
                </span>
                {selectedBms.length === 0 ? (
                  <span className="text-[11px] text-zinc-600">북마크를 선택하세요</span>
                ) : (
                  <>
                    {appliedBmTagEntries.length === 0 ? (
                      <span className="text-[11px] text-zinc-500">적용된 북마크 태그 없음</span>
                    ) : (
                      <>
                        {appliedBmTagEntries.map(({ tag, count }) => {
                          const color = tag.color || typeMap.get(tag.typeId)?.color || '#ef4444'
                          return (
                            <span
                              key={tag.id}
                              style={{ borderColor: `${color}88`, backgroundColor: `${color}22` }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] text-zinc-100"
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: color }}
                              />
                              <span className="max-w-[140px] truncate">{tag.name}</span>
                              {selectedBms.length > 1 && count < selectedBms.length && (
                                <span className="text-[10px] text-zinc-400 font-mono">
                                  ({count}/{selectedBms.length})
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={async () => {
                                  for (const entry of selectedBms) {
                                    await applyTagToBookmark(
                                      entry.path,
                                      entry.bookmarkId!,
                                      tag.id,
                                      'remove'
                                    )
                                  }
                                }}
                                title={`선택된 북마크에서 '${tag.name}' 태그 제거`}
                                className="text-zinc-400 hover:text-white ml-0.5 transition"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          )
                        })}
                        <button
                          type="button"
                          onClick={() =>
                            copyTagIds(
                              appliedBmTagEntries.map((e) => e.tag.id),
                              'bookmark'
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800/80 hover:bg-zinc-700 border border-zinc-600/60 text-[11px] text-zinc-200 transition ml-1"
                          title="현재 북마크에 적용된 태그들을 복사합니다"
                        >
                          <Copy className="w-3 h-3 text-blue-400" />
                          <span>태그 복사</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            clearTagsFromBookmarks(
                              selectedBms.map((entry) => ({
                                filePath: entry.path,
                                bookmarkId: entry.bookmarkId!
                              }))
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-950/50 hover:bg-red-900/60 border border-red-500/40 text-[11px] text-red-200 transition"
                          title="선택된 북마크의 모든 태그 삭제"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>태그 전체 삭제</span>
                        </button>
                      </>
                    )}
                    {copiedTagClipboard?.scope === 'bookmark' &&
                      copiedTagClipboard.tagIds.length > 0 && (
                        <div className="inline-flex items-center gap-0.5 ml-1">
                          <button
                            type="button"
                            onClick={() =>
                              pasteTagsToBookmarks(
                                selectedBms.map((entry) => ({
                                  filePath: entry.path,
                                  bookmarkId: entry.bookmarkId!
                                }))
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-950/60 hover:bg-emerald-900/70 border border-emerald-500/50 text-[11px] text-emerald-200 transition"
                            title="복사한 북마크 태그를 선택된 북마크에 그대로 붙여넣기"
                          >
                            <ClipboardPaste className="w-3 h-3" />
                            <span>태그 붙여넣기 ({copiedTagClipboard.tagIds.length})</span>
                          </button>
                          <button
                            type="button"
                            onClick={clearCopiedTagClipboard}
                            className="p-0.5 rounded text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
                            title="복사한 태그 비우기"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                  </>
                )}
              </div>
            </div>
          )
        }

        const seenFileKeys = new Set<string>()
        const selectedFilesList = rawSelectedList.filter((f) => {
          const k = normalizePathKey(f.path)
          if (seenFileKeys.has(k)) return false
          seenFileKeys.add(k)
          return true
        })
        const tagCounts = new Map<string, number>()
        for (const f of selectedFilesList) {
          const ids = fileTags[normalizePathKey(f.path)] || []
          for (const tid of ids) {
            tagCounts.set(tid, (tagCounts.get(tid) || 0) + 1)
          }
        }
        const appliedTagEntries = Array.from(tagCounts.entries())
          .map(([tid, count]) => ({ tag: tagMap.get(tid), count }))
          .filter((item): item is { tag: NonNullable<typeof item.tag>; count: number } =>
            Boolean(item.tag)
          )
          .sort((a, b) => {
            const typeOrderA = typeMap.get(a.tag.typeId)?.order ?? 999
            const typeOrderB = typeMap.get(b.tag.typeId)?.order ?? 999
            if (typeOrderA !== typeOrderB) return typeOrderA - typeOrderB
            return (a.tag.order ?? a.tag.createdAt) - (b.tag.order ?? b.tag.createdAt)
          })

        return (
          <div className="shrink-0 min-h-[34px] px-3 py-1.5 border-t border-zinc-800/80 bg-zinc-900/50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
              <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400 shrink-0 mr-0.5">
                <TagIcon className="w-3 h-3 text-blue-400" />
                <span>
                  {selectedFilesList.length > 1
                    ? `선택 ${selectedFilesList.length}개 태그:`
                    : '적용 태그:'}
                </span>
              </span>
              {selectedFilesList.length === 0 ? (
                <span className="text-[11px] text-zinc-600">파일을 선택하세요</span>
              ) : (
                <>
                  {appliedTagEntries.length === 0 ? (
                    <span className="text-[11px] text-zinc-500">적용된 태그 없음</span>
                  ) : (
                    <>
                      {appliedTagEntries.map(({ tag, count }) => {
                        const color = tag.color || typeMap.get(tag.typeId)?.color || '#3b82f6'
                        return (
                          <span
                            key={tag.id}
                            style={{ borderColor: `${color}88`, backgroundColor: `${color}22` }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] text-zinc-100"
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: color }}
                            />
                            <span className="max-w-[140px] truncate">{tag.name}</span>
                            {selectedFilesList.length > 1 && count < selectedFilesList.length && (
                              <span className="text-[10px] text-zinc-400 font-mono">
                                ({count}/{selectedFilesList.length})
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => applyTagToFiles(selectedFilesList, tag.id, 'remove')}
                              title={`선택된 파일에서 '${tag.name}' 태그 제거`}
                              className="text-zinc-400 hover:text-white ml-0.5 transition"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        )
                      })}
                      <button
                        type="button"
                        onClick={() =>
                          copyTagIds(
                            appliedTagEntries.map((e) => e.tag.id),
                            'file'
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800/80 hover:bg-zinc-700 border border-zinc-600/60 text-[11px] text-zinc-200 transition ml-1"
                        title="현재 파일에 적용된 태그들을 복사합니다"
                      >
                        <Copy className="w-3 h-3 text-blue-400" />
                        <span>태그 복사</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => clearTagsFromFiles(selectedFilesList)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-950/50 hover:bg-red-900/60 border border-red-500/40 text-[11px] text-red-200 transition"
                        title="선택된 파일의 모든 태그 삭제"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>태그 전체 삭제</span>
                      </button>
                    </>
                  )}
                  {copiedTagClipboard?.scope === 'file' &&
                    copiedTagClipboard.tagIds.length > 0 && (
                      <div className="inline-flex items-center gap-0.5 ml-1">
                        <button
                          type="button"
                          onClick={() => pasteTagsToFiles(selectedFilesList)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-950/60 hover:bg-emerald-900/70 border border-emerald-500/50 text-[11px] text-emerald-200 transition"
                          title="복사한 태그들을 선택된 파일에 그대로 붙여넣기"
                        >
                          <ClipboardPaste className="w-3 h-3" />
                          <span>태그 붙여넣기 ({copiedTagClipboard.tagIds.length})</span>
                        </button>
                        <button
                          type="button"
                          onClick={clearCopiedTagClipboard}
                          className="p-0.5 rounded text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
                          title="복사한 태그 비우기"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                </>
              )}
            </div>

            {isLoadingFiles && (
              <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-mono text-blue-300">
                <div className="w-16 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all duration-100"
                    style={{ width: `${loadProgress?.percent ?? 0}%` }}
                  />
                </div>
                <span>{loadProgress?.percent ?? 0}%</span>
              </div>
            )}
          </div>
        )
      })()}

      {/* File Right-Click Context Menu */}
      {fileContextMenu && (
        <div
          style={{
            left: Math.min(fileContextMenu.x, window.innerWidth - 220),
            top: Math.min(fileContextMenu.y, window.innerHeight - 170)
          }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl py-1.5 text-xs"
        >
          <button
            type="button"
            onClick={() => {
              const target = fileContextMenu.file
              setFileContextMenu(null)
              window.electronAPI?.openFileLocation(target.path)
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-zinc-200 hover:bg-zinc-800 transition"
          >
            <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
            <span>파일위치 열기</span>
          </button>

          {fileContextMenu.file.bookmarkId && (
            <button
              type="button"
              onClick={async () => {
                const target = fileContextMenu.file
                setFileContextMenu(null)
                if (target.bookmarkId) {
                  await deleteBookmark(target.path, target.bookmarkId)
                }
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-amber-300 hover:bg-zinc-800 transition"
            >
              <Star className="w-3.5 h-3.5 text-amber-400" />
              <span>이 북마크 삭제</span>
            </button>
          )}

          {viewSource !== 'trash' ? (
            <>
              <div className="my-1 border-t border-zinc-800" />
              <button
                type="button"
                onClick={() => {
                  setFileContextMenu(null)
                  copyToClipboard(false)
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-zinc-200 hover:bg-zinc-800 transition"
              >
                <Copy className="w-3.5 h-3.5 text-blue-400" />
                <span>복사 (Ctrl+C)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFileContextMenu(null)
                  copyToClipboard(true)
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-zinc-200 hover:bg-zinc-800 transition"
              >
                <Scissors className="w-3.5 h-3.5 text-amber-400" />
                <span>잘라내기 (Ctrl+X)</span>
              </button>
              {clipboard && clipboard.files.length > 0 && viewSource === 'folder' && (
                <button
                  type="button"
                  onClick={() => {
                    setFileContextMenu(null)
                    void pasteFromClipboard()
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-emerald-300 hover:bg-zinc-800 transition"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 text-emerald-400" />
                  <span>여기에 붙여넣기 ({clipboard.files.length}개)</span>
                </button>
              )}
              <div className="my-1 border-t border-zinc-800" />
              <button
                type="button"
                onClick={() => {
                  const targets = getContextTargetFiles(fileContextMenu.file)
                  setFileContextMenu(null)
                  moveFilesToTempTrash(targets)
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-red-400 hover:bg-red-950/50 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  임시휴지통으로
                  {getContextTargetFiles(fileContextMenu.file).length > 1
                    ? ` (${getContextTargetFiles(fileContextMenu.file).length})`
                    : ''}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = fileContextMenu.file
                  setFileContextMenu(null)
                  startRename(target)
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-zinc-200 hover:bg-zinc-800 transition"
              >
                <Edit2 className="w-3.5 h-3.5 text-zinc-400" />
                <span>이름 바꾸기 (F2)</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  const targets = getContextTargetFiles(fileContextMenu.file).map((f) => f.path)
                  setFileContextMenu(null)
                  restoreFromTempTrash(targets)
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-emerald-400 hover:bg-zinc-800 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>임시휴지통에서 복원</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setFileContextMenu(null)
                  setEmptyTrashModalOpen(true)
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-red-400 hover:bg-red-950/50 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>휴지통 비우기...</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Background Right-Click Paste Menu */}
      {bgPasteMenu && clipboard && clipboard.files.length > 0 && (
        <div
          style={{
            left: Math.min(bgPasteMenu.x, window.innerWidth - 220),
            top: Math.min(bgPasteMenu.y, window.innerHeight - 90)
          }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl py-1.5 text-xs"
        >
          <button
            type="button"
            onClick={() => {
              setBgPasteMenu(null)
              void pasteFromClipboard()
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-emerald-300 hover:bg-zinc-800 transition"
          >
            <ClipboardPaste className="w-3.5 h-3.5 text-emerald-400" />
            <span>
              여기에 붙여넣기 ({clipboard.files.length}개 ·{' '}
              {clipboard.op === 'cut' ? '이동' : '복사'})
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setBgPasteMenu(null)
              clearClipboard()
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-zinc-400 hover:bg-zinc-800 transition"
          >
            <X className="w-3.5 h-3.5" />
            <span>클립보드 비우기</span>
          </button>
        </div>
      )}
    </div>
  )
}
