import React, { useState, useEffect } from 'react'
import { X, FolderKanban, Plus, Trash2, RefreshCw, FolderPlus, Check, Edit2 } from 'lucide-react'
import { useTagStore } from '../store/useTagStore'

export const WorkspaceModal: React.FC = () => {
  const {
    isWorkspaceModalOpen,
    setWorkspaceModalOpen,
    workspaces,
    activeWorkspaceId,
    indexedFiles,
    isIndexing,
    createWorkspace,
    updateWorkspace,
    deleteWorkspace,
    setActiveWorkspace,
    reindexWorkspace
  } = useTagStore()

  const [newWsName, setNewWsName] = useState('')
  const [newWsFolders, setNewWsFolders] = useState<string[]>([])
  const [manualFolderInput, setManualFolderInput] = useState('')
  const [editingWsId, setEditingWsId] = useState<string | null>(null)
  const [editWsName, setEditWsName] = useState('')
  const [addFolderForWsId, setAddFolderForWsId] = useState<string | null>(null)
  const [addFolderPath, setAddFolderPath] = useState('')

  useEffect(() => {
    if (!isWorkspaceModalOpen) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWorkspaceModalOpen(false)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [isWorkspaceModalOpen, setWorkspaceModalOpen])

  if (!isWorkspaceModalOpen) return null

  const handleBrowseFolderForNew = async () => {
    if (window.electronAPI?.selectFolder) {
      const folder = await window.electronAPI.selectFolder()
      if (folder && !newWsFolders.includes(folder)) {
        setNewWsFolders((prev) => [...prev, folder])
      }
    }
  }

  const handleAddManualFolderForNew = () => {
    const trimmed = manualFolderInput.trim()
    if (trimmed && !newWsFolders.includes(trimmed)) {
      setNewWsFolders((prev) => [...prev, trimmed])
      setManualFolderInput('')
    }
  }

  const handleCreateWorkspace = async () => {
    const name = newWsName.trim() || `워크스페이스 ${workspaces.length + 1}`
    await createWorkspace(name, newWsFolders)
    setNewWsName('')
    setNewWsFolders([])
    setManualFolderInput('')
  }

  const handleBrowseFolderForExisting = async (wsId: string, existingFolders: string[]) => {
    if (window.electronAPI?.selectFolder) {
      const folder = await window.electronAPI.selectFolder()
      if (folder) {
        await updateWorkspace(wsId, { folders: [...existingFolders, folder] })
      }
    }
  }

  const handleRemoveFolder = async (wsId: string, existingFolders: string[], target: string) => {
    await updateWorkspace(wsId, { folders: existingFolders.filter((f) => f !== target) })
  }

  const handleAddManualFolderToExisting = async (wsId: string, existingFolders: string[]) => {
    const trimmed = addFolderPath.trim()
    if (trimmed) {
      await updateWorkspace(wsId, { folders: [...existingFolders, trimmed] })
    }
    setAddFolderForWsId(null)
    setAddFolderPath('')
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl overflow-hidden flex flex-col max-h-[82vh] text-zinc-100 animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-950/60">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <FolderKanban className="w-5 h-5 text-blue-400" />
            <span>워크스페이스 관리 (다중 폴더 지정 & 파일 색인)</span>
          </div>
          <button
            type="button"
            onClick={() => setWorkspaceModalOpen(false)}
            className="text-zinc-400 hover:text-zinc-200 p-1 rounded-md hover:bg-zinc-800 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Existing Workspaces */}
          <div className="space-y-3">
            <h3 className="font-semibold text-zinc-300 uppercase tracking-wider text-[11px]">
              등록된 워크스페이스 ({workspaces.length})
            </h3>

            {workspaces.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-zinc-800 bg-zinc-950/50 text-center text-zinc-500">
                등록된 워크스페이스가 없습니다. 아래에서 복수의 폴더를 포함한 워크스페이스를 생성하세요.
              </div>
            ) : (
              workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspaceId
                const count = (indexedFiles[ws.id] || []).length

                return (
                  <div
                    key={ws.id}
                    className={`rounded-xl border p-3.5 space-y-2.5 transition ${
                      isActive
                        ? 'border-blue-500/60 bg-blue-950/20'
                        : 'border-zinc-800 bg-zinc-950/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setActiveWorkspace(ws.id)}
                          className={`px-2 py-0.5 rounded text-[11px] font-medium border flex items-center gap-1 transition ${
                            isActive
                              ? 'bg-blue-600 text-white border-blue-500'
                              : 'bg-zinc-900 text-zinc-400 border-zinc-700 hover:text-white'
                          }`}
                        >
                          {isActive && <Check className="w-3 h-3" />}
                          <span>{isActive ? '활성' : '선택'}</span>
                        </button>

                        {editingWsId === ws.id ? (
                          <input
                            type="text"
                            autoFocus
                            value={editWsName}
                            onChange={(e) => setEditWsName(e.target.value)}
                            onKeyDown={async (e) => {
                              if (e.key === 'Enter') {
                                await updateWorkspace(ws.id, { name: editWsName })
                                setEditingWsId(null)
                              }
                              if (e.key === 'Escape') setEditingWsId(null)
                            }}
                            onBlur={async () => {
                              await updateWorkspace(ws.id, { name: editWsName })
                              setEditingWsId(null)
                            }}
                            className="bg-zinc-900 border border-blue-500 rounded px-2 py-0.5 text-xs text-white outline-none"
                          />
                        ) : (
                          <span className="font-semibold text-sm text-zinc-100 truncate">
                            {ws.name}
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setEditingWsId(ws.id)
                            setEditWsName(ws.name)
                          }}
                          title="워크스페이스 이름 변경"
                          className="p-1 text-zinc-500 hover:text-zinc-200 rounded"
                        >
                          <Edit2 className="w-3 h-3" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] font-mono text-zinc-400">
                          색인 {count}개
                          {ws.lastIndexedAt
                            ? ` · ${new Date(ws.lastIndexedAt).toLocaleTimeString()}`
                            : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => reindexWorkspace(ws.id)}
                          disabled={isIndexing}
                          className="flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 transition disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3 h-3 text-blue-400 ${isIndexing ? 'animate-spin' : ''}`}
                          />
                          <span>색인 다시하기</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteWorkspace(ws.id)}
                          title="워크스페이스 삭제"
                          className="p-1.5 rounded text-zinc-500 hover:text-red-400 hover:bg-zinc-800 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Folders List */}
                    <div className="space-y-1 pl-1">
                      {ws.folders.map((folder) => (
                        <div
                          key={folder}
                          className="flex items-center justify-between px-2.5 py-1 rounded bg-zinc-900/70 border border-zinc-800/80 font-mono text-[11px] text-zinc-300"
                        >
                          <span className="truncate">{folder}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveFolder(ws.id, ws.folders, folder)}
                            title="폴더 제외"
                            className="text-zinc-500 hover:text-red-400 p-0.5"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}

                      {addFolderForWsId === ws.id && (
                        <div className="flex gap-1.5 pt-1">
                          <input
                            type="text"
                            autoFocus
                            value={addFolderPath}
                            onChange={(e) => setAddFolderPath(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleAddManualFolderToExisting(ws.id, ws.folders)
                              if (e.key === 'Escape') setAddFolderForWsId(null)
                            }}
                            placeholder="폴더 경로 직접 입력..."
                            className="flex-1 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-xs font-mono text-zinc-100 outline-none focus:border-blue-500"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddManualFolderToExisting(ws.id, ws.folders)}
                            className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded font-medium"
                          >
                            추가
                          </button>
                        </div>
                      )}

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleBrowseFolderForExisting(ws.id, ws.folders)}
                          className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white transition"
                        >
                          <FolderPlus className="w-3.5 h-3.5 text-blue-400" />
                          <span>폴더 찾아보기</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddFolderForWsId(addFolderForWsId === ws.id ? null : ws.id)
                            setAddFolderPath('')
                          }}
                          className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white transition"
                        >
                          <Plus className="w-3 h-3" />
                          <span>경로 직접 입력</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>

          {/* Create New Workspace */}
          <div className="pt-4 border-t border-zinc-800 space-y-3">
            <h3 className="font-semibold text-zinc-300 uppercase tracking-wider text-[11px]">
              새 워크스페이스 만들기
            </h3>
            <div className="space-y-2.5 p-3.5 rounded-xl border border-zinc-800 bg-zinc-950/60">
              <input
                type="text"
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                placeholder="워크스페이스 이름 (예: 2026 여행 & 가족 사진)"
                className="w-full bg-zinc-900 border border-zinc-700 focus:border-blue-500 rounded px-2.5 py-1.5 text-xs text-zinc-100 outline-none"
              />

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={manualFolderInput}
                  onChange={(e) => setManualFolderInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddManualFolderForNew()
                  }}
                  placeholder="포함할 폴더 경로 입력 (복수 추가 가능)"
                  className="flex-1 bg-zinc-900 border border-zinc-700 focus:border-blue-500 rounded px-2.5 py-1 text-xs font-mono text-zinc-100 outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddManualFolderForNew}
                  className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded text-zinc-200"
                >
                  경로 추가
                </button>
                <button
                  type="button"
                  onClick={handleBrowseFolderForNew}
                  className="flex items-center gap-1 px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded text-blue-400"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>폴더 선택</span>
                </button>
              </div>

              {newWsFolders.length > 0 && (
                <div className="space-y-1">
                  {newWsFolders.map((folder) => (
                    <div
                      key={folder}
                      className="flex items-center justify-between px-2 py-1 rounded bg-zinc-900 border border-zinc-800 font-mono text-[11px]"
                    >
                      <span className="truncate">{folder}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setNewWsFolders((prev) => prev.filter((item) => item !== folder))
                        }
                        className="text-zinc-500 hover:text-red-400"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={handleCreateWorkspace}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-medium transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>워크스페이스 생성 & 색인</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex justify-end px-5 py-3 border-t border-zinc-800 bg-zinc-950/40">
          <button
            type="button"
            onClick={() => setWorkspaceModalOpen(false)}
            className="px-4 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  )
}
