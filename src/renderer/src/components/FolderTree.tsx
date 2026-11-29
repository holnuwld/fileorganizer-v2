import React, { useState, useEffect, useMemo } from 'react'
import {
  Folder,
  FolderOpen,
  ChevronRight,
  ChevronDown,
  HardDrive,
  FolderPlus,
  RefreshCw,
  Plus,
  FolderKanban,
  Copy,
  FolderInput,
  X,
  CheckCircle2,
  AlertCircle
} from 'lucide-react'
import { useExplorerStore } from '../store/useExplorerStore'
import { useTagStore, normalizePathKey, computeFolderTagStatusMap } from '../store/useTagStore'
import { useTransferStore } from '../store/useTransferStore'
import { DriveInfo, FileEntry } from '../types'

function formatTransferBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  const k = 1024
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(k)))
  return `${(bytes / Math.pow(k, i)).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`
}

function formatEta(etaSeconds: number | null): string {
  if (etaSeconds === null || etaSeconds <= 0) return '계산 중...'
  if (etaSeconds < 60) return `약 ${etaSeconds}초 남음`
  const mins = Math.floor(etaSeconds / 60)
  const secs = etaSeconds % 60
  return `약 ${mins}분 ${secs}초 남음`
}

interface TreeNode {
  path: string
  name: string
  isDrive?: boolean
  children?: TreeNode[]
  isExpanded?: boolean
  isLoading?: boolean
}

