import React, { useState, useEffect, useRef } from 'react'
import {
  Table,
  LayoutGrid,
  RotateCcw,
  RotateCw,
  Settings as SettingsIcon,
  Sliders,
  Sparkles,
  Bookmark,
  Sun,
  Moon,
  Trash2,
  Check,
  Tag as TagIcon,
  FolderInput,
  FolderKanban,
  RefreshCw,
  X
} from 'lucide-react'
import { FolderTree } from './components/FolderTree'
import { TagPanel } from './components/TagPanel'
import { TargetSlots } from './components/TargetSlots'
import { TagSlots } from './components/TagSlots'
import { FolderContents } from './components/FolderContents'
import { MediaPreview } from './components/MediaPreview'
import { SettingsModal } from './components/SettingsModal'
import { ConflictModal } from './components/ConflictModal'
import { WorkspaceModal } from './components/WorkspaceModal'
import { EmptyTrashConfirmModal } from './components/EmptyTrashConfirmModal'

import { useExplorerStore } from './store/useExplorerStore'
import { useSettingsStore } from './store/useSettingsStore'
import { useUndoStore } from './store/useUndoStore'
import { useTagStore } from './store/useTagStore'
import { useTransferStore } from './store/useTransferStore'
import { useKeyboardRouter } from './hooks/useKeyboardRouter'

