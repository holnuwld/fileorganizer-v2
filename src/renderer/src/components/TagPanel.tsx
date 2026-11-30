import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
  Tag as TagIcon,
  Plus,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Trash2,
  Edit2,
  X,
  RotateCcw,
  BookmarkCheck,
  Filter,
  Star,
  GripVertical,
  Check
} from 'lucide-react'
import { useTagStore } from '../store/useTagStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { FileEntry, TagScope, TagFilterLogic, TagType } from '../types'

function normalizePathKey(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

const COLOR_SWATCHES = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#a855f7', // purple
  '#f59e0b', // amber
  '#ef4444', // red
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#84cc16' // lime
]

export const TagPanel: React.FC = () => {
  const {
    tagTypes,
    tags,
    fileTags,
    bookmarks,
    knownFiles,
    indexedFiles,
    activeWorkspaceId,
    tagPanelTab,
    crossSearchFileTags,
    selectedBookmark,
    selectedFileTagIds,
    selectedBookmarkTagIds,
    showUntaggedOnly,
    viewingTrash,
    isIndexing,
    tempTrash,
    setTagPanelTab,
    setCrossSearchFileTags,
    toggleFileTagFilter,
    toggleBookmarkTagFilter,
    setShowUntaggedOnly,
    clearTagFilters,
    setViewingTrash,
    syncExplorerWithTagView,
    createTagType,
    updateTagType,
    deleteTagType,
    reorderTagTypes,
    createTag,
    updateTag,
    deleteTag,
    reorderTags,
    applyTagToFiles,
    applyTagToBookmark,
    reindexActiveWorkspace,
    getFileTagCounts,
    getBookmarkTagCounts,
    moveFilesToTempTrash,
    restoreAllTempTrash,
    setEmptyTrashModalOpen,
    showToast
  } = useTagStore()

  const {
    settings,
    setPlayFromBookmark,
    setFileTagFilterLogic,
    setBookmarkTagFilterLogic
  } = useSettingsStore()

  const panelRef = useRef<HTMLDivElement>(null)
  const [panelWidth, setPanelWidth] = useState<number>(220)
  useEffect(() => {
    const el = panelRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    setPanelWidth(el.clientWidth || 220)
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setPanelWidth(entry.contentRect.width)
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const isWide = panelWidth >= 360

  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(new Set())
  const [isAddingType, setIsAddingType] = useState(false)
  const [newTypeName, setNewTypeName] = useState('')
  const [newTypeColor, setNewTypeColor] = useState(COLOR_SWATCHES[0])

  const [addingTagForTypeId, setAddingTagForTypeId] = useState<string | null>(null)
  const [newTagName, setNewTagName] = useState('')

  const [editingTypeId, setEditingTypeId] = useState<string | null>(null)
  const [editTypeName, setEditTypeName] = useState('')

  const [editingTagId, setEditingTagId] = useState<string | null>(null)
  const [editTagName, setEditTagName] = useState('')

  const [dragOverTagId, setDragOverTagId] = useState<string | null>(null)
  const [draggingTypeId, setDraggingTypeId] = useState<string | null>(null)
  const [dragOverTypeId, setDragOverTypeId] = useState<string | null>(null)
  const [draggingTagId, setDraggingTagId] = useState<string | null>(null)
  const [dragOverReorderTagId, setDragOverReorderTagId] = useState<string | null>(null)
  const [trashDragOver, setTrashDragOver] = useState(false)
  const [trashContextMenu, setTrashContextMenu] = useState<{ x: number; y: number } | null>(null)

  const fileTagCounts = useMemo(
    () => getFileTagCounts(),
    [getFileTagCounts, tags, tempTrash, fileTags, bookmarks, knownFiles, indexedFiles, activeWorkspaceId]
  )
  const bookmarkTagCounts = useMemo(
    () => getBookmarkTagCounts(),
    [getBookmarkTagCounts, tags, tempTrash, bookmarks]
  )
  const activeBookmarkObj = useMemo(() => {
    if (!selectedBookmark) return null
    const list = bookmarks[normalizePathKey(selectedBookmark.filePath)] || []
    return list.find((bm) => bm.id === selectedBookmark.bookmarkId) || null
  }, [selectedBookmark, bookmarks])

  const activeBookmarkTagIdSet = useMemo(
    () => new Set(activeBookmarkObj?.tagIds || []),
    [activeBookmarkObj]
  )

  const totalSelectedCount = selectedFileTagIds.size + selectedBookmarkTagIds.size

  useEffect(() => {
    if (!trashContextMenu) return
    const closeMenu = () => setTrashContextMenu(null)
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu()
    }
    window.addEventListener('mousedown', closeMenu)
    window.addEventListener('keydown', handleKey)
    return () => {
      window.removeEventListener('mousedown', closeMenu)
      window.removeEventListener('keydown', handleKey)
    }
  }, [trashContextMenu])

  const toggleTypeCollapse = (typeId: string) => {
    setCollapsedTypes((prev) => {
      const next = new Set(prev)
      if (next.has(typeId)) next.delete(typeId)
      else next.add(typeId)
      return next
    })
  }

  const handleCreateType = async () => {
    const trimmed = newTypeName.trim()
    if (!trimmed) {
      setIsAddingType(false)
      return
    }
    await createTagType(trimmed, newTypeColor, tagPanelTab)
    setNewTypeName('')
    setIsAddingType(false)
  }

  const handleCreateTag = async (typeId: string, scopeOverride?: TagScope) => {
    const trimmed = newTagName.trim()
    if (!trimmed) {
      setAddingTagForTypeId(null)
      return
    }
    await createTag(trimmed, typeId, undefined, scopeOverride || tagPanelTab)
    setNewTagName('')
    setAddingTagForTypeId(null)
  }

  const handleCommitTypeRename = async (tagType: TagType) => {
    const trimmed = editTypeName.trim()
    if (trimmed && trimmed !== tagType.name) {
      await updateTagType(tagType.id, { name: trimmed })
    }
    setEditingTypeId(null)
  }

  const handleCommitTagRename = async (tagId: string, currentName: string) => {
    const trimmed = editTagName.trim()
    if (trimmed && trimmed !== currentName) {
      await updateTag(tagId, { name: trimmed })
    }
    setEditingTagId(null)
  }

  const parseDraggedFiles = (e: React.DragEvent): FileEntry[] => {
    const json = e.dataTransfer.getData('application/json')
    if (!json) return []
    try {
      const parsed = JSON.parse(json)
      if (Array.isArray(parsed.items)) return parsed.items
      if (parsed.path) {
        return [
          {
            name: parsed.name || parsed.path.split('\\').pop() || parsed.path,
            path: parsed.path,
            isDirectory: Boolean(parsed.isDirectory),
            size: 0,
            mtime: 0,
            extension: '',
            type: parsed.isDirectory ? 'folder' : 'other'
          }
        ]
      }
    } catch {
      // ignore invalid payload
    }
    return []
  }

  const handleDropFilesOnTag = async (
    e: React.DragEvent,
    tagId: string,
    tagName: string,
    sectionScope: TagScope = tagPanelTab
  ) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOverTagId(null)
    setDragOverReorderTagId(null)

    if (e.dataTransfer.types.includes('application/x-fmo-bookmark')) {
      const bmRaw = e.dataTransfer.getData('application/x-fmo-bookmark')
      if (bmRaw) {
        try {
          const parsed = JSON.parse(bmRaw)
          const bmItems: { filePath: string; bookmarkId: string }[] = Array.isArray(parsed?.items)
            ? parsed.items.filter((it: { filePath?: string; bookmarkId?: string }) => it?.filePath && it?.bookmarkId)
            : parsed?.filePath && parsed?.bookmarkId
              ? [{ filePath: parsed.filePath, bookmarkId: parsed.bookmarkId }]
              : []
          if (bmItems.length > 0 && sectionScope === 'bookmark') {
            for (const item of bmItems) {
              await applyTagToBookmark(item.filePath, item.bookmarkId, tagId, 'add')
            }
            showToast(`${bmItems.length}개 북마크에 '${tagName}' 태그를 적용했습니다.`)
          }
        } catch {
          // ignore malformed bookmark drag payload
        }
      }
      return
    }

    const isFilePayload = e.dataTransfer.types.includes('application/json')
    if (isFilePayload && sectionScope === 'file') {
      const items = parseDraggedFiles(e)
      if (items.length > 0) {
        await applyTagToFiles(items, tagId, 'add')
        showToast(`${items.length}개 파일에 '${tagName}' 태그를 적용했습니다.`)
      }
      return
    }

    const sourceTagId = e.dataTransfer.getData('application/x-fmo-tag-reorder') || draggingTagId
    if (sourceTagId && sourceTagId !== tagId) {
      await handleReorderTagRelativeTo(sourceTagId, tagId)
    }
    setDraggingTagId(null)
  }

  const handleReorderTagRelativeTo = async (sourceTagId: string, targetTagId: string) => {
    const sourceTag = tags.find((t) => t.id === sourceTagId)
    const targetTag = tags.find((t) => t.id === targetTagId)
    if (!sourceTag || !targetTag) return
    if ((sourceTag.scope || 'file') !== (targetTag.scope || 'file')) return

    const targetTypeId = targetTag.typeId
    const targetList = tags
      .filter((t) => t.typeId === targetTypeId && t.id !== sourceTagId)
      .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt))

    const targetIdx = targetList.findIndex((t) => t.id === targetTagId)
    const insertIdx = targetIdx >= 0 ? targetIdx : targetList.length
    targetList.splice(insertIdx, 0, { ...sourceTag, typeId: targetTypeId })

    const updates: { id: string; typeId: string; order: number }[] = targetList.map((t, idx) => ({
      id: t.id,
      typeId: targetTypeId,
      order: idx
    }))

    if (sourceTag.typeId !== targetTypeId) {
      const sourceList = tags
        .filter((t) => t.typeId === sourceTag.typeId && t.id !== sourceTagId)
        .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt))
      sourceList.forEach((t, idx) => {
        updates.push({ id: t.id, typeId: sourceTag.typeId, order: idx })
      })
    }

    await reorderTags(updates)
  }

  const handleMoveTagToTypeEnd = async (sourceTagId: string, targetTypeId: string) => {
    const sourceTag = tags.find((t) => t.id === sourceTagId)
    if (!sourceTag) return

    const targetList = tags
      .filter((t) => t.typeId === targetTypeId && t.id !== sourceTagId)
      .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt))
    targetList.push({ ...sourceTag, typeId: targetTypeId })

    const updates: { id: string; typeId: string; order: number }[] = targetList.map((t, idx) => ({
      id: t.id,
      typeId: targetTypeId,
      order: idx
    }))

    if (sourceTag.typeId !== targetTypeId) {
      const sourceList = tags
        .filter((t) => t.typeId === sourceTag.typeId && t.id !== sourceTagId)
        .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt))
      sourceList.forEach((t, idx) => {
        updates.push({ id: t.id, typeId: sourceTag.typeId, order: idx })
      })
    }

    await reorderTags(updates)
  }

  const handleDropOnTagType = async (
    e: React.DragEvent,
    targetTypeId: string,
    sectionScope: TagScope = tagPanelTab
  ) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOverTypeId(null)

    const srcTypeId = e.dataTransfer.getData('application/x-fmo-tag-type') || draggingTypeId
    if (srcTypeId && srcTypeId !== targetTypeId) {
      const sectionTypeIds = tagTypes
        .filter((t) => (t.scope || 'file') === sectionScope)
        .sort((a, b) => a.order - b.order)
        .map((t) => t.id)
        .filter((id) => id !== srcTypeId)
      const targetIdx = sectionTypeIds.indexOf(targetTypeId)
      sectionTypeIds.splice(targetIdx >= 0 ? targetIdx : sectionTypeIds.length, 0, srcTypeId)
      const otherScopeIds = tagTypes
        .filter((t) => (t.scope || 'file') !== sectionScope && t.id !== srcTypeId)
        .sort((a, b) => a.order - b.order)
        .map((t) => t.id)
      await reorderTagTypes([...sectionTypeIds, ...otherScopeIds])
      setDraggingTypeId(null)
      return
    }

    const srcTagId = e.dataTransfer.getData('application/x-fmo-tag-reorder') || draggingTagId
    if (srcTagId) {
      await handleMoveTagToTypeEnd(srcTagId, targetTypeId)
      setDraggingTagId(null)
    }
  }

  const handleTrashDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setTrashDragOver(false)
    const items = parseDraggedFiles(e)
    if (items.length > 0) {
      await moveFilesToTempTrash(items)
    }
  }

  const formatDurationShort = (sec: number): string => {
    if (!Number.isFinite(sec) || sec < 0) return '00:00'
    const s = Math.floor(sec)
    const mins = Math.floor(s / 60)
    const secs = s % 60
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }

  const formatFilterLogicLabel = (logic: TagFilterLogic) => {
    if (logic === 'all-and') return '전체 AND'
    if (logic === 'any-or') return '전체 OR'
    return '타입별 AND/OR'
  }

  const nextFilterLogic = (logic: TagFilterLogic): TagFilterLogic => {
    if (logic === 'type-and-within-or') return 'all-and'
    if (logic === 'all-and') return 'any-or'
    return 'type-and-within-or'
  }

  const renderTagSection = (sectionScope: TagScope, isCrossSection = false) => {
    const sectionTypes = tagTypes
      .filter((tt) => (tt.scope || 'file') === sectionScope)
      .sort((a, b) => a.order - b.order)
    const sectionLogic: TagFilterLogic =
      sectionScope === 'bookmark'
        ? settings.bookmarkTagFilterLogic || settings.tagFilterLogic || 'type-and-within-or'
        : settings.fileTagFilterLogic || settings.tagFilterLogic || 'type-and-within-or'

    const handleCycleSectionLogic = async () => {
      const next = nextFilterLogic(sectionLogic)
      if (sectionScope === 'bookmark') {
        await setBookmarkTagFilterLogic(next)
      } else {
        await setFileTagFilterLogic(next)
      }
      if (!viewingTrash) {
        syncExplorerWithTagView()
      }
    }

    return (
      <div className="space-y-2 min-w-0">
        <div className="flex items-center justify-between gap-1 px-1">
          <span className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider flex items-center gap-1 min-w-0">
            {sectionScope === 'bookmark' ? (
              <>
                <Star className="w-3 h-3 text-red-400 fill-red-400 shrink-0" />
                <span className="truncate">북마크 전용 태그</span>
              </>
            ) : (
              <>
                <TagIcon className="w-3 h-3 text-blue-400 shrink-0" />
                <span className="truncate">
                  {isCrossSection ? '파일 태그 교차검색 (AND)' : '파일 전용 태그'}
                </span>
              </>
            )}
          </span>
          <button
            type="button"
            onClick={handleCycleSectionLogic}
            title={`현재 ${sectionScope === 'bookmark' ? '북마크' : '파일'} 태그 필터 조건: ${formatFilterLogicLabel(sectionLogic)} (클릭하여 타입별 AND/OR → 전체 AND → 전체 OR 전환)`}
            className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] transition shrink-0 ${
              sectionScope === 'bookmark'
                ? 'bg-red-950/30 hover:bg-red-900/40 border-red-700/40 text-red-200'
                : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-300'
            }`}
          >
            <Filter className="w-2.5 h-2.5 shrink-0" />
            <span>{formatFilterLogicLabel(sectionLogic)}</span>
          </button>
        </div>

        {sectionTypes.length === 0 ? (
          <p className="text-[11px] text-zinc-500 px-2 py-4 text-center italic">
            상단 &lsquo;+ 타입&rsquo; 버튼을 눌러 새 태그 타입을 추가하세요.
          </p>
        ) : (
          <div
            className={
              !crossSearchFileTags && isWide ? 'grid grid-cols-2 gap-2 items-start' : 'space-y-2'
            }
          >
            {sectionTypes.map((tagType) => {
              const typeTags = tags
                .filter((t) => t.typeId === tagType.id && (t.scope || 'file') === sectionScope)
                .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt))
              const isCollapsed = collapsedTypes.has(tagType.id)
              const isTypeDragOver = dragOverTypeId === tagType.id
              const isShownOnThumb =
                tagType.showOnThumbnail !== undefined
                  ? Boolean(tagType.showOnThumbnail)
                  : sectionScope === 'bookmark'

              return (
                <div
                  key={`${isCrossSection ? 'cross' : sectionScope}-${tagType.id}`}
                  onDragOver={(e) => {
                    if (
                      draggingTypeId ||
                      draggingTagId ||
                      e.dataTransfer.types.includes('application/x-fmo-tag-type') ||
                      e.dataTransfer.types.includes('application/x-fmo-tag-reorder')
                    ) {
                      e.preventDefault()
                      e.dataTransfer.dropEffect = 'move'
                      setDragOverTypeId(tagType.id)
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverTypeId === tagType.id) setDragOverTypeId(null)
                  }}
                  onDrop={(e) => handleDropOnTagType(e, tagType.id, sectionScope)}
                  className={`rounded-lg border overflow-hidden transition ${
                    isTypeDragOver
                      ? 'border-blue-400 bg-blue-950/20 ring-1 ring-blue-400/50'
                      : sectionScope === 'bookmark'
                        ? 'border-red-900/40 bg-red-950/10'
                        : 'border-zinc-800/80 bg-zinc-900/30'
                  }`}
                >
                  <div
                    draggable={editingTypeId !== tagType.id}
                    onDragStart={(e) => {
                      e.stopPropagation()
                      e.dataTransfer.setData('application/x-fmo-tag-type', tagType.id)
                      e.dataTransfer.effectAllowed = 'copyMove'
                      setDraggingTypeId(tagType.id)
                    }}
                    onDragEnd={() => {
                      setDraggingTypeId(null)
                      setDragOverTypeId(null)
                    }}
                    className="group flex items-center justify-between px-2 py-1.5 bg-zinc-900/60 hover:bg-zinc-900 transition"
                  >
                    <span
                      title="드래그하여 태그 타입 순서 변경 또는 태그 슬롯으로 지정"
                      className="shrink-0 mr-1 flex items-center"
                    >
                      <GripVertical className="w-3 h-3 text-zinc-600 hover:text-zinc-300 cursor-grab" />
                    </span>
                    <input
                      type="checkbox"
                      checked={isShownOnThumb}
                      onChange={(e) => {
                        e.stopPropagation()
                        void updateTagType(tagType.id, { showOnThumbnail: e.target.checked })
                      }}
                      onClick={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
                      title="체크 시 이 태그 타입의 태그를 썸네일 좌상단에 표시"
                      className={`mr-1.5 rounded bg-zinc-950 border-zinc-600 focus:ring-0 cursor-pointer shrink-0 ${
                        sectionScope === 'bookmark' ? 'text-red-500' : 'text-blue-500'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => toggleTypeCollapse(tagType.id)}
                      className="flex items-center gap-1.5 flex-1 min-w-0 text-left"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      )}
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: tagType.color }}
                      />
                      {editingTypeId === tagType.id ? (
                        <input
                          type="text"
                          autoFocus
                          value={editTypeName}
                          onChange={(e) => setEditTypeName(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleCommitTypeRename(tagType)
                            if (e.key === 'Escape') setEditingTypeId(null)
                          }}
                          onBlur={() => handleCommitTypeRename(tagType)}
                          className="bg-zinc-950 border border-blue-500 rounded px-1 py-0 text-xs text-white outline-none w-full"
                        />
                      ) : (
                        <span className="text-xs font-semibold text-zinc-200 truncate">
                          {tagType.name}
                        </span>
                      )}
                      <span className="text-[10px] text-zinc-500 font-mono">
                        ({typeTags.length})
                      </span>
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setAddingTagForTypeId(tagType.id)
                          setNewTagName('')
                          setCollapsedTypes((prev) => {
                            const next = new Set(prev)
                            next.delete(tagType.id)
                            return next
                          })
                        }}
                        title="이 타입에 태그 추가"
                        className="p-0.5 rounded text-zinc-400 hover:text-blue-400 hover:bg-zinc-800 transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTypeId(tagType.id)
                          setEditTypeName(tagType.name)
                        }}
                        title="타입 이름 변경"
                        className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition"
                      >
                        <Edit2 className="w-3 h-3" />
                      </button>
                      {sectionTypes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => deleteTagType(tagType.id)}
                          title="타입 및 하위 태그 삭제"
                          className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-zinc-500 hover:text-red-400 hover:bg-zinc-800 transition"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="p-1.5 space-y-1">
                      {addingTagForTypeId === tagType.id && (
                        <div className="flex items-center gap-1 pb-1">
                          <input
                            type="text"
                            autoFocus
                            value={newTagName}
                            onChange={(e) => setNewTagName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleCreateTag(tagType.id, sectionScope)
                              if (e.key === 'Escape') setAddingTagForTypeId(null)
                            }}
                            onBlur={() => void handleCreateTag(tagType.id, sectionScope)}
                            placeholder="새 태그 이름..."
                            className="flex-1 bg-zinc-950 border border-blue-500 rounded px-2 py-0.5 text-xs text-zinc-100 outline-none"
                          />
                        </div>
                      )}

                      {typeTags.length === 0 ? (
                        <p className="text-[11px] text-zinc-600 px-1.5 py-1 italic">
                          태그 없음 (+ 버튼으로 추가)
                        </p>
                      ) : (
                        typeTags.map((tag) => {
                          const isChecked =
                            sectionScope === 'bookmark'
                              ? selectedBookmarkTagIds.has(tag.id)
                              : selectedFileTagIds.has(tag.id)
                          const count =
                            sectionScope === 'bookmark'
                              ? bookmarkTagCounts[tag.id] || 0
                              : fileTagCounts[tag.id] || 0
                          const color = tag.color || tagType.color
                          const isDragTarget = dragOverTagId === tag.id
                          const isReorderTarget = dragOverReorderTagId === tag.id
                          const isAppliedToActiveBm =
                            sectionScope === 'bookmark' && activeBookmarkTagIdSet.has(tag.id)

                          const toggleFilter = () => {
                            if (sectionScope === 'bookmark') toggleBookmarkTagFilter(tag.id)
                            else toggleFileTagFilter(tag.id, isCrossSection)
                          }

                          return (
                            <div
                              key={`${isCrossSection ? 'cross' : sectionScope}-${tag.id}`}
                              draggable={editingTagId !== tag.id}
                              onDragStart={(e) => {
                                e.stopPropagation()
                                e.dataTransfer.setData(
                                  'application/x-fmo-tag',
                                  JSON.stringify({ tagId: tag.id })
                                )
                                e.dataTransfer.setData('application/x-fmo-tag-reorder', tag.id)
                                e.dataTransfer.effectAllowed = 'copyMove'
                                setDraggingTagId(tag.id)
                              }}
                              onDragEnd={() => {
                                setDraggingTagId(null)
                                setDragOverReorderTagId(null)
                                setDragOverTypeId(null)
                              }}
                              onDragOver={(e) => {
                                const canDropFile =
                                  sectionScope === 'file' &&
                                  e.dataTransfer.types.includes('application/json')
                                const canDropBookmark =
                                  sectionScope === 'bookmark' &&
                                  e.dataTransfer.types.includes('application/x-fmo-bookmark')

                                if (canDropFile || canDropBookmark) {
                                  e.preventDefault()
                                  e.stopPropagation()
                                  e.dataTransfer.dropEffect = 'copy'
                                  setDragOverTagId(tag.id)
                                } else if (
                                  draggingTagId ||
                                  e.dataTransfer.types.includes('application/x-fmo-tag-reorder')
                                ) {
                                  e.preventDefault()
                                  e.stopPropagation()
                                  e.dataTransfer.dropEffect = 'move'
                                  setDragOverReorderTagId(tag.id)
                                }
                              }}
                              onDragLeave={() => {
                                if (dragOverTagId === tag.id) setDragOverTagId(null)
                                if (dragOverReorderTagId === tag.id) setDragOverReorderTagId(null)
                              }}
                              onDrop={(e) => handleDropFilesOnTag(e, tag.id, tag.name, sectionScope)}
                              className={`group flex items-center justify-between gap-1.5 px-1.5 py-1 rounded-md text-xs transition cursor-pointer ${
                                isDragTarget
                                  ? 'bg-emerald-600/30 text-emerald-100 border border-emerald-400 ring-1 ring-emerald-400/50'
                                  : isReorderTarget
                                    ? 'bg-amber-600/20 text-amber-100 border-t-2 border-t-amber-400 border border-amber-500/40'
                                    : isChecked
                                      ? sectionScope === 'bookmark'
                                        ? 'bg-red-600/20 text-red-200 border border-red-500/40'
                                        : 'bg-blue-600/20 text-blue-200 border border-blue-500/40'
                                      : 'hover:bg-zinc-800/60 text-zinc-300 border border-transparent'
                              }`}
                              onClick={() => {
                                if (editingTagId !== tag.id) {
                                  toggleFilter()
                                }
                              }}
                              title={
                                sectionScope === 'bookmark'
                                  ? '체크하여 북마크 필터링 / 북마크 드래그 또는 + 버튼으로 북마크에 태그 적용'
                                  : isCrossSection
                                    ? '체크하여 북마크 목록에서 해당 파일 태그를 가진 동영상과 교차(AND) 필터링'
                                    : '체크하여 필터링 / 드래그하여 순서 및 타입 이동 / 파일 드롭하여 태그 적용'
                              }
                            >
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <GripVertical className="w-3 h-3 text-zinc-600 opacity-0 group-hover:opacity-100 cursor-grab shrink-0" />
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => {}}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    toggleFilter()
                                  }}
                                  className={`rounded bg-zinc-900 border-zinc-700 focus:ring-0 cursor-pointer shrink-0 ${
                                    sectionScope === 'bookmark' ? 'text-red-500' : 'text-blue-500'
                                  }`}
                                />
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: color }}
                                />
                                {editingTagId === tag.id ? (
                                  <input
                                    type="text"
                                    autoFocus
                                    value={editTagName}
                                    onChange={(e) => setEditTagName(e.target.value)}
                                    onClick={(e) => e.stopPropagation()}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') handleCommitTagRename(tag.id, tag.name)
                                      if (e.key === 'Escape') setEditingTagId(null)
                                    }}
                                    onBlur={() => handleCommitTagRename(tag.id, tag.name)}
                                    className="bg-zinc-950 border border-blue-500 rounded px-1 py-0 text-xs text-white outline-none w-full"
                                  />
                                ) : (
                                  <span className="truncate">{tag.name}</span>
                                )}
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                {sectionScope === 'bookmark' && selectedBookmark && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      applyTagToBookmark(
                                        selectedBookmark.filePath,
                                        selectedBookmark.bookmarkId,
                                        tag.id,
                                        isAppliedToActiveBm ? 'remove' : 'add'
                                      )
                                    }}
                                    title={
                                      isAppliedToActiveBm
                                        ? '선택된 북마크에서 태그 제거'
                                        : '선택된 북마크에 태그 적용'
                                    }
                                    className={`px-1 py-0.2 rounded text-[10px] font-medium border transition flex items-center gap-0.5 ${
                                      isAppliedToActiveBm
                                        ? 'bg-emerald-600/25 text-emerald-300 border-emerald-500/40 hover:bg-red-900/40 hover:text-red-200 hover:border-red-500/40'
                                        : 'bg-zinc-900 text-zinc-400 border-zinc-700 hover:bg-red-600/30 hover:text-red-200 hover:border-red-500/50'
                                    }`}
                                  >
                                    {isAppliedToActiveBm ? (
                                      <Check className="w-2.5 h-2.5" />
                                    ) : (
                                      <Plus className="w-2.5 h-2.5" />
                                    )}
                                  </button>
                                )}
                                <span className="text-[10px] font-mono text-zinc-500 bg-zinc-900/80 px-1.5 py-0.2 rounded">
                                  {count}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setEditingTagId(tag.id)
                                    setEditTagName(tag.name)
                                  }}
                                  title="태그 이름 변경"
                                  className="opacity-0 group-hover:opacity-100 p-0.5 text-zinc-500 hover:text-zinc-200 rounded"
                                >
                                  <Edit2 className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    deleteTag(tag.id)
                                  }}
                                  title="태그 삭제"
                                  className="opacity-0 group-hover:opacity-100 p-0.5 text-zinc-500 hover:text-red-400 rounded"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          )
                        })
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  return (
    <div ref={panelRef} className="flex flex-col h-full bg-zinc-950 text-zinc-200 relative">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800/80 bg-zinc-900/40 shrink-0">
        <div className="flex items-center gap-1.5">
          {tagPanelTab === 'bookmark' ? (
            <Star className="w-3.5 h-3.5 text-red-400 fill-red-400" />
          ) : (
            <TagIcon className="w-3.5 h-3.5 text-blue-400" />
          )}
          <span className="text-xs font-semibold tracking-wide text-zinc-300 uppercase">
            태그 탐색
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => reindexActiveWorkspace()}
            disabled={isIndexing}
            title="워크스페이스 파일 다시 색인 (Ctrl+Shift+R)"
            className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isIndexing ? 'animate-spin text-blue-400' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsAddingType(!isAddingType)
              setNewTypeName('')
            }}
            title={
              tagPanelTab === 'bookmark'
                ? '새 북마크 태그 타입 추가'
                : '새 파일 태그 타입 추가 (예: 장소, 시간, 인물)'
            }
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white transition"
          >
            <Plus className="w-3 h-3 text-blue-400" />
            <span>타입</span>
          </button>
        </div>
      </div>

      {/* Tab Switcher: File Tags vs Bookmark Tags */}
      <div className="grid grid-cols-2 border-b border-zinc-800 bg-zinc-950 shrink-0">
        <button
          type="button"
          onClick={() => setTagPanelTab('file')}
          className={`flex items-center justify-center gap-1.5 py-2 text-[11px] font-semibold border-b-2 transition ${
            tagPanelTab === 'file'
              ? 'border-blue-500 text-blue-300 bg-blue-950/20'
              : 'border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/50'
          }`}
        >
          <TagIcon className="w-3 h-3" />
          <span>파일 태그</span>
          {selectedFileTagIds.size > 0 && (
            <span className="px-1 rounded bg-blue-500/20 text-blue-300 font-mono text-[10px]">
              {selectedFileTagIds.size}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setTagPanelTab('bookmark')}
          className={`flex items-center justify-center gap-1.5 py-2 text-[11px] font-semibold border-b-2 transition ${
            tagPanelTab === 'bookmark'
              ? 'border-red-500 text-red-300 bg-red-950/20'
              : 'border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/50'
          }`}
        >
          <Star className="w-3 h-3" />
          <span>북마크 태그</span>
          {selectedBookmarkTagIds.size > 0 && (
            <span className="px-1 rounded bg-red-500/20 text-red-300 font-mono text-[10px]">
              {selectedBookmarkTagIds.size}
            </span>
          )}
        </button>
      </div>

      {/* Add New Tag Type Inline Form */}
      {isAddingType && (
        <div className="p-2.5 border-b border-zinc-800 bg-zinc-900/70 space-y-2 shrink-0">
          <input
            type="text"
            autoFocus
            value={newTypeName}
            onChange={(e) => setNewTypeName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreateType()
              if (e.key === 'Escape') setIsAddingType(false)
            }}
            placeholder="태그 타입 이름 (예: 인물)"
            className="w-full bg-zinc-950 border border-zinc-700 focus:border-blue-500 rounded px-2 py-1 text-xs text-zinc-100 outline-none"
          />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1">
              {COLOR_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewTypeColor(c)}
                  style={{ backgroundColor: c }}
                  className={`w-4 h-4 rounded-full transition ${
                    newTypeColor === c ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setIsAddingType(false)}
                className="px-2 py-0.5 text-[11px] text-zinc-400 hover:text-zinc-200"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleCreateType}
                className="px-2 py-0.5 text-[11px] bg-blue-600 hover:bg-blue-500 text-white rounded font-medium"
              >
                추가
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Options Bar: Play from Bookmark + Untagged-only (file tab) / Selected Bookmark Banner + Filter Logic */}
      <div className="px-2.5 py-2 border-b border-zinc-800/80 bg-zinc-900/20 space-y-1.5 shrink-0 text-[11px]">
        <label
          className="flex items-center gap-2 cursor-pointer text-zinc-300 hover:text-white select-none"
          title="체크 시 동영상 선택 시 저장된 북마크 시작 위치부터 재생합니다"
        >
          <input
            type="checkbox"
            checked={settings.playFromBookmark}
            onChange={(e) => setPlayFromBookmark(e.target.checked)}
            className="rounded bg-zinc-900 border-zinc-700 text-amber-500 focus:ring-0 cursor-pointer"
          />
          <BookmarkCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="truncate">북마크 위치부터 재생</span>
        </label>

        {tagPanelTab === 'file' ? (
          <label
            className="flex items-center gap-2 cursor-pointer text-zinc-300 hover:text-white select-none"
            title="체크 시 태그가 적용되지 않은 파일만 탐색기에 표시합니다"
          >
            <input
              type="checkbox"
              checked={showUntaggedOnly}
              onChange={(e) => setShowUntaggedOnly(e.target.checked)}
              className="rounded bg-zinc-900 border-zinc-700 text-emerald-500 focus:ring-0 cursor-pointer"
            />
            <TagIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">미태그 파일만 보기</span>
          </label>
        ) : (
          <div
            className={`px-2 py-1 rounded border text-[10px] flex items-center justify-between gap-1.5 ${
              activeBookmarkObj
                ? 'bg-red-950/30 border-red-700/50 text-red-200'
                : 'bg-zinc-900/60 border-zinc-800 text-zinc-400'
            }`}
          >
            <div className="flex items-center gap-1 min-w-0">
              <Star
                className={`w-3 h-3 shrink-0 ${
                  activeBookmarkObj ? 'text-red-400 fill-red-400' : 'text-zinc-500'
                }`}
              />
              <span className="truncate">
                {activeBookmarkObj
                  ? `선택 북마크 ${formatDurationShort(activeBookmarkObj.startTime)}${
                      activeBookmarkObj.endTime !== undefined
                        ? `~${formatDurationShort(activeBookmarkObj.endTime)}`
                        : ''
                    }`
                  : '북마크 선택 또는 드래그하여 태그 적용'}
              </span>
            </div>
            {activeBookmarkObj && (
              <span className="text-[9px] px-1 py-0.2 rounded bg-red-500/20 text-red-200 font-mono shrink-0">
                {activeBookmarkObj.tagIds?.length || 0}태그
              </span>
            )}
          </div>
        )}

        {(tagPanelTab === 'bookmark' || totalSelectedCount > 0) && (
          <div className="flex items-center justify-between gap-1 pt-0.5">
            {tagPanelTab === 'bookmark' ? (
              <button
                type="button"
                onClick={() => setCrossSearchFileTags(!crossSearchFileTags)}
                title="켜면 하단(또는 우측 2열)에 파일 태그를 함께 표시하여 북마크 태그와 파일 태그를 AND 조건으로 교차검색합니다"
                className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] transition ${
                  crossSearchFileTags
                    ? 'bg-blue-600/25 border-blue-500/60 text-blue-200 font-medium'
                    : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-300 hover:text-white'
                }`}
              >
                <TagIcon className="w-3 h-3 text-blue-400 shrink-0" />
                <span>파일태그 교차검색</span>
                {selectedFileTagIds.size > 0 && (
                  <span className="px-1 rounded bg-blue-500/25 text-blue-200 font-mono text-[9px]">
                    {selectedFileTagIds.size}
                  </span>
                )}
              </button>
            ) : (
              <span />
            )}

            {totalSelectedCount > 0 && (
              <button
                type="button"
                onClick={clearTagFilters}
                className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-950/60 hover:bg-blue-900/70 border border-blue-700/50 text-[10px] text-blue-300 transition shrink-0"
              >
                <X className="w-2.5 h-2.5" />
                <span>해제 ({totalSelectedCount})</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Active-Tab Tags Section */}
      <div className="flex-1 overflow-y-auto p-2 space-y-3">
        {tagPanelTab === 'bookmark' && crossSearchFileTags ? (
          <div className={isWide ? 'grid grid-cols-2 gap-2 items-start' : 'space-y-3'}>
            {renderTagSection('bookmark', false)}
            <div className={isWide ? '' : 'pt-2 border-t border-zinc-800/80'}>
              {renderTagSection('file', true)}
            </div>
          </div>
        ) : (
          renderTagSection(tagPanelTab, false)
        )}
      </div>

      {/* Pinned Footer: Temporary Trash (also draggable into TagSlots) */}
      <div className="p-2 border-t border-zinc-800 bg-zinc-900/50 shrink-0">
        <div
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-fmo-temp-trash', '1')
            e.dataTransfer.effectAllowed = 'copyMove'
          }}
          onClick={() => setViewingTrash(!viewingTrash)}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setTrashContextMenu({ x: e.clientX, y: e.clientY })
          }}
          onDragOver={(e) => {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            setTrashDragOver(true)
          }}
          onDragLeave={() => setTrashDragOver(false)}
          onDrop={handleTrashDrop}
          title="좌클릭: 임시휴지통 보기 / 드래그하여 태그 슬롯에 지정 / 파일 드롭하여 이동 / 우클릭: 비우기·복원"
          className={`flex items-center justify-between px-2.5 py-2 rounded-lg border cursor-pointer transition select-none ${
            trashDragOver
              ? 'border-red-400 bg-red-950/50 text-red-200 ring-2 ring-red-500/40'
              : viewingTrash
                ? 'border-red-500/60 bg-red-950/40 text-red-200 font-medium'
                : 'border-zinc-800 bg-zinc-950/70 hover:bg-zinc-800/80 text-zinc-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Trash2
              className={`w-4 h-4 shrink-0 ${
                tempTrash.length > 0 || viewingTrash ? 'text-red-400' : 'text-zinc-500'
              }`}
            />
            <span className="text-xs truncate">임시휴지통</span>
          </div>
          <span
            className={`text-[11px] font-mono px-1.5 py-0.5 rounded ${
              tempTrash.length > 0
                ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                : 'bg-zinc-900 text-zinc-500'
            }`}
          >
            {tempTrash.length}
          </span>
        </div>
      </div>

      {/* Right-Click Context Menu for Temporary Trash */}
      {trashContextMenu && (
        <div
          style={{
            left: Math.min(trashContextMenu.x, window.innerWidth - 220),
            top: Math.min(trashContextMenu.y, window.innerHeight - 100)
          }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl py-1.5 text-xs"
        >
          <button
            type="button"
            disabled={tempTrash.length === 0}
            onClick={() => {
              setTrashContextMenu(null)
              setEmptyTrashModalOpen(true)
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-red-400 hover:bg-red-950/50 disabled:opacity-40 disabled:hover:bg-transparent transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>휴지통 비우기 (영구 삭제)</span>
          </button>
          <button
            type="button"
            disabled={tempTrash.length === 0}
            onClick={() => {
              setTrashContextMenu(null)
              restoreAllTempTrash()
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 disabled:hover:bg-transparent transition"
          >
            <RotateCcw className="w-3.5 h-3.5 text-emerald-400" />
            <span>모두 복원</span>
          </button>
        </div>
      )}
    </div>
  )
}