export const FolderTree: React.FC = () => {
  const { tabs, activeTabId, setTabPath, selectedFile, clearActivePreviewIfTrashed } =
    useExplorerStore()
  const {
    workspaces,
    activeWorkspaceId,
    indexedFiles,
    fileTags,
    tempTrash,
    setWorkspaceModalOpen
  } = useTagStore()
  const folderTagStatusMap = useMemo(
    () => computeFolderTagStatusMap(indexedFiles, activeWorkspaceId, fileTags, tempTrash),
    [indexedFiles, activeWorkspaceId, fileTags, tempTrash]
  )
  const renderFolderIconWithBadge = (
    folderPath: string,
    isExpanded: boolean,
    iconClassName: string
  ) => {
    const folderStatus = folderTagStatusMap.get(normalizePathKey(folderPath))
    const badgeState = folderStatus?.state ?? 'none'
    const badgeTitle =
      badgeState === 'complete'
        ? `태그 완료 (${folderStatus!.tagged}/${folderStatus!.total})`
        : badgeState === 'partial'
          ? `일부 태그 (${folderStatus!.tagged}/${folderStatus!.total})`
          : undefined
    return (
      <span className="relative inline-flex shrink-0" title={badgeTitle}>
        {isExpanded ? (
          <FolderOpen className={iconClassName} />
        ) : (
          <Folder className={iconClassName} />
        )}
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
  const { activeTransfer, startTransfer, cancelTransfer, dismissTransfer } = useTransferStore()
  const activeTab = tabs.find((t) => t.id === activeTabId)
  const currentPath = activeTab?.path || 'C:\\'
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || null

  const [drives, setDrives] = useState<TreeNode[]>([])
  const [treeData, setTreeData] = useState<Record<string, TreeNode[]>>({})
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set(['C:\\']))
  const [loadingPaths, setLoadingPaths] = useState<Set<string>>(new Set())
  const [newFolderParent, setNewFolderParent] = useState<string | null>(null)
  const [newFolderName, setNewFolderName] = useState<string>('')
  const [dragOverPath, setDragOverPath] = useState<string | null>(null)

  // Load drives on mount
  const loadDrives = async () => {
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.getDrives) {
        const result = await window.electronAPI.getDrives()
        const driveNodes: TreeNode[] = result.map((d: DriveInfo) => ({
          path: d.path,
          name: d.name || d.path,
          isDrive: true
        }))
        setDrives(driveNodes)
      } else {
        setDrives([
          { path: 'C:\\', name: 'Local Disk (C:)', isDrive: true },
          { path: 'D:\\', name: 'Media Disk (D:)', isDrive: true }
        ])
      }
    } catch (e) {
      console.warn('Failed to load drives:', e)
      setDrives([{ path: 'C:\\', name: 'Local Disk (C:)', isDrive: true }])
    }
  }

  useEffect(() => {
    loadDrives()
  }, [])

  // Load children for a folder
  const loadFolderChildren = async (folderPath: string) => {
    setLoadingPaths((prev) => new Set(prev).add(folderPath))
    try {
      let folders: FileEntry[] = []
      if (typeof window !== 'undefined' && window.electronAPI?.readDirectory) {
        const entries = await window.electronAPI.readDirectory(folderPath)
        folders = entries.filter((e) => e.isDirectory)
      } else {
        // Fallback mock subfolders
        folders = [
          {
            name: 'Photos',
            path: `${folderPath}\\Photos`,
            isDirectory: true,
            size: 0,
            mtime: 0,
            extension: '',
            type: 'folder'
          },
          {
            name: 'Videos',
            path: `${folderPath}\\Videos`,
            isDirectory: true,
            size: 0,
            mtime: 0,
            extension: '',
            type: 'folder'
          },
          {
            name: 'Documents',
            path: `${folderPath}\\Documents`,
            isDirectory: true,
            size: 0,
            mtime: 0,
            extension: '',
            type: 'folder'
          }
        ]
      }

      const childNodes: TreeNode[] = folders.map((f) => ({
        path: f.path,
        name: f.name,
        isDrive: false
      }))

      setTreeData((prev) => ({
        ...prev,
        [folderPath]: childNodes
      }))
    } catch (err) {
      console.error(`Failed to load children for ${folderPath}:`, err)
    } finally {
      setLoadingPaths((prev) => {
        const next = new Set(prev)
        next.delete(folderPath)
        return next
      })
    }
  }

  // Toggle expand
  const toggleExpand = async (path: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    const nextExpanded = new Set(expandedPaths)
    if (nextExpanded.has(path)) {
      nextExpanded.delete(path)
    } else {
      nextExpanded.add(path)
      if (!treeData[path]) {
        await loadFolderChildren(path)
      }
    }
    setExpandedPaths(nextExpanded)
  }

  // Select folder -> navigate in active tab
  const handleSelectFolder = (path: string) => {
    setTabPath(activeTabId, path)
  }

  // Drag start -> can be dropped onto TargetSlots!
  const handleDragStart = (e: React.DragEvent, node: TreeNode) => {
    e.dataTransfer.setData('text/plain', node.path)
    e.dataTransfer.setData('application/json', JSON.stringify({ path: node.path, name: node.name }))
    e.dataTransfer.effectAllowed = 'copyMove'
  }

  // Create folder submit
  const handleCreateFolder = async (parentPath: string) => {
    if (!newFolderName.trim()) {
      setNewFolderParent(null)
      return
    }

    try {
      if (typeof window !== 'undefined' && window.electronAPI?.createFolder) {
        const res = await window.electronAPI.createFolder(parentPath, newFolderName.trim())
        if (res.success) {
          await loadFolderChildren(parentPath)
          setExpandedPaths((prev) => new Set(prev).add(parentPath))
        }
      } else {
        // Mock add
        const newPath = `${parentPath}\\${newFolderName.trim()}`
        setTreeData((prev) => ({
          ...prev,
          [parentPath]: [
            ...(prev[parentPath] || []),
            { path: newPath, name: newFolderName.trim(), isDrive: false }
          ]
        }))
      }
    } catch (err) {
      console.error('Failed to create folder:', err)
    } finally {
      setNewFolderParent(null)
      setNewFolderName('')
    }
  }

  // Drop file(s) onto folder in tree -> Non-blocking background Move!
  const handleDropOnFolder = async (e: React.DragEvent, targetFolderPath: string) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOverPath(null)

    const jsonData = e.dataTransfer.getData('application/json')
    const sourcePaths: string[] = []
    if (jsonData) {
      try {
        const parsed = JSON.parse(jsonData)
        if (Array.isArray(parsed.items)) {
          for (const item of parsed.items) {
            if (item?.path) sourcePaths.push(item.path)
          }
        } else if (parsed.path) {
          sourcePaths.push(parsed.path)
        }
      } catch {
        // Fallback
      }
    }
    if (sourcePaths.length === 0) {
      const plain = e.dataTransfer.getData('text/plain')
      if (plain) sourcePaths.push(plain)
    }

    const filtered = sourcePaths.filter((p) => p && p !== targetFolderPath)
    if (filtered.length > 0) {
      try {
        if (selectedFile) {
          const selKey = normalizePathKey(selectedFile.path)
          const hitsPreview = filtered.some((p) => {
            const k = normalizePathKey(p)
            return selKey === k || selKey.startsWith(`${k}\\`) || selKey.startsWith(`${k}/`)
          })
          if (hitsPreview) {
            clearActivePreviewIfTrashed(new Set([selKey]))
            await new Promise((r) => setTimeout(r, 120))
          }
        }

        const res = await startTransfer({
          action: 'move',
          sourcePaths: filtered,
          targetDir: targetFolderPath,
          resolution: 'rename'
        })
        if (res && res.movedPairs && res.movedPairs.length > 0) {
          await loadFolderChildren(targetFolderPath)
        }
      } catch (err) {
        console.error('Failed to move file to tree folder:', err)
      }
    }
  }

  // Render individual tree item
  const renderItem = (node: TreeNode, depth: number = 0) => {
    const isExpanded = expandedPaths.has(node.path)
    const isLoading = loadingPaths.has(node.path)
    const isSelected = currentPath.toLowerCase() === node.path.toLowerCase()
    const children = treeData[node.path] || []

    return (
      <div key={node.path} className="select-none text-xs">
        <div
          draggable
          onDragStart={(e) => handleDragStart(e, node)}
          onDragOver={(e) => {
            e.preventDefault()
            e.stopPropagation()
            e.dataTransfer.dropEffect = 'copy'
            setDragOverPath(node.path)
          }}
          onDragLeave={() => {
            if (dragOverPath === node.path) {
              setDragOverPath(null)
            }
          }}
          onDrop={(e) => handleDropOnFolder(e, node.path)}
          onClick={() => handleSelectFolder(node.path)}
          style={{ paddingLeft: `${depth * 14 + 6}px` }}
          className={`group flex items-center gap-1.5 py-1 px-1.5 rounded-md cursor-pointer transition ${
            dragOverPath === node.path
              ? 'bg-blue-600/30 border border-blue-400 text-blue-300'
              : isSelected
                ? 'bg-blue-600/20 text-blue-400 font-medium'
                : 'text-zinc-300 hover:bg-zinc-800/60 hover:text-zinc-100'
          }`}
        >
          {/* Chevron */}
          <button
            onClick={(e) => toggleExpand(node.path, e)}
            className="w-4 h-4 flex items-center justify-center text-zinc-500 hover:text-zinc-300 rounded"
          >
            {isLoading ? (
              <RefreshCw className="w-3 h-3 animate-spin text-zinc-400" />
            ) : isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>

          {/* Icon */}
          {node.isDrive ? (
            <HardDrive className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          ) : (
            renderFolderIconWithBadge(
              node.path,
              isExpanded,
              isExpanded ? 'w-3.5 h-3.5 text-blue-400 shrink-0' : 'w-3.5 h-3.5 text-blue-400/80 shrink-0'
            )
          )}

          {/* Label */}
          <span className="truncate flex-1">{node.name}</span>

          {/* Quick Add Subfolder button */}
          <button
            onClick={(e) => {
              e.stopPropagation()
              setNewFolderParent(node.path)
              setNewFolderName('')
              setExpandedPaths((prev) => new Set(prev).add(node.path))
            }}
            title="하위 새 폴더 생성"
            className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-700 transition"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>

        {/* Inline New Folder Input */}
        {newFolderParent === node.path && (
          <div
            style={{ paddingLeft: `${(depth + 1) * 14 + 10}px` }}
            className="py-1 pr-2 flex items-center gap-1.5"
          >
            <FolderPlus className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateFolder(node.path)
                if (e.key === 'Escape') setNewFolderParent(null)
              }}
              onBlur={() => handleCreateFolder(node.path)}
              placeholder="새 폴더 이름"
              className="w-full bg-zinc-950 border border-blue-500 rounded px-1.5 py-0.5 text-xs text-zinc-100 outline-none"
            />
          </div>
        )}

        {/* Child Folders */}
        {isExpanded && children.length > 0 && (
          <div className="border-l border-zinc-800/60 ml-2">
            {children.map((child) => renderItem(child, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full bg-zinc-950 border-r border-zinc-800 text-zinc-200">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800/80 bg-zinc-900/40">
        <span className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">
          폴더 탐색 (Tree)
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => {
              if (currentPath) {
                setNewFolderParent(currentPath)
                setNewFolderName('')
              }
            }}
            title="현재 폴더에 새 폴더 생성"
            className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition"
          >
            <FolderPlus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={loadDrives}
            title="새로고침"
            className="p-1 rounded text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Workspace Folders + Tree list */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {/* Active Workspace Folders */}
        <div className="mb-2 pb-2 border-b border-zinc-800/80 space-y-1">
          <div className="flex items-center justify-between px-1.5 py-0.5">
            <span className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider flex items-center gap-1">
              <FolderKanban className="w-3 h-3 text-blue-400" />
              <span>{activeWorkspace ? activeWorkspace.name : '워크스페이스'}</span>
            </span>
            <button
              type="button"
              onClick={() => setWorkspaceModalOpen(true)}
              className="text-[10px] text-blue-400 hover:text-blue-300 transition"
              title="워크스페이스 폴더 설정"
            >
              설정
            </button>
          </div>

          {activeWorkspace && activeWorkspace.folders.length > 0 ? (
            activeWorkspace.folders.map((folder) => {
              const name = folder.split('\\').pop() || folder.split('/').pop() || folder
              const isSelected = currentPath.toLowerCase() === folder.toLowerCase()
              return (
                <button
                  key={folder}
                  type="button"
                  onClick={() => handleSelectFolder(folder)}
                  title={folder}
                  className={`w-full flex items-center gap-1.5 px-2 py-1 rounded-md text-xs text-left transition ${
                    isSelected
                      ? 'bg-blue-600/20 text-blue-400 font-medium'
                      : 'text-zinc-300 hover:bg-zinc-800/60 hover:text-white'
                  }`}
                >
                  {renderFolderIconWithBadge(folder, false, 'w-3.5 h-3.5 text-blue-400 shrink-0')}
                  <span className="truncate">{name}</span>
                </button>
              )
            })
          ) : (
            <button
              type="button"
              onClick={() => setWorkspaceModalOpen(true)}
              className="w-full px-2 py-1.5 rounded-md border border-dashed border-zinc-800 hover:border-zinc-700 text-[11px] text-zinc-500 hover:text-zinc-300 text-left transition"
            >
              + 워크스페이스 폴더 지정...
            </button>
          )}
        </div>

        {drives.map((drive) => renderItem(drive, 0))}
      </div>

      {/* Bottom Transfer Progress Card (Copy / Cut-Move Progress, ETA & Cancel) */}
      {activeTransfer && (
        <div className="shrink-0 border-t border-zinc-800 bg-zinc-900/90 p-2.5 space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              {activeTransfer.status === 'running' ? (
                activeTransfer.action === 'move' ? (
                  <FolderInput className="w-3.5 h-3.5 text-amber-400 shrink-0 animate-pulse" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-blue-400 shrink-0 animate-pulse" />
                )
              ) : activeTransfer.status === 'completed' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
              )}
              <span className="font-semibold text-zinc-100 truncate">
                {activeTransfer.status === 'running'
                  ? activeTransfer.action === 'move'
                    ? '파일 이동 중'
                    : '파일 복사 중'
                  : activeTransfer.status === 'completed'
                    ? activeTransfer.action === 'move'
                      ? '이동 완료'
                      : '복사 완료'
                    : activeTransfer.status === 'cancelled'
                      ? '전송 취소됨'
                      : '전송 오류'}
              </span>
              <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                ({activeTransfer.completedFiles}/{activeTransfer.totalFiles})
              </span>
            </div>

            {activeTransfer.status === 'running' ? (
              <button
                type="button"
                onClick={() => cancelTransfer()}
                className="px-2 py-0.5 rounded bg-red-950/70 hover:bg-red-900 border border-red-500/50 text-[10px] font-medium text-red-200 transition shrink-0"
              >
                취소
              </button>
            ) : (
              <button
                type="button"
                onClick={() => dismissTransfer()}
                className="p-0.5 rounded text-zinc-400 hover:text-white hover:bg-zinc-800 transition shrink-0"
                title="닫기"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="text-[10px] text-zinc-400 space-y-0.5">
            {activeTransfer.currentFileName && (
              <p className="truncate text-zinc-300" title={activeTransfer.currentFileName}>
                {activeTransfer.currentFileName}
              </p>
            )}
            <p className="truncate text-zinc-500" title={activeTransfer.targetDir}>
              →{' '}
              {activeTransfer.targetDir.split('\\').pop() ||
                activeTransfer.targetDir.split('/').pop() ||
                activeTransfer.targetDir}
            </p>
          </div>

          <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-150 ${
                activeTransfer.status === 'completed'
                  ? 'bg-emerald-500'
                  : activeTransfer.status === 'cancelled' || activeTransfer.status === 'error'
                    ? 'bg-red-500'
                    : activeTransfer.action === 'move'
                      ? 'bg-amber-500'
                      : 'bg-blue-500'
              }`}
              style={{ width: `${Math.max(0, Math.min(100, activeTransfer.percent))}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
            <span>
              {activeTransfer.percent}% · {formatTransferBytes(activeTransfer.copiedBytes)}/
              {formatTransferBytes(activeTransfer.totalBytes)}
            </span>
            {activeTransfer.status === 'running' && (
              <span className="text-zinc-300">
                {activeTransfer.bytesPerSec > 0
                  ? `${formatTransferBytes(activeTransfer.bytesPerSec)}/s · ${formatEta(
                      activeTransfer.etaSeconds
                    )}`
                  : '준비 중...'}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
