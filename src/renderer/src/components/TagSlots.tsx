import React, { useState, useRef, useEffect, useMemo } from 'react'
import { X, Tag as TagIcon, Bookmark, Trash2, Check, Plus, Minus, Star } from 'lucide-react'
import { useTagStore, normalizePathKey } from '../store/useTagStore'
import { useExplorerStore } from '../store/useExplorerStore'
import { FileEntry } from '../types'

function formatShortTime(sec: number): string {
  if (isNaN(sec) || sec < 0) return '00:00'
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  if (h > 0) {
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
}

export const TagSlots: React.FC = () => {
  const {
    tagTypes,
    tags,
    fileTags,
    bookmarks,
    selectedBookmark,
    setSelectedBookmark,
    tagSlots,
    tagSlotPresets,
    highlightedTagSlot,
    setTagSlot,
    removeTagSlot,
    applyTagToFiles,
    applyTagSlotToSelectedFiles,
    saveTagSlotPreset,
    applyTagSlotPreset,
    deleteTagSlotPreset,
    createTag,
    getTagsForFile
  } = useTagStore()

  const { selectedFile } = useExplorerStore()

  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null)
  const [pickerSlotId, setPickerSlotId] = useState<number | null>(null)
  const [quickTagName, setQuickTagName] = useState('')
  const [quickTagTypeId, setQuickTagTypeId] = useState<string>('')
  const pickerRef = useRef<HTMLDivElement>(null)

  const [isPresetOpen, setIsPresetOpen] = useState(false)
  const [newPresetName, setNewPresetName] = useState('')
  const [presetSavedToast, setPresetSavedToast] = useState(false)
  const presetRef = useRef<HTMLDivElement>(null)

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags])
  const typeMap = useMemo(() => new Map(tagTypes.map((t) => [t.id, t])), [tagTypes])
  const sortedTypes = useMemo(() => [...tagTypes].sort((a, b) => a.order - b.order), [tagTypes])

  const activeBookmarkObj = useMemo(() => {
    if (!selectedBookmark || !selectedFile) return null
    if (normalizePathKey(selectedBookmark.filePath) !== normalizePathKey(selectedFile.path)) {
      return null
    }
    const list = bookmarks[normalizePathKey(selectedFile.path)] || []
    return list.find((b) => b.id === selectedBookmark.bookmarkId) || null
  }, [selectedBookmark, selectedFile, bookmarks])

  const selectedTargetTagIds = useMemo(() => {
    if (activeBookmarkObj) {
      return new Set<string>(activeBookmarkObj.tagIds || [])
    }
    if (!selectedFile) return new Set<string>()
    return new Set(getTagsForFile(selectedFile.path).map((t) => t.id))
  }, [activeBookmarkObj, selectedFile, getTagsForFile, tags, fileTags, bookmarks])

  useEffect(() => {
    if (!quickTagTypeId && sortedTypes.length > 0) {
      setQuickTagTypeId(sortedTypes[0].id)
    }
  }, [sortedTypes, quickTagTypeId])

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerSlotId(null)
      }
      if (presetRef.current && !presetRef.current.contains(e.target as Node)) {
        setIsPresetOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [])

  const handleDropOnSlot = async (e: React.DragEvent, slotId: number) => {
    e.preventDefault()
    setDragOverSlot(null)

    const tagData = e.dataTransfer.getData('application/x-fmo-tag')
    if (tagData) {
      try {
        const parsed = JSON.parse(tagData)
        if (parsed.tagId) {
          await setTagSlot(slotId, parsed.tagId)
          return
        }
      } catch {
        // ignore
      }
    }

    const assignedTagId = tagSlots[slotId]
    if (!assignedTagId) return

    const jsonData = e.dataTransfer.getData('application/json')
    if (jsonData) {
      try {
        const parsed = JSON.parse(jsonData)
        const items: FileEntry[] = Array.isArray(parsed.items)
          ? parsed.items
          : parsed.path
            ? [
                {
                  name: parsed.name || parsed.path,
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
          await applyTagToFiles(items, assignedTagId, 'add')
        }
      } catch {
        // ignore
      }
    }
  }

  const handleQuickCreateAndAssign = async (slotId: number) => {
    const trimmed = quickTagName.trim()
    if (!trimmed) return
    const typeId = quickTagTypeId || sortedTypes[0]?.id || 'type-general'
    const created = await createTag(trimmed, typeId)
    if (created) {
      await setTagSlot(slotId, created.id)
      setQuickTagName('')
      setPickerSlotId(null)
    }
  }

  const renderSlotCard = (slotId: number, isRow2: boolean) => {
    const tagId = tagSlots[slotId]
    const tag = tagId ? tagMap.get(tagId) : undefined
    const tagType = tag ? typeMap.get(tag.typeId) : undefined
    const color = tag?.color || tagType?.color || '#3b82f6'

    const isHighlighted = highlightedTagSlot?.slotId === slotId
    const highlightAction = highlightedTagSlot?.action
    const isDragOver = dragOverSlot === slotId
    const hasTagOnSelected = Boolean(tag && selectedTargetTagIds.has(tag.id))

    const displayNum = isRow2 ? slotId - 9 : slotId
    const badgeLabel = isRow2 ? `⇧${displayNum}` : `${displayNum}`
    const hotkeyGuide = isRow2
      ? `Shift+${displayNum} (태그 토글) / Ctrl+Shift+${displayNum} (태그 추가 후 다음)`
      : `${displayNum} (태그 토글) / Ctrl+${displayNum} (태그 추가 후 다음)`

    return (
      <div
        key={slotId}
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setDragOverSlot(slotId)
        }}
        onDragLeave={() => {
          if (dragOverSlot === slotId) setDragOverSlot(null)
        }}
        onDrop={(e) => handleDropOnSlot(e, slotId)}
        onClick={() => {
          if (tag) {
            applyTagSlotToSelectedFiles(slotId, false)
          } else {
            setPickerSlotId(pickerSlotId === slotId ? null : slotId)
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setPickerSlotId(pickerSlotId === slotId ? null : slotId)
        }}
        title={
          tag
            ? `태그 슬롯 ${slotId}: [${tagType?.name || '태그'}] ${tag.name}\n단축키: ${hotkeyGuide}\n좌클릭: 선택 대상에 태그 토글 / 우클릭: 태그 변경`
            : `태그 슬롯 ${slotId} (비어 있음)\n단축키: ${hotkeyGuide}\n클릭하여 태그 지정 또는 좌측 태그 드래그`
        }
        className={`relative group flex items-center justify-between px-2.5 py-1.5 rounded-lg border transition-all duration-150 cursor-pointer h-[44px] select-none ${
          isHighlighted
            ? highlightAction === 'add'
              ? 'animate-slot-tag border-emerald-500 bg-emerald-950/50 text-emerald-200'
              : 'animate-slot-move border-amber-500 bg-amber-950/40 text-amber-200'
            : isDragOver
              ? 'border-blue-400 bg-blue-900/30 ring-2 ring-blue-500/50'
              : tag
                ? hasTagOnSelected
                  ? 'border-emerald-500/70 bg-emerald-950/30 hover:bg-emerald-900/40 text-white'
                  : 'border-zinc-800 bg-zinc-900/90 hover:bg-zinc-800/90 hover:border-zinc-700 text-zinc-200'
                : 'border-dashed border-zinc-800/90 hover:border-zinc-700 bg-zinc-950/80 hover:bg-zinc-900/40 text-zinc-600'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1 mr-1">
          <span
            style={tag ? { borderColor: `${color}66`, color } : undefined}
            className={`px-1.5 py-0.5 rounded text-[11px] font-bold flex items-center justify-center font-mono shrink-0 border ${
              tag ? 'bg-zinc-950/90' : 'bg-zinc-900 text-zinc-600 border-zinc-800'
            }`}
          >
            {badgeLabel}
          </span>

          <div className="min-w-0 flex-1">
            {tag ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: color }}
                />
                <span className="truncate text-[13px] font-semibold text-zinc-100">{tag.name}</span>
                {hasTagOnSelected && <Check className="w-3 h-3 text-emerald-400 shrink-0" />}
              </div>
            ) : (
              <span className="text-[12px] text-zinc-500 truncate block">+ 태그 지정</span>
            )}
          </div>
        </div>

        {tag && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              removeTagSlot(slotId)
            }}
            title="슬롯 비우기"
            className="opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-red-400 hover:bg-zinc-800 p-1 rounded transition shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        {/* 1s Highlight Floating Badge */}
        {isHighlighted && (
          <div
            className={`absolute -top-3 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full text-[10px] font-bold shadow-lg animate-badge-bounce flex items-center gap-1 z-30 whitespace-nowrap ${
              highlightAction === 'add' ? 'bg-emerald-500 text-black' : 'bg-amber-500 text-black'
            }`}
          >
            {highlightAction === 'add' ? (
              <>
                <Plus className="w-2.5 h-2.5" /> +태그됨
              </>
            ) : (
              <>
                <Minus className="w-2.5 h-2.5" /> -해제됨
              </>
            )}
          </div>
        )}

        {/* Inline Tag Slot Picker Popover */}
        {pickerSlotId === slotId && (
          <div
            ref={pickerRef}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute left-0 top-full mt-1.5 w-64 bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl p-2.5 z-50 text-xs space-y-2"
          >
            <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5">
              <span className="font-semibold text-zinc-200">슬롯 {slotId} 태그 선택</span>
              <button
                type="button"
                onClick={() => setPickerSlotId(null)}
                className="text-zinc-500 hover:text-zinc-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="max-h-44 overflow-y-auto space-y-2 pr-0.5">
              {sortedTypes.map((type) => {
                const list = tags.filter((t) => t.typeId === type.id)
                if (list.length === 0) return null
                return (
                  <div key={type.id} className="space-y-1">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-zinc-400 uppercase px-1">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: type.color }}
                      />
                      <span>{type.name}</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {list.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={async () => {
                            await setTagSlot(slotId, item.id)
                            setPickerSlotId(null)
                          }}
                          className={`px-2 py-0.5 rounded-md border text-[11px] transition ${
                            tagId === item.id
                              ? 'border-blue-500 bg-blue-600/30 text-white'
                              : 'border-zinc-800 bg-zinc-950/70 hover:bg-zinc-800 text-zinc-300'
                          }`}
                        >
                          {item.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
              {tags.length === 0 && (
                <p className="text-[11px] text-zinc-500 text-center py-2">
                  생성된 태그가 없습니다. 아래에서 바로 추가하세요.
                </p>
              )}
            </div>

            {/* Quick create tag */}
            <div className="pt-1.5 border-t border-zinc-800 space-y-1.5">
              <div className="flex gap-1">
                <select
                  value={quickTagTypeId}
                  onChange={(e) => setQuickTagTypeId(e.target.value)}
                  className="bg-zinc-950 border border-zinc-700 rounded px-1.5 py-1 text-[11px] text-zinc-200 outline-none max-w-[85px]"
                >
                  {sortedTypes.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={quickTagName}
                  onChange={(e) => setQuickTagName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleQuickCreateAndAssign(slotId)
                    if (e.key === 'Escape') setPickerSlotId(null)
                  }}
                  placeholder="새 태그 이름"
                  className="flex-1 min-w-0 bg-zinc-950 border border-zinc-700 focus:border-blue-500 rounded px-2 py-1 text-[11px] text-zinc-100 outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleQuickCreateAndAssign(slotId)}
                  className="px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded text-[11px] font-medium shrink-0"
                >
                  추가
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="w-full bg-zinc-950/90 border-b border-zinc-800 px-2.5 py-2 relative">
      {/* Header */}
      <div className="flex items-center justify-between mb-1.5 px-0.5 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <TagIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold tracking-wide text-zinc-300 uppercase shrink-0">
            태그 슬롯 (18개)
          </span>

          {activeBookmarkObj ? (
            <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-red-950/50 border border-red-500/50 text-[11px] text-red-200 shrink-0">
              <Star className="w-3 h-3 text-red-400 fill-red-400" />
              <span className="font-mono">
                북마크 태깅 중: {formatShortTime(activeBookmarkObj.startTime)}
              </span>
              <button
                type="button"
                onClick={() => setSelectedBookmark(null)}
                className="px-1.5 py-0 rounded bg-zinc-900 hover:bg-zinc-800 text-[10px] text-zinc-200 border border-zinc-700"
              >
                파일 태깅으로
              </button>
            </div>
          ) : (
            <span className="text-[10px] text-zinc-500 hidden sm:inline truncate">
              <span className="font-mono text-blue-400">1~9 / Shift+1~9</span>(태그 토글)
              &nbsp;·&nbsp;
              <span className="font-mono text-emerald-400">Ctrl+숫자 / Ctrl+Shift+숫자</span>(태그
              추가 후 다음)
            </span>
          )}
        </div>

        {/* Tag Slot Presets Dropdown */}
        <div className="relative shrink-0" ref={presetRef}>
          <button
            type="button"
            onClick={() => setIsPresetOpen(!isPresetOpen)}
            title="현재 18개 태그 슬롯 구성을 프리셋으로 저장하거나 불러옵니다"
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 hover:text-white transition"
          >
            <Bookmark className="w-3 h-3 text-emerald-400" />
            <span>태그 프리셋 ({tagSlotPresets.length})</span>
          </button>

          {isPresetOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-72 bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl p-3 z-50 text-xs space-y-2.5">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5">
                <span className="font-semibold text-zinc-200">태그 슬롯 프리셋</span>
                {presetSavedToast && (
                  <span className="text-[10px] text-emerald-400 flex items-center gap-0.5">
                    <Check className="w-3 h-3" /> 저장됨
                  </span>
                )}
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter' && newPresetName.trim()) {
                      const ok = await saveTagSlotPreset(newPresetName)
                      if (ok) {
                        setNewPresetName('')
                        setPresetSavedToast(true)
                        setTimeout(() => setPresetSavedToast(false), 1200)
                      }
                    }
                  }}
                  placeholder="프리셋 이름 (예: 여행 태그)"
                  className="flex-1 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (newPresetName.trim()) {
                      const ok = await saveTagSlotPreset(newPresetName)
                      if (ok) {
                        setNewPresetName('')
                        setPresetSavedToast(true)
                        setTimeout(() => setPresetSavedToast(false), 1200)
                      }
                    }
                  }}
                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded font-medium text-xs shrink-0"
                >
                  저장
                </button>
              </div>

              <div className="max-h-44 overflow-y-auto space-y-1">
                {tagSlotPresets.length === 0 ? (
                  <p className="text-[11px] text-zinc-500 italic py-2 text-center">
                    저장된 태그 프리셋이 없습니다
                  </p>
                ) : (
                  tagSlotPresets.map((preset) => {
                    const count = Object.values(preset.slots || {}).filter(Boolean).length
                    return (
                      <div
                        key={preset.id}
                        className="flex items-center justify-between p-1.5 rounded-lg bg-zinc-950/60 hover:bg-zinc-800/60 border border-zinc-800/80 group"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            applyTagSlotPreset(preset)
                            setIsPresetOpen(false)
                          }}
                          className="flex-1 min-w-0 text-left"
                        >
                          <p className="font-medium text-zinc-200 truncate group-hover:text-emerald-400">
                            {preset.name}
                          </p>
                          <p className="text-[10px] text-zinc-500 font-mono">{count}개 슬롯 할당</p>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteTagSlotPreset(preset.id)}
                          title="프리셋 삭제"
                          className="p-1 text-zinc-500 hover:text-red-400 rounded opacity-0 group-hover:opacity-100 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2-Row Compact Grid */}
      <div className="flex flex-col gap-1.5">
        <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-1.5">
          {Array.from({ length: 9 }, (_, i) => i + 1).map((slotId) => renderSlotCard(slotId, false))}
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-1.5">
          {Array.from({ length: 9 }, (_, i) => i + 10).map((slotId) => renderSlotCard(slotId, true))}
        </div>
      </div>
    </div>
  )
}
