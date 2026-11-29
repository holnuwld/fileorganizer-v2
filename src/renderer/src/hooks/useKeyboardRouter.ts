import { useEffect } from 'react'
import { useExplorerStore, getEntrySelectionKey } from '../store/useExplorerStore'
import { useUndoStore } from '../store/useUndoStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { useTagStore, normalizePathKey } from '../store/useTagStore'

/**
 * Normalizes keyboard event to a clean combination string like "Ctrl+Shift+1" or "F2"
 */
export function eventToKeyString(e: KeyboardEvent): string {
  // If only modifier is pressed, don't generate binding yet
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
    return ''
  }

  const parts: string[] = []
  if (e.ctrlKey) parts.push('Ctrl')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  if (e.metaKey) parts.push('Meta')

  let key = e.key
  const shiftDigitMap: Record<string, string> = {
    '!': '1',
    '@': '2',
    '#': '3',
    '$': '4',
    '%': '5',
    '^': '6',
    '&': '7',
    '*': '8',
    '(': '9',
    ')': '0'
  }

  if (key === ' ') {
    key = 'Space'
  } else if (e.code === 'Comma') {
    key = ','
  } else if (e.code === 'Period') {
    key = '.'
  } else if (/^Digit([0-9])$/.test(e.code)) {
    key = e.code.replace('Digit', '')
  } else if (/^Numpad([0-9])$/.test(e.code)) {
    key = e.code.replace('Numpad', '')
  } else if (shiftDigitMap[key]) {
    key = shiftDigitMap[key]
  } else if (key.length === 1) {
    key = key.toUpperCase()
  }

  parts.push(key)
  return parts.join('+')
}

export function matchesBinding(e: KeyboardEvent, binding?: string): boolean {
  if (!binding) return false
  const current = eventToKeyString(e)
  return current.toLowerCase() === binding.trim().toLowerCase()
}

