import { app, shell, BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { registerMediaScheme, registerMediaProtocol } from './protocol'
import { registerIpcHandlers } from './ipc-handlers'
import { storeService } from './store'
import { tagDbService } from './tag-db'
import { videoPipelineService } from './video-pipeline'
import { WindowBounds } from '../preload/types'

// Enable hardware acceleration features and keep WebGL/D3D11VA active across GPUs
app.commandLine.appendSwitch('ignore-gpu-blocklist')
app.commandLine.appendSwitch(
  'enable-features',
  'PlatformEncryptedDolbyVision,CanvasOopRasterization'
)

// Register custom protocol schemes with privileges before app is ready
registerMediaScheme()

function isBoundsVisibleOnScreen(bounds: WindowBounds): boolean {
  if (typeof bounds.x !== 'number' || typeof bounds.y !== 'number') return false
  const displays = screen.getAllDisplays()
  const rectRight = bounds.x + bounds.width
  const rectBottom = bounds.y + bounds.height
  return displays.some((display) => {
    const wa = display.workArea
    const overlapX = Math.max(0, Math.min(rectRight, wa.x + wa.width) - Math.max(bounds.x!, wa.x))
    const overlapY = Math.max(
      0,
      Math.min(rectBottom, wa.y + wa.height) - Math.max(bounds.y!, wa.y)
    )
    return overlapX >= 100 && overlapY >= 100
  })
}

function createWindow(): void {
  const savedBounds = storeService.getWindowBounds()
  const width = savedBounds && savedBounds.width >= 1024 ? savedBounds.width : 1440
  const height = savedBounds && savedBounds.height >= 650 ? savedBounds.height : 900
  const useSavedPosition =
    savedBounds &&
    isBoundsVisibleOnScreen({
      width,
      height,
      x: savedBounds.x,
      y: savedBounds.y
    })

  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width,
    height,
    ...(useSavedPosition ? { x: savedBounds!.x, y: savedBounds!.y } : {}),
    minWidth: 1024,
    minHeight: 650,
    show: false,
    autoHideMenuBar: true,
    title: 'Fast Media Organizer v2',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const persistWindowBounds = () => {
    if (mainWindow.isDestroyed()) return
    const normal = mainWindow.getNormalBounds()
    storeService.saveWindowBounds({
      width: normal.width,
      height: normal.height,
      x: normal.x,
      y: normal.y,
      isMaximized: mainWindow.isMaximized()
    })
  }
  const schedulePersistWindowBounds = () => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      persistWindowBounds()
    }, 300)
  }

  mainWindow.on('resize', schedulePersistWindowBounds)
  mainWindow.on('move', schedulePersistWindowBounds)
  mainWindow.on('maximize', persistWindowBounds)
  mainWindow.on('unmaximize', persistWindowBounds)
  mainWindow.on('close', () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    persistWindowBounds()
  })

  mainWindow.on('ready-to-show', () => {
    if (savedBounds?.isMaximized) {
      mainWindow.maximize()
    }
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer based on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished initialization
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.fastmediaorganizer.app')

  // Register media:// streaming protocol
  registerMediaProtocol()

  // Start local FFmpeg fallback/repair stream server
  videoPipelineService.startServer().catch((err) => {
    console.warn('[main] Failed to start video pipeline server:', err)
  })

  // Register all IPC communication handlers
  registerIpcHandlers()

  // Backfill content fingerprints for existing tagged/bookmarked files on startup
  void tagDbService.backfillMissingFingerprints().catch((err) => {
    console.warn('[main] Startup fingerprint backfill failed:', err)
  })

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Stop child FFmpeg processes cleanly before quitting
app.on('before-quit', () => {
  videoPipelineService.stopServer()
})

// Quit when all windows are closed, except on macOS.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
