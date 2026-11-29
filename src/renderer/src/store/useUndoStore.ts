import { create } from 'zustand'
import { FileEntry, UndoAction } from '../types'
import { useExplorerStore } from './useExplorerStore'

export type ExplorerUndoItem =
  | {
      id: string
      kind: 'fs-move-copy'
      label: string
      action: UndoAction
    }
  | {
      id: string
      kind: 'fs-rename'
      label: string
      oldPath: string
      newPath: string
      oldName: string
      newName: string
    }
  | {
      id: string
      kind: 'file-tags'
      label: string
      before: { file: FileEntry; tagIds: string[] }[]
      after: { file: FileEntry; tagIds: string[] }[]
    }
  | {
      id: string
      kind: 'bookmark-tags'
      label: string
      filePath: string
      bookmarkId: string
      before: string[]
      after: string[]
    }
  | {
      id: string
      kind: 'temp-trash'
      label: string
      items: FileEntry[]
      direction: 'to-trash' | 'restore'
    }

let refreshTagDbHook: () => Promise<void> = async () => {}
let showToastHook: (msg: string) => void = () => {}

export function registerUndoTagHooks(hooks: {
  refreshTagDb: () => Promise<void>
  showToast: (msg: string) => void
}): void {
  refreshTagDbHook = hooks.refreshTagDb
  showToastHook = hooks.showToast
}

interface UndoState {
  undoStack: UndoAction[]
  redoStack: UndoAction[]
  actionUndoStack: ExplorerUndoItem[]
  actionRedoStack: ExplorerUndoItem[]
  isUndoing: boolean
  isRedoing: boolean
  lastUndoneAction: UndoAction | null
  lastRedoneAction: UndoAction | null
  pushUndoAction: (action: UndoAction) => void
  pushExplorerUndo: (item: ExplorerUndoItem) => void
  popUndoAction: () => UndoAction | undefined
  triggerUndo: () => Promise<boolean>
  triggerRedo: () => Promise<boolean>
  loadHistory: () => Promise<void>
}