export function useKeyboardRouter() {
  useEffect(() => {
    // Focus guard: ensure clicking controls (sliders, buttons) doesn't trap keyboard navigation
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return

      // If clicked element is inside interactive preview or toolbar, blur after click
      if (
        target.closest('.focus-guard') ||
        target.tagName === 'BUTTON' ||
        (target.tagName === 'INPUT' && target.getAttribute('type') === 'range')
      ) {
        requestAnimationFrame(() => {
          if (document.activeElement && document.activeElement !== document.body) {
            ;(document.activeElement as HTMLElement).blur()
          }
        })
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      // 1. If any text input, textarea, or select is active, do not intercept
      const activeEl = document.activeElement
      if (activeEl) {
        const tagName = activeEl.tagName
        if (tagName === 'INPUT') {
          const inputType = ((activeEl as HTMLInputElement).type || 'text').toLowerCase()
          if (['text', 'search', 'number', 'url', 'password', 'email'].includes(inputType)) {
            return
          }
        } else if (
          tagName === 'TEXTAREA' ||
          tagName === 'SELECT' ||
          activeEl.getAttribute('contenteditable') === 'true'
        ) {
          return
        }
      }

      const explorer = useExplorerStore.getState()
      const settingsStore = useSettingsStore.getState()
      const tagStore = useTagStore.getState()
      const undoStore = useUndoStore.getState()

      // 2. If any modal is open, let modals handle their keys or Escape
      if (
        settingsStore.isSettingsOpen ||
        explorer.pendingConflict ||
        tagStore.isWorkspaceModalOpen ||
        tagStore.isEmptyTrashModalOpen ||
        explorer.renamingFile
      ) {
        return
      }

      const settings = settingsStore.settings
      const hotkeys = settings.hotkeys

      // 2-1. Mode Toggle (Default: Ctrl+M)
      if (matchesBinding(e, hotkeys.toggleMode || 'Ctrl+M')) {
        e.preventDefault()
        if (!e.repeat) settingsStore.toggleAppMode()
        return
      }

      // 2-2. Reindex Active Workspace (Default: Ctrl+Shift+R)
      if (matchesBinding(e, hotkeys.reindex || 'Ctrl+Shift+R')) {
        e.preventDefault()
        if (!e.repeat) tagStore.reindexActiveWorkspace()
        return
      }

      // 2-3. Delete to Temporary Trash (Default: Delete)
      if (matchesBinding(e, hotkeys.deleteToTrash || 'Delete')) {
        if (!e.repeat && explorer.viewSource !== 'trash') {
          const rawSelected = explorer.files.filter((f) =>
            explorer.selectedFilePaths.has(getEntrySelectionKey(f))
          )
          const seen = new Set<string>()
          let targetFiles = rawSelected.filter((f) => {
            const k = normalizePathKey(f.path)
            if (seen.has(k)) return false
            seen.add(k)
            return true
          })
          if (targetFiles.length === 0 && explorer.selectedFile) {
            targetFiles = [explorer.selectedFile]
          }
          if (targetFiles.length > 0) {
            e.preventDefault()
            tagStore.moveFilesToTempTrash(targetFiles)
          }
        }
        return
      }

      // 2-4. Video Bookmark New / Start / End (Default: V / B / N)
      if (matchesBinding(e, hotkeys.bookmarkNew || 'V')) {
        e.preventDefault()
        if (!e.repeat) {
          window.dispatchEvent(
            new CustomEvent('media-command', {
              detail: { action: 'bookmarkNew' }
            })
          )
        }
        return
      }

      if (matchesBinding(e, hotkeys.bookmark || 'B')) {
        e.preventDefault()
        if (!e.repeat) {
          window.dispatchEvent(
            new CustomEvent('media-command', {
              detail: { action: 'bookmarkStart' }
            })
          )
        }
        return
      }

      if (matchesBinding(e, hotkeys.bookmarkEnd || 'N')) {
        e.preventDefault()
        if (!e.repeat) {
          window.dispatchEvent(
            new CustomEvent('media-command', {
              detail: { action: 'bookmarkEnd' }
            })
          )
        }
        return
      }

      // 2-5. Set Current Video Frame as Custom Thumbnail (Default: T)
      if (matchesBinding(e, hotkeys.setThumbnail || 'T')) {
        e.preventDefault()
        if (!e.repeat) {
          window.dispatchEvent(
            new CustomEvent('media-command', {
              detail: { action: 'setThumbnail' }
            })
          )
        }
        return
      }

      // 2-6. Enter -> open selected folder; Backspace -> back / up; Alt+ArrowUp -> up
      if (!e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        if (e.key === 'Enter' && explorer.selectedFile?.isDirectory) {
          e.preventDefault()
          explorer.openSelectedFolder()
          return
        }
        if (e.key === 'Backspace') {
          e.preventDefault()
          if (explorer.viewSource !== 'folder') {
            explorer.exitVirtualViewAndReloadFolder()
          } else {
            const activeTab = explorer.tabs.find((t) => t.id === explorer.activeTabId)
            if (activeTab && activeTab.historyIndex > 0) {
              explorer.navigateBack()
            } else {
              explorer.navigateUp()
            }
          }
          return
        }
      }

      if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && e.key === 'ArrowUp') {
        e.preventDefault()
        explorer.navigateUp()
        return
      }

      // 3. F2 / Rename Hotkey
      if (matchesBinding(e, hotkeys.rename || 'F2')) {
        e.preventDefault()
        explorer.startRename()
        return
      }

      // 3-1. Ctrl+N: Create New Folder in Current Tab
      if ((e.ctrlKey || e.metaKey) && (e.key === 'n' || e.key === 'N') && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        explorer.createNewFolderInCurrentTab()
        return
      }

      // 3-2. Tab Navigation Hotkeys:
      // Ctrl+Shift+T: Reopen last closed tab
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault()
        explorer.reopenLastClosedTab()
        return
      }

      // Ctrl+T: Open new tab
      if ((e.ctrlKey || e.metaKey) && (e.key === 't' || e.key === 'T') && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        explorer.addTab()
        return
      }

      // Ctrl+W: Close current tab
      if ((e.ctrlKey || e.metaKey) && (e.key === 'w' || e.key === 'W') && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        explorer.closeCurrentTab()
        return
      }

      // Ctrl+Shift+Tab: Previous tab (left)
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'Tab') {
        e.preventDefault()
        explorer.prevTab()
        return
      }

      // Shift+Tab: Next tab (right)
      if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab') {
        e.preventDefault()
        explorer.nextTab()
        return
      }

      // 4. F5 / Refresh Hotkey
      if (matchesBinding(e, hotkeys.refresh || 'F5')) {
        e.preventDefault()
        explorer.refreshCurrentTab()
        return
      }

      // 4-1. Assign Folder to Next Empty Slot (Default: Ctrl+Shift+ArrowUp)
      if (matchesBinding(e, hotkeys.assignNextSlot || 'Ctrl+Shift+ArrowUp')) {
        e.preventDefault()
        explorer.assignSelectedFolderToNextEmptySlot()
        return
      }

      // 5. Undo Hotkey (Default: Ctrl+Z)
      if (matchesBinding(e, hotkeys.undo || 'Ctrl+Z')) {
        e.preventDefault()
        undoStore.triggerUndo()
        return
      }

      // 5-1. Redo Hotkey (Default: Ctrl+Y or Ctrl+Shift+Z)
      if (
        matchesBinding(e, hotkeys.redo || 'Ctrl+Y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'z' || e.key === 'Z'))
      ) {
        e.preventDefault()
        undoStore.triggerRedo()
        return
      }

      // 5-2. Ctrl+A: Select All Files in Folder
      if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A') && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        explorer.selectAll()
        return
      }

      // 5-3. Ctrl+C: Copy Selected Files to Clipboard
      if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C') && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        explorer.copyToClipboard(false)
        return
      }

      // 5-4. Ctrl+X: Cut Selected Files to Clipboard
      if ((e.ctrlKey || e.metaKey) && (e.key === 'x' || e.key === 'X') && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        explorer.copyToClipboard(true)
        return
      }

      // 5-5. Ctrl+V: Paste Files from Clipboard
      if ((e.ctrlKey || e.metaKey) && (e.key === 'v' || e.key === 'V') && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        explorer.pasteFromClipboard()
        return
      }

      // 6. Video Play/Pause (Default: Space)
      if (matchesBinding(e, hotkeys.playPause || 'Space')) {
        e.preventDefault()
        window.dispatchEvent(
          new CustomEvent('media-command', {
            detail: { action: 'playPause' }
          })
        )
        return
      }

      // 7. Video Mute Toggle (Default: M)
      if (matchesBinding(e, hotkeys.muteToggle || 'M')) {
        e.preventDefault()
        settingsStore.toggleMute()
        return
      }

      // 8. Target Folders / Tag Slots Custom Hotkeys (1~18 slots)
      // Row 1: Slots 1~9 (1~9, Ctrl+1~9)
      // Row 2: Slots 10~18 (Shift+1~9, Ctrl+Shift+1~9)
      for (let slotId = 1; slotId <= 18; slotId++) {
        const defaultMove = slotId <= 9 ? String(slotId) : `Shift+${slotId - 9}`
        const defaultCopy = slotId <= 9 ? `Ctrl+${slotId}` : `Ctrl+Shift+${slotId - 9}`
        const moveBinding = hotkeys[`moveSlot${slotId}` as keyof typeof hotkeys] || defaultMove
        const copyBinding = hotkeys[`copySlot${slotId}` as keyof typeof hotkeys] || defaultCopy

        // Check Copy first (Ctrl+...)
        if (matchesBinding(e, copyBinding)) {
          e.preventDefault()
          if (!e.repeat) {
            if (settings.appMode === 'tag') {
              tagStore.applyTagSlotToSelectedFiles(slotId, true)
            } else {
              explorer.copySelectedFileToSlot(slotId)
            }
          }
          return
        }

        // Check Move / Toggle Tag
        if (matchesBinding(e, moveBinding)) {
          e.preventDefault()
          if (!e.repeat) {
            if (settings.appMode === 'tag') {
              tagStore.applyTagSlotToSelectedFiles(slotId, false)
            } else {
              explorer.moveSelectedFileToSlot(slotId)
            }
          }
          return
        }
      }

      // 9. Customizable 5-Tier Video Seek hotkeys (Frame + 4 Time Tiers)
      const frameStep = Math.max(1, settings.seekFrames || 1)
      if (matchesBinding(e, hotkeys.seekBackFrame || ',')) {
        e.preventDefault()
        window.dispatchEvent(
          new CustomEvent('media-command', {
            detail: { action: 'seekFrame', frames: -frameStep }
          })
        )
        return
      }
      if (matchesBinding(e, hotkeys.seekForwardFrame || '.')) {
        e.preventDefault()
        window.dispatchEvent(
          new CustomEvent('media-command', {
            detail: { action: 'seekFrame', frames: frameStep }
          })
        )
        return
      }

      const seekEntries: Array<{ binding: string; seconds: number }> = [
        { binding: hotkeys.seekBackW || 'Ctrl+Alt+ArrowLeft', seconds: -(settings.seekSecExtra || 180) },
        { binding: hotkeys.seekForwardW || 'Ctrl+Alt+ArrowRight', seconds: settings.seekSecExtra || 180 },
        { binding: hotkeys.seekBackZ || 'Alt+ArrowLeft', seconds: -(settings.seekSecCtrlAlt || 60) },
        { binding: hotkeys.seekForwardZ || 'Alt+ArrowRight', seconds: settings.seekSecCtrlAlt || 60 },
        { binding: hotkeys.seekBackY || 'Shift+ArrowLeft', seconds: -(settings.seekSecShift || 15) },
        { binding: hotkeys.seekForwardY || 'Shift+ArrowRight', seconds: settings.seekSecShift || 15 },
        { binding: hotkeys.seekBackX || 'ArrowLeft', seconds: -(settings.seekSecCtrl || 5) },
        { binding: hotkeys.seekForwardX || 'ArrowRight', seconds: settings.seekSecCtrl || 5 }
      ]
      for (const entry of seekEntries) {
        if (matchesBinding(e, entry.binding)) {
          e.preventDefault()
          window.dispatchEvent(
            new CustomEvent('media-command', {
              detail: { action: 'seek', seconds: entry.seconds }
            })
          )
          return
        }
      }

      // 9-B. Plain ArrowUp / ArrowDown adjusts video preview volume (±5%)
      if (!e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          const currentVol = settings.videoMuted ? 0 : settings.videoVolume
          const delta = e.key === 'ArrowUp' ? 0.05 : -0.05
          const nextVol = Math.max(0, Math.min(1, Math.round((currentVol + delta) * 100) / 100))
          void settingsStore.setVideoVolume(nextVol)
          window.dispatchEvent(
            new CustomEvent('media-command', {
              detail: { action: 'volumeFeedback', volume: nextVol }
            })
          )
          return
        }
      }

      // 10. Ctrl + Arrow Keys for Folder Contents Navigation (2D Grid & Details)
      if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          explorer.navigateGrid('down')
          return
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault()
          explorer.navigateGrid('up')
          return
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault()
          explorer.navigateGrid('right')
          return
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          explorer.navigateGrid('left')
          return
        }
      }
    }

    window.addEventListener('pointerdown', handlePointerDown, true)
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [])
}
