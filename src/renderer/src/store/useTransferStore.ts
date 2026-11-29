import { create } from 'zustand'
import { ConflictResolution, TransferProgress } from '../types'
import { useExplorerStore } from './useExplorerStore'
import { useTagStore } from './useTagStore'
import { useUndoStore } from './useUndoStore'

interface TransferState {
  activeTransfer: TransferProgress | null
  initListener: () => () => void
  startTransfer: (request: {
    action: 'copy' | 'move'
    sourcePaths: string[]
    targetDir: string
    resolution?: ConflictResolution
  }) => Promise<TransferProgress | null>
  cancelTransfer: () => Promise<boolean>
  dismissTransfer: () => void
}

let dismissTimer: ReturnType<typeof setTimeout> | null = null
let handledTerminalJobId: string | null = null

export const useTransferStore = create<TransferState>((set, get) => ({
  activeTransfer: null,

  initListener: () => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    if (!api?.onTransferProgress) return () => {}

    const handleProgress = (progress: TransferProgress) => {
      if (dismissTimer) {
        clearTimeout(dismissTimer)
        dismissTimer = null
      }
      set({ activeTransfer: progress })

      if (progress.status !== 'running' && handledTerminalJobId !== progress.id) {
        handledTerminalJobId = progress.id
        void useUndoStore.getState().loadHistory()
        void useTagStore.getState().loadTagDb()
        void useExplorerStore.getState().refreshCurrentTabSilent()

        const tagStore = useTagStore.getState()
        const folderName =
          progress.targetDir.split('\\').pop() ||
          progress.targetDir.split('/').pop() ||
          progress.targetDir
        if (progress.status === 'completed') {
          const actionLabel = progress.action === 'move' ? '이동' : '복사'
          tagStore.showToast(
            `${actionLabel} 완료: '${folderName}' (${progress.completedFiles}개)`
          )
        } else if (progress.status === 'cancelled') {
          tagStore.showToast('파일 전송이 취소되었습니다.')
        } else if (progress.status === 'error') {
          tagStore.showToast(`전송 오류: ${progress.error || '알 수 없는 오류'}`)
        }

        if (progress.status === 'completed' || progress.status === 'cancelled') {
          dismissTimer = setTimeout(() => {
            if (get().activeTransfer?.id === progress.id) {
              set({ activeTransfer: null })
            }
          }, 4000)
        }
      }
    }

    const unsub = api.onTransferProgress(handleProgress)
    void api.getActiveTransfer?.().then((cur) => {
      if (cur && cur.status === 'running') {
        set({ activeTransfer: cur })
      }
    })

    return () => {
      unsub()
      if (dismissTimer) {
        clearTimeout(dismissTimer)
        dismissTimer = null
      }
    }
  },

  startTransfer: async (request) => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    if (!api?.startTransfer) return null
    if (get().activeTransfer?.status === 'running') {
      useTagStore.getState().showToast('이미 파일 복사/이동 작업이 진행 중입니다.')
      return null
    }
    try {
      const result = await api.startTransfer(request)
      return result
    } catch (err) {
      useTagStore.getState().showToast(err instanceof Error ? err.message : String(err))
      return null
    }
  },

  cancelTransfer: async () => {
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    const cur = get().activeTransfer
    if (!api?.cancelTransfer || !cur || cur.status !== 'running') return false
    return await api.cancelTransfer(cur.id)
  },

  dismissTransfer: () => {
    if (dismissTimer) {
      clearTimeout(dismissTimer)
      dismissTimer = null
    }
    set({ activeTransfer: null })
  }
}))
