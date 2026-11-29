import React, { useState, useEffect, useMemo } from 'react'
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
  Filter
} from 'lucide-react'
import { useTagStore } from '../store/useTagStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { FileEntry, TagType } from '../types'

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
    knownFiles,
    indexedFiles,
    activeWorkspaceId,
    selectedTagIds,
    viewingTrash,
    isIndexing,
    tempTrash,
    toggleTagFilter,
    clearTagFilters,
    setViewingTrash,
    syncExplorerWithTagView,
    createTagType,
    updateTagType,
    deleteTagType,
    createTag,
    updateTag,
    deleteTag,
    reindexActiveWorkspace,
    getTagFileCounts,
    moveFilesToTempTrash,
    restoreAllTempTrash,
    setEmptyTrashModalOpen
  } = useTagStore()

  const { settings, setPlayFromBookmark, setTagFilterLogic } = useSettingsStore()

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

  const [trashDragOver, setTrashDragOver] = useState(false)
  const [trashContextMenu, setTrashContextMenu] = useState<{ x: number; y: number } | null>(null)

  const tagCounts = useMemo(
    () => getTagFileCounts(),
    [getTagFileCounts, tags, tempTrash, fileTags, knownFiles, indexedFiles, activeWorkspaceId]
  )
  const sortedTypes = useMemo(() => [...tagTypes].sort((a, b) => a.order - b.order), [tagTypes])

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
    await createTagType(trimmed, newTypeColor)
    setNewTypeName('')
    setIsAddingType(false)
  }

  const handleCreateTag = async (typeId: string) => {
    const trimmed = newTagName.trim()
    if (!trimmed) {
      setAddingTagForTypeId(null)
      return
    }
    await createTag(trimmed, typeId)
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

  const handleTrashDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setTrashDragOver(false)
    const json = e.dataTransfer.getData('application/json')
    if (!json) return
    try {
      const parsed = JSON.parse(json)
      const items: FileEntry[] = Array.isArray(parsed.items)
        ? parsed.items
        : parsed.path
          ? [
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
          : []
      if (items.length > 0) {
        await moveFilesToTempTrash(items)
      }
    } catch {
      // ignore invalid drag payload
    }
  }

  return (
    <div className="flex flex-col h-full bg-zinc-950 border-r border-zinc-800 text-zinc-200 relative">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800/80 bg-zinc-900/40 shrink-0">
        <div className="flex items-center gap-1.5">
          <TagIcon className="w-3.5 h-3.5 text-blue-400" />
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
            title="새 태그 타입 추가 (예: 장소, 시간, 인물)"
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white transition"
          >
            <Plus className="w-3 h-3 text-blue-400" />
            <span>타입</span>
          </button>
        </div>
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

      {/* Options Bar: Play from Bookmark + Filter Logic */}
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

        <div className="flex items-center justify-between gap-1 pt-0.5">
          <button
            type="button"
            onClick={async () => {
              await setTagFilterLogic(
                settings.tagFilterLogic === 'type-and-within-or'
                  ? 'all-and'
                  : 'type-and-within-or'
              )
              if (selectedTagIds.size > 0 && !viewingTrash) {
                syncExplorerWithTagView()
              }
            }}
            title={
              settings.tagFilterLogic === 'type-and-within-or'
                ? '현재: 타입 간 AND, 같은 타입 내 OR (클릭하여 전체 AND로 전환)'
                : '현재: 선택한 모든 태그 AND (클릭하여 타입별 분리 모드로 전환)'
            }
            className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[10px] text-zinc-400 hover:text-zinc-200 transition"
          >
            <Filter className="w-3 h-3 text-blue-400" />
            <span>
              {settings.tagFilterLogic === 'type-and-within-or'
                ? '타입별 분리 (AND/OR)'
                : '전체 교집합 (AND)'}
            </span>
          </button>

          {selectedTagIds.size > 0 && (
            <button
              type="button"
              onClick={clearTagFilters}
              className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-950/60 hover:bg-blue-900/70 border border-blue-700/50 text-[10px] text-blue-300 transition"
            >
              <X className="w-2.5 h-2.5" />
              <span>해제 ({selectedTagIds.size})</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Tag Type Groups */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {sortedTypes.map((tagType) => {
          const typeTags = tags.filter((t) => t.typeId === tagType.id)
          const isCollapsed = collapsedTypes.has(tagType.id)

          return (
            <div
              key={tagType.id}
              className="rounded-lg border border-zinc-800/80 bg-zinc-900/30 overflow-hidden"
            >
              {/* Type Header */}
              <div className="group flex items-center justify-between px-2 py-1.5 bg-zinc-900/60 hover:bg-zinc-900 transition">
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
                  <span className="text-[10px] text-zinc-500 font-mono">({typeTags.length})</span>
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
                  {sortedTypes.length > 1 && (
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

              {/* Tags List */}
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
                          if (e.key === 'Enter') handleCreateTag(tagType.id)
                          if (e.key === 'Escape') setAddingTagForTypeId(null)
                        }}
                        onBlur={() => handleCreateTag(tagType.id)}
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
                      const isChecked = selectedTagIds.has(tag.id)
                      const count = tagCounts[tag.id] || 0
                      const color = tag.color || tagType.color

                      return (
                        <div
                          key={tag.id}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData(
                              'application/x-fmo-tag',
                              JSON.stringify({ tagId: tag.id })
                            )
                            e.dataTransfer.effectAllowed = 'copy'
                          }}
                          className={`group flex items-center justify-between gap-1.5 px-1.5 py-1 rounded-md text-xs transition cursor-pointer ${
                            isChecked
                              ? 'bg-blue-600/20 text-blue-200 border border-blue-500/40'
                              : 'hover:bg-zinc-800/60 text-zinc-300 border border-transparent'
                          }`}
                          onClick={() => {
                            if (editingTagId !== tag.id) {
                              toggleTagFilter(tag.id)
                            }
                          }}
                          title="체크하여 필터링 / 태그 슬롯(1~18)으로 드래그하여 단축키 할당"
                        >
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {}}
                              onClick={(e) => {
                                e.stopPropagation()
                                toggleTagFilter(tag.id)
                              }}
                              className="rounded bg-zinc-900 border-zinc-700 text-blue-500 focus:ring-0 cursor-pointer shrink-0"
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

      {/* Pinned Footer: Temporary Trash */}
      <div className="p-2 border-t border-zinc-800 bg-zinc-900/50 shrink-0">
        <div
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
          title="좌클릭: 임시휴지통 보기 / 우클릭: 휴지통 비우기(물리적 삭제) 또는 모두 복원 / 파일 드래그하여 이동"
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