export const App: React.FC = () => {
  // Global Keyboard Router (Hotkeys & Focus Guard)
  useKeyboardRouter()

  // Stores
  const {
    tabs,
    activeTabId,
    setTabViewMode,
    setThumbnailSize,
    presets,
    loadPresets,
    saveCurrentAsPreset,
    applyPreset,
    deletePreset
  } = useExplorerStore()

  const { settings, loadSettings, openSettings, setTheme, setAppMode } = useSettingsStore()
  const {
    actionUndoStack,
    actionRedoStack,
    isUndoing,
    isRedoing,
    triggerUndo,
    triggerRedo,
    loadHistory
  } = useUndoStore()

  const {
    workspaces,
    activeWorkspaceId,
    isIndexing,
    tagSlotPresets,
    toast,
    loadTagDb,
    setActiveWorkspace,
    setWorkspaceModalOpen,
    reindexActiveWorkspace,
    saveTagSlotPreset,
    applyTagSlotPreset,
    deleteTagSlotPreset,
    restoreFromTempTrash,
    dismissToast
  } = useTagStore()

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0]
  const viewMode = activeTab?.viewMode || 'details'
  const thumbnailSize = activeTab?.thumbnailSize || 120
  const appMode = settings.appMode || 'tag'

  // Preset Popover
  const [isPresetOpen, setIsPresetOpen] = useState(false)
  const [presetTab, setPresetTab] = useState<'tag' | 'move'>(appMode === 'tag' ? 'tag' : 'move')
  const [newPresetName, setNewPresetName] = useState('')
  const [presetSavedToast, setPresetSavedToast] = useState(false)
  const presetDropdownRef = useRef<HTMLDivElement>(null)

  // Resizable Panes State (Tree | TagPanel | Center | Preview)
  const [treeWidth, setTreeWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('fmo_v2_tree_width'))
    return saved >= 150 && saved <= 360 ? saved : 210
  })
  const [tagPanelWidth, setTagPanelWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('fmo_v2_tag_width'))
    return saved >= 170 && saved <= 760 ? saved : 220
  })
  const [rightWidth, setRightWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('fmo_v2_right_width'))
    return saved >= 260 ? saved : 380
  })

  const treeWidthRef = useRef(treeWidth)
  const tagPanelWidthRef = useRef(tagPanelWidth)
  const rightWidthRef = useRef(rightWidth)

  useEffect(() => {
    treeWidthRef.current = treeWidth
    tagPanelWidthRef.current = tagPanelWidth
    rightWidthRef.current = rightWidth
  }, [treeWidth, tagPanelWidth, rightWidth])

  const isDraggingTree = useRef(false)
  const isDraggingTagPanel = useRef(false)
  const isDraggingRight = useRef(false)

  // Initialize data & background transfer progress listener on mount
  useEffect(() => {
    loadSettings()
    loadPresets()
    loadHistory()
    loadTagDb()
    const unsubTransfer = useTransferStore.getState().initListener()
    return () => {
      unsubTransfer()
    }
  }, [loadSettings, loadPresets, loadHistory, loadTagDb])

  // Subscribe to folder load progress & automatic fingerprint tag re-linking events
  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    const unsubProgress = api?.onFolderLoadProgress?.((progress) => {
      useExplorerStore.getState().setLoadProgress(progress)
    })
    const unsubRelink = api?.onDbRelinked?.(async (payload) => {
      await useTagStore.getState().loadTagDb()
      if (useExplorerStore.getState().viewSource === 'tags') {
        useTagStore.getState().syncExplorerWithTagView()
      }
      if (!payload.silent && payload.relinkedCount > 0) {
        useTagStore
          .getState()
          .showToast(`이동/이름변경된 파일 ${payload.relinkedCount}개의 태그가 자동 복구되었습니다.`)
      }
    })
    return () => {
      unsubProgress?.()
      unsubRelink?.()
    }
  }, [])

  // Sync preset tab default when mode changes
  useEffect(() => {
    setPresetTab(appMode === 'tag' ? 'tag' : 'move')
  }, [appMode])

  // Close preset dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (presetDropdownRef.current && !presetDropdownRef.current.contains(e.target as Node)) {
        setIsPresetOpen(false)
      }
    }
    if (isPresetOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isPresetOpen])

  // Tree divider dragging
  const handleTreeDividerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault()
    isDraggingTree.current = true
    document.body.style.cursor = 'col-resize'

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!isDraggingTree.current) return
      const newWidth = Math.max(150, Math.min(360, moveEvent.clientX))
      setTreeWidth(newWidth)
    }

    const handleMouseUp = () => {
      isDraggingTree.current = false
      document.body.style.cursor = ''
      localStorage.setItem('fmo_v2_tree_width', String(treeWidthRef.current))
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }

  // Tag panel divider dragging (TagPanel sits between Center Explorer and MediaPreview)
  const handleTagDividerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault()
    isDraggingTagPanel.current = true
    document.body.style.cursor = 'col-resize'

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!isDraggingTagPanel.current) return
      const maxTagWidth = Math.max(
        220,
        Math.min(760, window.innerWidth - treeWidthRef.current - rightWidthRef.current - 220)
      )
      const desired = window.innerWidth - rightWidthRef.current - moveEvent.clientX
      const newWidth = Math.max(170, Math.min(maxTagWidth, desired))
      setTagPanelWidth(newWidth)
    }

    const handleMouseUp = () => {
      isDraggingTagPanel.current = false
      document.body.style.cursor = ''
      localStorage.setItem('fmo_v2_tag_width', String(tagPanelWidthRef.current))
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }

  // Right divider dragging
  const handleRightDividerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault()
    isDraggingRight.current = true
    document.body.style.cursor = 'col-resize'

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!isDraggingRight.current) return
      const maxWidth = Math.max(
        680,
        window.innerWidth - treeWidthRef.current - tagPanelWidthRef.current - 220
      )
      const newWidth = Math.max(260, Math.min(maxWidth, window.innerWidth - moveEvent.clientX))
      setRightWidth(newWidth)
    }

    const handleMouseUp = () => {
      isDraggingRight.current = false
      document.body.style.cursor = ''
      localStorage.setItem('fmo_v2_right_width', String(rightWidthRef.current))
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }

  const lastUndoAction = actionUndoStack[0]
  const lastRedoAction = actionRedoStack[0]
  const totalPresetCount = presets.length + tagSlotPresets.length

  const handleSavePresetClick = async () => {
    const trimmed = newPresetName.trim()
    if (!trimmed) return
    const ok =
      presetTab === 'tag'
        ? await saveTagSlotPreset(trimmed)
        : await saveCurrentAsPreset(trimmed)
    if (ok) {
      setNewPresetName('')
      setPresetSavedToast(true)
      setTimeout(() => setPresetSavedToast(false), 1200)
    }
  }

  return (
    <div className="flex flex-col h-screen w-screen bg-zinc-950 text-zinc-100 select-none overflow-hidden font-sans relative">
      {/* ================= TOP NAVIGATION TOOLBAR ================= */}
      <header className="h-11 bg-zinc-900 border-b border-zinc-800 px-3 flex items-center justify-between gap-2 shrink-0 z-20">
        {/* Left: App Title + Mode Toggle + Workspace Controls */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-6 h-6 rounded bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow">
              <Sparkles className="w-3.5 h-3.5 text-white" />
            </div>
            <span className="font-semibold text-xs tracking-wide text-zinc-200 hidden xl:inline">
              Fast Media Organizer v2
            </span>
          </div>

          {/* Mode Toggle: File Move vs Tag Management */}
          <div
            title="단축키 모드 전환 (Ctrl+M)"
            className="flex items-center bg-zinc-950 p-0.5 rounded-lg border border-zinc-800 text-xs shrink-0"
          >
            <button
              type="button"
              onClick={() => setAppMode('move')}
              className={`flex items-center gap-1 px-2 py-1 rounded-md transition ${
                appMode === 'move'
                  ? 'bg-blue-600 text-white font-medium shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span>파일 이동</span>
            </button>
            <button
              type="button"
              onClick={() => setAppMode('tag')}
              className={`flex items-center gap-1 px-2 py-1 rounded-md transition ${
                appMode === 'tag'
                  ? 'bg-emerald-600 text-white font-medium shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <TagIcon className="w-3.5 h-3.5" />
              <span>태그 관리</span>
            </button>
          </div>

          {/* Workspace Selector & Re-index Button */}
          <div className="flex items-center gap-1 bg-zinc-950 px-1.5 py-0.5 rounded-lg border border-zinc-800 text-xs shrink-0">
            <FolderKanban className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <select
              value={activeWorkspaceId || ''}
              onChange={(e) => setActiveWorkspace(e.target.value || null)}
              title="활성 워크스페이스 선택"
              className="bg-transparent text-zinc-200 text-xs outline-none cursor-pointer max-w-[140px]"
            >
              {workspaces.length === 0 ? (
                <option value="" className="bg-zinc-900">
                  워크스페이스 없음
                </option>
              ) : (
                workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id} className="bg-zinc-900">
                    {ws.name} ({ws.folders.length})
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={() => setWorkspaceModalOpen(true)}
              title="워크스페이스 및 다중 폴더 관리"
              className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px] text-zinc-300 hover:text-white transition"
            >
              관리
            </button>
            <button
              type="button"
              onClick={() => reindexActiveWorkspace()}
              disabled={isIndexing}
              title="워크스페이스 파일 색인 다시하기 (Ctrl+Shift+R)"
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-600/20 hover:bg-blue-600/40 border border-blue-500/30 text-[11px] text-blue-300 hover:text-white transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${isIndexing ? 'animate-spin' : ''}`} />
              <span className="hidden md:inline">색인 갱신</span>
            </button>
          </div>
        </div>

        {/* Center Actions: View Mode, Thumbnail Slider */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center bg-zinc-950 p-0.5 rounded-lg border border-zinc-800 text-xs">
            <button
              onClick={() => setTabViewMode('details')}
              title="자세히 보기 (Details Table)"
              className={`flex items-center gap-1 px-2 py-1 rounded-md transition ${
                viewMode === 'details'
                  ? 'bg-zinc-800 text-blue-400 font-medium shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Table className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">자세히</span>
            </button>
            <button
              onClick={() => setTabViewMode('grid')}
              title="썸네일 격자 보기 (Grid)"
              className={`flex items-center gap-1 px-2 py-1 rounded-md transition ${
                viewMode === 'grid'
                  ? 'bg-zinc-800 text-blue-400 font-medium shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">썸네일</span>
            </button>
          </div>

          <div className="hidden md:flex items-center gap-1.5 text-xs text-zinc-400 bg-zinc-950/60 px-2 py-1 rounded-lg border border-zinc-800">
            <Sliders className="w-3.5 h-3.5 text-zinc-500" />
            <input
              type="range"
              min="70"
              max="240"
              value={thumbnailSize}
              onChange={(e) => setThumbnailSize(Number(e.target.value))}
              title="썸네일 크기 변경"
              className="w-16 lg:w-20 accent-blue-500 h-1.5 bg-zinc-800 rounded cursor-pointer"
            />
            <span className="font-mono text-[10px] w-8 text-right">{thumbnailSize}px</span>
          </div>
        </div>

        {/* Right Actions: Presets, Theme Toggle, Undo & Settings */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Preset Management Dropdown */}
          <div className="relative" ref={presetDropdownRef}>
            <button
              onClick={() => setIsPresetOpen(!isPresetOpen)}
              title="태그 슬롯 프리셋 & 타겟 폴더 프리셋 저장/불러오기"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 transition"
            >
              <Bookmark className="w-3.5 h-3.5 text-blue-400" />
              <span>프리셋 ({totalPresetCount})</span>
            </button>

            {isPresetOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-80 bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl p-3 z-50 text-xs space-y-3 animate-in fade-in zoom-in-95 duration-100">
                <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
                  <div className="flex items-center gap-1 bg-zinc-950 p-0.5 rounded-lg border border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setPresetTab('tag')}
                      className={`px-2 py-0.5 rounded text-[11px] transition ${
                        presetTab === 'tag'
                          ? 'bg-emerald-600 text-white font-medium'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      태그 슬롯 ({tagSlotPresets.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPresetTab('move')}
                      className={`px-2 py-0.5 rounded text-[11px] transition ${
                        presetTab === 'move'
                          ? 'bg-blue-600 text-white font-medium'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      폴더 이동 ({presets.length})
                    </button>
                  </div>
                  {presetSavedToast && (
                    <span className="text-[10px] text-emerald-400 flex items-center gap-0.5">
                      <Check className="w-3 h-3" /> 저장완료
                    </span>
                  )}
                </div>

                {/* Save current as new preset */}
                <div className="space-y-1.5">
                  <p className="text-[11px] text-zinc-400">
                    {presetTab === 'tag'
                      ? '현재 태그 슬롯 1~18 구성 저장'
                      : '현재 경로 & 타겟폴더 1~18 저장'}
                  </p>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      placeholder={
                        presetTab === 'tag'
                          ? '태그 프리셋 이름 (예: 장소+시간)'
                          : '폴더 프리셋 이름 (예: 여행사진 정리)'
                      }
                      value={newPresetName}
                      onChange={(e) => setNewPresetName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSavePresetClick()
                      }}
                      className="flex-1 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100 outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={handleSavePresetClick}
                      className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded font-medium text-xs shrink-0 transition"
                    >
                      저장
                    </button>
                  </div>
                </div>

                {/* Presets List */}
                <div className="space-y-1 pt-1">
                  <p className="text-[11px] text-zinc-400">저장된 프리셋 목록</p>
                  {presetTab === 'tag' ? (
                    tagSlotPresets.length === 0 ? (
                      <p className="text-[11px] text-zinc-500 italic py-2 text-center">
                        저장된 태그 슬롯 프리셋이 없습니다
                      </p>
                    ) : (
                      <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                        {tagSlotPresets.map((preset) => {
                          const assignedCount = Object.values(preset.slots || {}).filter(
                            Boolean
                          ).length
                          return (
                            <div
                              key={preset.id}
                              className="flex items-center justify-between p-1.5 rounded-lg bg-zinc-950/60 hover:bg-zinc-800/60 border border-zinc-800/80 transition group"
                            >
                              <div
                                onClick={() => {
                                  applyTagSlotPreset(preset)
                                  setIsPresetOpen(false)
                                }}
                                className="flex-1 min-w-0 cursor-pointer"
                              >
                                <p className="font-medium text-zinc-200 truncate group-hover:text-emerald-400 flex items-center gap-1">
                                  <span
                                    className={`px-1 py-0 rounded text-[9px] font-mono shrink-0 ${
                                      (preset.scope || 'file') === 'bookmark'
                                        ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                                        : 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                                    }`}
                                  >
                                    {(preset.scope || 'file') === 'bookmark' ? '북마크' : '파일'}
                                  </span>
                                  <span className="truncate">{preset.name}</span>
                                </p>
                                <p className="text-[10px] text-zinc-500 font-mono">
                                  {assignedCount}개 태그 슬롯 할당
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  deleteTagSlotPreset(preset.id)
                                }}
                                title="프리셋 삭제"
                                className="p-1 text-zinc-500 hover:text-red-400 rounded transition opacity-0 group-hover:opacity-100"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    )
                  ) : presets.length === 0 ? (
                    <p className="text-[11px] text-zinc-500 italic py-2 text-center">
                      저장된 폴더 이동 프리셋이 없습니다
                    </p>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                      {presets.map((preset) => (
                        <div
                          key={preset.id}
                          className="flex items-center justify-between p-1.5 rounded-lg bg-zinc-950/60 hover:bg-zinc-800/60 border border-zinc-800/80 transition group"
                        >
                          <div
                            onClick={() => {
                              applyPreset(preset)
                              setIsPresetOpen(false)
                            }}
                            className="flex-1 min-w-0 cursor-pointer"
                          >
                            <p className="font-medium text-zinc-200 truncate group-hover:text-blue-400">
                              {preset.name}
                            </p>
                            <p className="text-[10px] text-zinc-500 truncate font-mono">
                              {preset.folderPath}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              deletePreset(preset.id)
                            }}
                            title="프리셋 삭제"
                            className="p-1 text-zinc-500 hover:text-red-400 rounded transition opacity-0 group-hover:opacity-100"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Quick Theme Toggle Button */}
          <button
            onClick={() => setTheme(settings.theme === 'dark' ? 'light' : 'dark')}
            title={`테마 전환 (${settings.theme === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환'})`}
            className="flex items-center gap-1.5 p-1.5 rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 transition"
          >
            {settings.theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-indigo-400" />
            )}
          </button>

          {/* Undo Button */}
          <button
            onClick={() => triggerUndo()}
            disabled={actionUndoStack.length === 0 || isUndoing}
            title={
              lastUndoAction
                ? `실행 취소 (Ctrl+Z) - ${lastUndoAction.label}`
                : '실행 취소 (Ctrl+Z) - 기록 없음'
            }
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40 disabled:hover:bg-zinc-950 transition"
          >
            <RotateCcw
              className={`w-3.5 h-3.5 ${isUndoing ? 'animate-spin text-amber-400' : 'text-amber-400'}`}
            />
            <span className="hidden xl:inline">실행 취소</span>
            {actionUndoStack.length > 0 && (
              <span className="bg-zinc-800 text-zinc-400 font-mono text-[10px] px-1 rounded">
                {actionUndoStack.length}
              </span>
            )}
          </button>

          {/* Redo Button */}
          <button
            onClick={() => triggerRedo()}
            disabled={actionRedoStack.length === 0 || isRedoing}
            title={
              lastRedoAction
                ? `다시 실행 (Ctrl+Y / Ctrl+Shift+Z) - ${lastRedoAction.label}`
                : '다시 실행 (Ctrl+Y / Ctrl+Shift+Z) - 기록 없음'
            }
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40 disabled:hover:bg-zinc-950 transition"
          >
            <RotateCw
              className={`w-3.5 h-3.5 ${isRedoing ? 'animate-spin text-emerald-400' : 'text-emerald-400'}`}
            />
            <span className="hidden xl:inline">다시 실행</span>
            {actionRedoStack.length > 0 && (
              <span className="bg-zinc-800 text-zinc-400 font-mono text-[10px] px-1 rounded">
                {actionRedoStack.length}
              </span>
            )}
          </button>

          {/* Settings Button */}
          <button
            onClick={openSettings}
            title="설정 메뉴 열기"
            className="flex items-center gap-1.5 p-1.5 rounded-lg border border-zinc-800 bg-zinc-950 text-xs text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 transition"
          >
            <SettingsIcon className="w-4 h-4 text-zinc-400 hover:text-blue-400 transition" />
          </button>
        </div>
      </header>

      {/* ================= MAIN SPLIT LAYOUT (Tree | Center | TagPanel | Preview) ================= */}
      <div className="flex flex-1 overflow-hidden relative">
        {/* SECTION 1 (Left): Folder Tree */}
        <div style={{ width: `${treeWidth}px` }} className="shrink-0 h-full overflow-hidden">
          <FolderTree />
        </div>

        {/* Tree Resizable Divider */}
        <div
          onMouseDown={handleTreeDividerMouseDown}
          className="w-1 hover:w-1.5 bg-zinc-800 hover:bg-blue-500 cursor-col-resize transition-all shrink-0 z-10"
        />

        {/* CENTER PANE: Target/Tag Slots (Section 2) + Folder Contents (Section 3) */}
        <div className="flex-1 flex flex-col h-full overflow-hidden min-w-0">
          {/* SECTION 2 (Center-Top): Target Slots OR Tag Slots */}
          <div className="shrink-0">{appMode === 'move' ? <TargetSlots /> : <TagSlots />}</div>

          {/* SECTION 3 (Center-Bottom): Folder Contents & Tabs */}
          <div className="flex-1 overflow-hidden">
            <FolderContents />
          </div>
        </div>

        {/* TagPanel Resizable Divider */}
        <div
          onMouseDown={handleTagDividerMouseDown}
          className="w-1 hover:w-1.5 bg-zinc-800 hover:bg-blue-500 cursor-col-resize transition-all shrink-0 z-10"
        />

        {/* SECTION 3.5 (Between Explorer and Preview): Tag Panel + Temp Trash */}
        <div style={{ width: `${tagPanelWidth}px` }} className="shrink-0 h-full overflow-hidden">
          <TagPanel />
        </div>

        {/* Right Resizable Divider */}
        <div
          onMouseDown={handleRightDividerMouseDown}
          className="w-1 hover:w-1.5 bg-zinc-800 hover:bg-blue-500 cursor-col-resize transition-all shrink-0 z-10"
        />

        {/* SECTION 4 (Right): Media Preview */}
        <div
          style={{ width: `${rightWidth}px` }}
          className="shrink-0 h-full overflow-hidden border-l border-zinc-800"
        >
          <MediaPreview />
        </div>
      </div>

      {/* ================= GLOBAL TOAST BANNER ================= */}
      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2 rounded-xl bg-zinc-900/95 border border-zinc-700 shadow-2xl text-xs text-zinc-100 backdrop-blur-md">
          <span>{toast.text}</span>
          {toast.undoTrashPaths && toast.undoTrashPaths.length > 0 && (
            <button
              type="button"
              onClick={() => {
                restoreFromTempTrash(toast.undoTrashPaths!)
                dismissToast()
              }}
              className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium transition"
            >
              복원
            </button>
          )}
          <button
            type="button"
            onClick={dismissToast}
            className="text-zinc-400 hover:text-white p-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ================= MODALS ================= */}
      <SettingsModal />
      <ConflictModal />
      <WorkspaceModal />
      <EmptyTrashConfirmModal />
    </div>
  )
}

export default App
