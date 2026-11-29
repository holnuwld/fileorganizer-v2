import React, { useState, useEffect } from 'react'
import { AlertTriangle, Trash2, X } from 'lucide-react'
import { useTagStore } from '../store/useTagStore'

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}

export const EmptyTrashConfirmModal: React.FC = () => {
  const { isEmptyTrashModalOpen, setEmptyTrashModalOpen, tempTrash, emptyTempTrash } =
    useTagStore()
  const [isDeleting, setIsDeleting] = useState(false)

  useEffect(() => {
    if (!isEmptyTrashModalOpen) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) {
        setEmptyTrashModalOpen(false)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [isEmptyTrashModalOpen, isDeleting, setEmptyTrashModalOpen])

  if (!isEmptyTrashModalOpen) return null

  const totalSize = tempTrash.reduce((sum, item) => sum + (item.size || 0), 0)
  const previewItems = tempTrash.slice(0, 5)
  const remainingCount = Math.max(0, tempTrash.length - previewItems.length)

  const handleConfirm = async () => {
    setIsDeleting(true)
    try {
      await emptyTempTrash()
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-xl border border-red-500/40 bg-zinc-900 shadow-2xl overflow-hidden text-zinc-100 animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-red-950/30">
          <div className="flex items-center gap-2 font-semibold text-sm text-red-300">
            <AlertTriangle className="w-5 h-5 text-red-400" />
            <span>임시휴지통 비우기 (영구 삭제 경고)</span>
          </div>
          <button
            type="button"
            disabled={isDeleting}
            onClick={() => setEmptyTrashModalOpen(false)}
            className="text-zinc-400 hover:text-zinc-200 p-1 rounded-md hover:bg-zinc-800 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-3.5 text-xs">
          <p className="text-zinc-200 leading-relaxed">
            임시휴지통에 담긴{' '}
            <span className="font-bold text-red-400">{tempTrash.length}개 항목</span> (
            <span className="font-mono text-zinc-300">{formatBytes(totalSize)}</span>)을{' '}
            <strong className="text-red-300">디스크에서 물리적으로 영구 삭제</strong>합니다.
          </p>
          <p className="text-[11px] text-amber-300/90 bg-amber-950/30 border border-amber-500/30 rounded-lg px-3 py-2">
            이 작업은 되돌릴 수 없으며, Windows 휴지통을 거치지 않고 디스크에서 즉시 삭제됩니다.
          </p>

          {previewItems.length > 0 && (
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-2.5 space-y-1">
              {previewItems.map((item) => (
                <div
                  key={item.path}
                  className="text-[11px] font-mono text-zinc-400 truncate"
                  title={item.path}
                >
                  • {item.name}
                </div>
              ))}
              {remainingCount > 0 && (
                <div className="text-[11px] text-zinc-500 pt-0.5">
                  ... 외 {remainingCount}개 항목
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-zinc-800 bg-zinc-950/40">
          <button
            type="button"
            disabled={isDeleting}
            onClick={() => setEmptyTrashModalOpen(false)}
            className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition"
          >
            취소
          </button>
          <button
            type="button"
            disabled={isDeleting || tempTrash.length === 0}
            onClick={handleConfirm}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{isDeleting ? '삭제 중...' : '영구 삭제'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