export const useUndoStore = create<UndoState>((set, get) => ({
  undoStack: [],
  redoStack: [],
  actionUndoStack: [],
  actionRedoStack: [],
  isUndoing: false,
  isRedoing: false,
  lastUndoneAction: null,
  lastRedoneAction: null,

  pushUndoAction: (action: UndoAction) => {
    const fileName = action.sourcePath.split(/[\\/]/).pop() || action.sourcePath
    const wrapped: ExplorerUndoItem = {
      id: action.id,
      kind: 'fs-move-copy',
      label: `${action.type === 'move' ? '이동' : '복사'}: ${fileName}`,
      action
    }
    set((state) => ({
      undoStack: [action, ...state.undoStack].slice(0, 50),
      redoStack: [],
      actionUndoStack: [wrapped, ...state.actionUndoStack].slice(0, 50),
      actionRedoStack: []
    }))
  },

  pushExplorerUndo: (item: ExplorerUndoItem) => {
    set((state) => ({
      actionUndoStack: [item, ...state.actionUndoStack].slice(0, 50),
      actionRedoStack: []
    }))
  },

  popUndoAction: () => {
    const stack = get().undoStack
    if (stack.length === 0) return undefined
    const [first, ...rest] = stack
    set({ undoStack: rest, lastUndoneAction: first })
    return first
  },

  loadHistory: async () => {
    try {
      let history: UndoAction[] = []
      let redoHistory: UndoAction[] = []
      if (typeof window !== 'undefined' && window.electronAPI?.getUndoHistory) {
        history = (await window.electronAPI.getUndoHistory()) || []
      }
      if (typeof window !== 'undefined' && window.electronAPI?.getRedoHistory) {
        redoHistory = (await window.electronAPI.getRedoHistory()) || []
      }
      const wrapFs = (a: UndoAction): ExplorerUndoItem => {
        const fileName = a.sourcePath.split(/[\\/]/).pop() || a.sourcePath
        return {
          id: a.id,
          kind: 'fs-move-copy',
          label: `${a.type === 'move' ? '이동' : '복사'}: ${fileName}`,
          action: a
        }
      }
      set({
        undoStack: history,
        redoStack: redoHistory,
        actionUndoStack: history.map(wrapFs),
        actionRedoStack: redoHistory.map(wrapFs)
      })
    } catch (e) {
      console.warn('Failed to load undo/redo history:', e)
    }
  },

  triggerUndo: async () => {
    if (get().isUndoing) return false
    const stack = get().actionUndoStack
    if (stack.length === 0) {
      showToastHook('실행 취소할 작업이 없습니다.')
      return false
    }

    const [top, ...rest] = stack
    set({ isUndoing: true })
    try {
      if (top.kind === 'fs-move-copy') {
        if (typeof window !== 'undefined' && window.electronAPI?.undoAction) {
          const res = await window.electronAPI.undoAction()
          if (res.success && res.undoneAction) {
            set((state) => ({
              undoStack: state.undoStack.filter((a) => a.id !== res.undoneAction?.id),
              redoStack: [res.undoneAction!, ...state.redoStack].slice(0, 50),
              actionUndoStack: rest,
              actionRedoStack: [top, ...state.actionRedoStack].slice(0, 50),
              lastUndoneAction: res.undoneAction
            }))
            await refreshTagDbHook()
            await useExplorerStore.getState().refreshCurrentTab()
            showToastHook(`실행 취소: ${top.label}`)
            return true
          }
          return false
        }
      } else if (top.kind === 'fs-rename') {
        if (typeof window !== 'undefined' && window.electronAPI?.renameFile) {
          const res = await window.electronAPI.renameFile(top.newPath, top.oldName)
          if (res.success) {
            set((state) => ({
              actionUndoStack: rest,
              actionRedoStack: [top, ...state.actionRedoStack].slice(0, 50)
            }))
            await refreshTagDbHook()
            await useExplorerStore.getState().refreshCurrentTab()
            showToastHook(`실행 취소: 이름 변경 (${top.oldName})`)
            return true
          }
          return false
        }
      } else if (top.kind === 'file-tags') {
        if (typeof window !== 'undefined' && window.electronAPI?.restoreFileTagsSnapshot) {
          const ok = await window.electronAPI.restoreFileTagsSnapshot(top.before)
          if (ok) {
            set((state) => ({
              actionUndoStack: rest,
              actionRedoStack: [top, ...state.actionRedoStack].slice(0, 50)
            }))
            await refreshTagDbHook()
            showToastHook(`실행 취소: ${top.label}`)
            return true
          }
          return false
        }
      } else if (top.kind === 'bookmark-tags') {
        if (typeof window !== 'undefined' && window.electronAPI?.setBookmarkTags) {
          await window.electronAPI.setBookmarkTags(top.filePath, top.bookmarkId, top.before)
          set((state) => ({
            actionUndoStack: rest,
            actionRedoStack: [top, ...state.actionRedoStack].slice(0, 50)
          }))
          await refreshTagDbHook()
          showToastHook(`실행 취소: ${top.label}`)
          return true
        }
      } else if (top.kind === 'temp-trash') {
        if (top.direction === 'to-trash' && window.electronAPI?.restoreFromTempTrash) {
          await window.electronAPI.restoreFromTempTrash(top.items.map((i) => i.path))
        } else if (top.direction === 'restore' && window.electronAPI?.moveToTempTrash) {
          await window.electronAPI.moveToTempTrash(top.items)
        }
        set((state) => ({
          actionUndoStack: rest,
          actionRedoStack: [top, ...state.actionRedoStack].slice(0, 50)
        }))
        await refreshTagDbHook()
        await useExplorerStore.getState().refreshCurrentTab()
        showToastHook(`실행 취소: ${top.label}`)
        return true
      }

      // Non-electron fallback
      set((state) => ({
        actionUndoStack: rest,
        actionRedoStack: [top, ...state.actionRedoStack].slice(0, 50)
      }))
      await useExplorerStore.getState().refreshCurrentTab()
      return true
    } catch (e) {
      console.error('Error triggering undo:', e)
      return false
    } finally {
      set({ isUndoing: false })
    }
  },

  triggerRedo: async () => {
    if (get().isRedoing) return false
    const stack = get().actionRedoStack
    if (stack.length === 0) {
      showToastHook('다시 실행할 작업이 없습니다.')
      return false
    }

    const [top, ...rest] = stack
    set({ isRedoing: true })
    try {
      if (top.kind === 'fs-move-copy') {
        if (typeof window !== 'undefined' && window.electronAPI?.redoAction) {
          const res = await window.electronAPI.redoAction()
          if (res.success && res.redoneAction) {
            set((state) => ({
              redoStack: state.redoStack.filter((a) => a.id !== res.redoneAction?.id),
              undoStack: [res.redoneAction!, ...state.undoStack].slice(0, 50),
              actionRedoStack: rest,
              actionUndoStack: [top, ...state.actionUndoStack].slice(0, 50),
              lastRedoneAction: res.redoneAction
            }))
            await refreshTagDbHook()
            await useExplorerStore.getState().refreshCurrentTab()
            showToastHook(`다시 실행: ${top.label}`)
            return true
          }
          return false
        }
      } else if (top.kind === 'fs-rename') {
        if (typeof window !== 'undefined' && window.electronAPI?.renameFile) {
          const res = await window.electronAPI.renameFile(top.oldPath, top.newName)
          if (res.success) {
            set((state) => ({
              actionRedoStack: rest,
              actionUndoStack: [top, ...state.actionUndoStack].slice(0, 50)
            }))
            await refreshTagDbHook()
            await useExplorerStore.getState().refreshCurrentTab()
            showToastHook(`다시 실행: 이름 변경 (${top.newName})`)
            return true
          }
          return false
        }
      } else if (top.kind === 'file-tags') {
        if (typeof window !== 'undefined' && window.electronAPI?.restoreFileTagsSnapshot) {
          const ok = await window.electronAPI.restoreFileTagsSnapshot(top.after)
          if (ok) {
            set((state) => ({
              actionRedoStack: rest,
              actionUndoStack: [top, ...state.actionUndoStack].slice(0, 50)
            }))
            await refreshTagDbHook()
            showToastHook(`다시 실행: ${top.label}`)
            return true
          }
          return false
        }
      } else if (top.kind === 'bookmark-tags') {
        if (typeof window !== 'undefined' && window.electronAPI?.setBookmarkTags) {
          await window.electronAPI.setBookmarkTags(top.filePath, top.bookmarkId, top.after)
          set((state) => ({
            actionRedoStack: rest,
            actionUndoStack: [top, ...state.actionUndoStack].slice(0, 50)
          }))
          await refreshTagDbHook()
          showToastHook(`다시 실행: ${top.label}`)
          return true
        }
      } else if (top.kind === 'temp-trash') {
        if (top.direction === 'to-trash' && window.electronAPI?.moveToTempTrash) {
          await window.electronAPI.moveToTempTrash(top.items)
        } else if (top.direction === 'restore' && window.electronAPI?.restoreFromTempTrash) {
          await window.electronAPI.restoreFromTempTrash(top.items.map((i) => i.path))
        }
        set((state) => ({
          actionRedoStack: rest,
          actionUndoStack: [top, ...state.actionUndoStack].slice(0, 50)
        }))
        await refreshTagDbHook()
        await useExplorerStore.getState().refreshCurrentTab()
        showToastHook(`다시 실행: ${top.label}`)
        return true
      }

      set((state) => ({
        actionRedoStack: rest,
        actionUndoStack: [top, ...state.actionUndoStack].slice(0, 50)
      }))
      await useExplorerStore.getState().refreshCurrentTab()
      return true
    } catch (e) {
      console.error('Error triggering redo:', e)
      return false
    } finally {
      set({ isRedoing: false })
    }
  }
}))
