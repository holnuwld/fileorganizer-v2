/**
 * Automated Verification Test Script for Fast Media Organizer
 *
 * Verifies:
 * 1. File system service (moving dummy file, conflict handling: ask/rename/skip/overwrite, undo operations, unicode filenames, folder creation edge cases)
 * 2. Settings & Target Slots persistence (atomic file writes, reload verification, dictionary/array formats, max undo cap)
 * 3. Path resolution & media:// URL conversions (standard, spaces, unicode, special chars, roundtrip, error resilience)
 * 4. IPC handlers contract validation (fs:* channels, store:* channels, dialog:* channels)
 */

const fs = require('fs')
const http = require('http')
const { execFileSync, spawnSync } = require('child_process')
const path = require('path')
const os = require('os')
const assert = require('assert')
const ts = require('typescript')

// Setup TypeScript transpile hook for node execution
require.extensions['.ts'] = function (module, filename) {
  const content = fs.readFileSync(filename, 'utf8')
  const transpiled = ts.transpileModule(content, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true
    }
  })
  module._compile(transpiled.outputText, filename)
}

// Setup isolated temp environment for this test run
const TEST_ROOT = path.join(
  os.tmpdir(),
  `fmo-qa-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
)
const TEST_CONFIG_PATH = path.join(TEST_ROOT, 'config', 'test-config.json')
const TEST_V2_DB_PATH = path.join(TEST_ROOT, 'config', 'test-v2-db.json')
const TEST_SOURCE_DIR = path.join(TEST_ROOT, 'source')
const TEST_TARGET_DIR = path.join(TEST_ROOT, 'targets', 'slot1')

fs.mkdirSync(path.join(TEST_ROOT, 'config'), { recursive: true })
fs.mkdirSync(TEST_SOURCE_DIR, { recursive: true })
fs.mkdirSync(TEST_TARGET_DIR, { recursive: true })

// IPC mock registry
const ipcHandlers = new Map()
const emittedIpcEvents = []
const ipcMainMock = {
  handle: (channel, handler) => {
    ipcHandlers.set(channel, handler)
  }
}
const ipcRendererMock = {
  invoke: async (channel, ...args) => {
    const handler = ipcHandlers.get(channel)
    if (!handler) throw new Error(`No IPC handler registered for '${channel}'`)
    return await handler(
      {
        sender: {
          isDestroyed: () => false,
          send: (ch, payload) => emittedIpcEvents.push({ ch, payload })
        }
      },
      ...args
    )
  }
}

// Mock Electron for plain Node runtime
const registeredSchemes = []
require.cache[require.resolve('electron')] = {
  exports: {
    app: {
      getPath: (name) => path.join(TEST_ROOT, name),
      whenReady: () => Promise.resolve(),
      on: () => {},
      quit: () => {}
    },
    protocol: {
      registerSchemesAsPrivileged: (schemes) => {
        if (Array.isArray(schemes)) registeredSchemes.push(...schemes)
      },
      handle: () => {}
    },
    ipcMain: ipcMainMock,
    ipcRenderer: ipcRendererMock,
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: [TEST_TARGET_DIR] })
    },
    nativeImage: {
      createThumbnailFromPath: async () => ({
        isEmpty: () => false,
        toDataURL: () => 'data:image/jpeg;base64,mockthumb'
      })
    },
    BrowserWindow: class {},
    shell: {
      openExternal: () => {},
      showItemInFolder: () => {},
      openPath: async () => ''
    }
  }
}

// Import services after electron mock is in place
const { storeService, ConfigStore, DEFAULT_SETTINGS } = require('../src/main/store.ts')
const {
  tagDbService,
  TagDbService,
  normalizePathKey,
  TAG_TYPE_SLOT_PREFIX
} = require('../src/main/tag-db.ts')
const { fsService, FsService, generateNonConflictingPath } = require('../src/main/fs-service.ts')
const {
  filePathToMediaUrl,
  mediaUrlToFilePath,
  MEDIA_SCHEME,
  registerMediaScheme
} = require('../src/main/protocol.ts')
const { classifyVideoProbe, videoPipelineService } = require('../src/main/video-pipeline.ts')
const { registerIpcHandlers } = require('../src/main/ipc-handlers.ts')

// Point store service to isolated test configuration
storeService.setConfigPath(TEST_CONFIG_PATH)
tagDbService.setDbPath(TEST_V2_DB_PATH)

// Register IPC handlers into mock ipcMain
registerIpcHandlers()

// Test Runner Infrastructure
let passedTests = 0
let failedTests = 0
const failures = []

async function test(name, fn) {
  try {
    await fn()
    console.log(`  ✓ ${name}`)
    passedTests++
  } catch (err) {
    console.error(`  ✗ ${name}`)
    console.error(`    Error: ${err.message}`)
    failures.push({ name, error: err })
    failedTests++
  }
}

function suite(title) {
  console.log(`\n=== ${title} ===`)
}

// Helper to create test file
function createDummyFile(filePath, content = 'dummy-media-content') {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content, 'utf8')
}

async function runAllTests() {
  console.log(`=======================================================`)
  console.log(`  Fast Media Organizer - Automated Core Flow QA Tests  `)
  console.log(`  Test Working Root: ${TEST_ROOT}`)
  console.log(`=======================================================`)

  // ---------------------------------------------------------
  // SUITE 1: Path Resolution and URL Conversion (media://)
  // ---------------------------------------------------------
  suite('1. Path Resolution and media:// URL Conversion')

  await test('1.1 Standard Windows path roundtrip', () => {
    const original = 'C:\\Media\\Videos\\clip01.mp4'
    const url = filePathToMediaUrl(original)
    assert.strictEqual(url, 'media://local/C:/Media/Videos/clip01.mp4')
    const back = mediaUrlToFilePath(url)
    assert.strictEqual(back, path.normalize(original))
  })

  await test('1.2 Windows path with spaces roundtrip', () => {
    const original = 'C:\\My Projects\\Holiday 2024\\Family Video.mov'
    const url = filePathToMediaUrl(original)
    assert.ok(url.includes('Holiday%202024'))
    assert.ok(url.includes('Family%20Video.mov'))
    const back = mediaUrlToFilePath(url)
    assert.strictEqual(back, path.normalize(original))
  })

  await test('1.3 Special characters (#, ?, [], &) in path roundtrip', () => {
    const original = 'C:\\Photos\\Summer [2024] #1 & Final ?preview.jpg'
    const url = filePathToMediaUrl(original)
    assert.ok(url.includes('%23'), 'Hash symbol should be percent-encoded (%23)')
    assert.ok(url.includes('%3F'), 'Question mark should be percent-encoded (%3F)')
    const back = mediaUrlToFilePath(url)
    assert.strictEqual(back, path.normalize(original))
  })

  await test('1.4 Unicode and non-ASCII characters (Japanese, Emoji, Cyrillic) roundtrip', () => {
    const original = 'C:\\Pictures\\東京2026\\富士山_🗻_фото.png'
    const url = filePathToMediaUrl(original)
    assert.ok(url.startsWith('media://local/'))
    const back = mediaUrlToFilePath(url)
    assert.strictEqual(back, path.normalize(original))
  })

  await test('1.5 Alternate URL format with extra slashes normalization', () => {
    const urlAlt = 'media:///C:/test/file.mp4'
    const back = mediaUrlToFilePath(urlAlt)
    assert.strictEqual(back, path.normalize('C:/test/file.mp4'))
  })

  await test('1.6 Fallback for malformed URLs without throwing exceptions', () => {
    const malformed = 'media://local/invalid%ZZpath'
    const back = mediaUrlToFilePath(malformed)
    assert.ok(typeof back === 'string')
  })

  // ---------------------------------------------------------
  // SUITE 2: Settings & Target Slots Storage Persistence
  // ---------------------------------------------------------
  suite('2. Settings & Target Slots Storage Persistence')

  await test('2.1 Default settings initialization', () => {
    const settings = storeService.getSettings()
    assert.strictEqual(settings.autoPlayVideo, true)
    assert.strictEqual(settings.videoMuted, false)
    assert.strictEqual(settings.conflictPolicy, 'ask')
    assert.strictEqual(settings.hotkeys.playPause, 'Space')
    assert.strictEqual(settings.hotkeys.undo, 'Ctrl+Z')
  })

  await test('2.2 Update settings and verify memory cache', () => {
    const updated = storeService.saveSettings({
      autoPlayVideo: false,
      videoVolume: 0.65,
      conflictPolicy: 'rename',
      hotkeys: {
        ...DEFAULT_SETTINGS.hotkeys,
        playPause: 'KeyK'
      }
    })
    assert.strictEqual(updated.autoPlayVideo, false)
    assert.strictEqual(updated.videoVolume, 0.65)
    assert.strictEqual(updated.conflictPolicy, 'rename')
    assert.strictEqual(updated.hotkeys.playPause, 'KeyK')
  })

  await test('2.3 Verify atomic persistence on disk (JSON file verification)', () => {
    assert.ok(fs.existsSync(TEST_CONFIG_PATH), 'Config file must exist on disk')
    const raw = fs.readFileSync(TEST_CONFIG_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    assert.strictEqual(parsed.settings.autoPlayVideo, false)
    assert.strictEqual(parsed.settings.videoVolume, 0.65)
    assert.strictEqual(parsed.settings.conflictPolicy, 'rename')
    assert.strictEqual(parsed.settings.hotkeys.playPause, 'KeyK')
  })

  await test('2.4 Save target slots as array and verify persistence', () => {
    const slots = [
      { id: 1, path: 'C:\\Organized\\Favorites', name: 'Favs' },
      { id: 2, path: 'C:\\Organized\\Work', name: 'Work' }
    ]
    const saved = storeService.saveTargetSlots(slots)
    assert.strictEqual(saved.length, 2)
    assert.strictEqual(saved[0].name, 'Favs')
    assert.strictEqual(saved[1].path, 'C:\\Organized\\Work')

    const raw = JSON.parse(fs.readFileSync(TEST_CONFIG_PATH, 'utf8'))
    assert.strictEqual(raw.targetSlots.length, 2)
    assert.strictEqual(raw.targetSlots[0].name, 'Favs')
  })

  await test('2.5 Save target slots using dictionary/record format (keys 1-18)', () => {
    const dictSlots = {
      1: { id: 1, path: 'D:\\Folder1', name: 'Folder 1' },
      3: { id: 3, path: 'D:\\Folder3', name: 'Folder 3' },
      12: { id: 12, path: 'D:\\Folder12', name: 'Folder 12' },
      18: { id: 18, path: 'D:\\Folder18', name: 'Folder 18' },
      5: null
    }
    const saved = storeService.saveTargetSlots(dictSlots)
    assert.strictEqual(saved.length, 4)
    const slot1 = saved.find((s) => s.id === 1)
    const slot3 = saved.find((s) => s.id === 3)
    const slot12 = saved.find((s) => s.id === 12)
    const slot18 = saved.find((s) => s.id === 18)
    assert.ok(slot1 && slot1.path === 'D:\\Folder1')
    assert.ok(slot3 && slot3.path === 'D:\\Folder3')
    assert.ok(slot12 && slot12.path === 'D:\\Folder12')
    assert.ok(slot18 && slot18.path === 'D:\\Folder18')
  })

  await test('2.6 Cold start persistence check (new ConfigStore instance from disk)', () => {
    const freshStore = new ConfigStore()
    freshStore.setConfigPath(TEST_CONFIG_PATH)
    const loadedSettings = freshStore.getSettings()
    const loadedSlots = freshStore.getTargetSlots()

    assert.strictEqual(loadedSettings.autoPlayVideo, false)
    assert.strictEqual(loadedSettings.videoVolume, 0.65)
    assert.strictEqual(loadedSettings.hotkeys.playPause, 'KeyK')
    assert.strictEqual(loadedSettings.hotkeys.moveSlot10, 'Shift+1')
    assert.strictEqual(loadedSettings.hotkeys.copySlot18, 'Ctrl+Shift+9')
    assert.strictEqual(loadedSlots.length, 4)
  })

  await test('2.7 Undo history push, pop and max-50 cap enforcement', () => {
    for (let i = 1; i <= 60; i++) {
      storeService.pushUndoAction({
        id: `undo-${i}`,
        type: 'move',
        sourcePath: `C:\\source\\file${i}.jpg`,
        destinationPath: `C:\\dest\\file${i}.jpg`,
        timestamp: Date.now() + i
      })
    }
    const history = storeService.getUndoHistory()
    assert.strictEqual(history.length, 50, 'Undo history must be capped at 50')
    assert.strictEqual(history[0].id, 'undo-60', 'Latest pushed item must be at index 0')

    const popped = storeService.popUndoAction()
    assert.strictEqual(popped.id, 'undo-60')
    assert.strictEqual(storeService.getUndoHistory().length, 49)
  })

  // ---------------------------------------------------------
  // SUITE 3: File System Service Core Flows
  // ---------------------------------------------------------
  suite('3. File System Service Operations & Undo')

  await test('3.1 Generate non-conflicting path incrementation', async () => {
    const testFile = path.join(TEST_TARGET_DIR, 'sample.txt')
    createDummyFile(testFile, 'initial')

    const candidate1 = await generateNonConflictingPath(testFile)
    assert.strictEqual(candidate1, path.join(TEST_TARGET_DIR, 'sample (1).txt'))

    createDummyFile(candidate1, 'second')
    const candidate2 = await generateNonConflictingPath(testFile)
    assert.strictEqual(candidate2, path.join(TEST_TARGET_DIR, 'sample (2).txt'))
  })

  await test('3.2 Move dummy file successfully without conflict', async () => {
    const sourceFile = path.join(TEST_SOURCE_DIR, 'item-to-move.jpg')
    createDummyFile(sourceFile, 'test-image-binary-data')

    const result = await fsService.moveFile(sourceFile, TEST_TARGET_DIR, 'ask', 1)
    assert.strictEqual(result.success, true)
    assert.strictEqual(result.action, 'move')
    assert.strictEqual(fs.existsSync(sourceFile), false, 'Source file must be moved')
    assert.strictEqual(fs.existsSync(result.destinationPath), true, 'Destination file must exist')
    assert.strictEqual(fs.readFileSync(result.destinationPath, 'utf8'), 'test-image-binary-data')
  })

  await test('3.3 Conflict Handling - Policy "ask": detects conflict and aborts safely', async () => {
    const conflictFileName = 'conflict-test.mp4'
    const sourceFile = path.join(TEST_SOURCE_DIR, conflictFileName)
    const destFile = path.join(TEST_TARGET_DIR, conflictFileName)

    createDummyFile(sourceFile, 'new-source-content')
    createDummyFile(destFile, 'existing-target-content')

    const result = await fsService.moveFile(sourceFile, TEST_TARGET_DIR, 'ask')
    assert.strictEqual(result.success, false)
    assert.strictEqual(result.conflict, true)
    assert.strictEqual(fs.existsSync(sourceFile), true, 'Source must remain untouched on conflict')
    assert.strictEqual(
      fs.readFileSync(destFile, 'utf8'),
      'existing-target-content',
      'Target must not be altered'
    )
  })

  await test('3.4 Conflict Handling - Policy "rename": creates non-conflicting (1) file', async () => {
    const conflictFileName = 'conflict-rename.mp4'
    const sourceFile = path.join(TEST_SOURCE_DIR, conflictFileName)
    const destFile = path.join(TEST_TARGET_DIR, conflictFileName)

    createDummyFile(sourceFile, 'source-to-rename')
    createDummyFile(destFile, 'existing-dest-content')

    const result = await fsService.moveFile(sourceFile, TEST_TARGET_DIR, 'rename', 2)
    assert.strictEqual(result.success, true)
    assert.ok(result.destinationPath.includes('(1)'), 'Destination must have (1) suffix')
    assert.strictEqual(fs.existsSync(sourceFile), false, 'Source must be moved')
    assert.strictEqual(fs.existsSync(destFile), true, 'Existing file must still be present')
    assert.strictEqual(fs.readFileSync(destFile, 'utf8'), 'existing-dest-content')
    assert.strictEqual(fs.readFileSync(result.destinationPath, 'utf8'), 'source-to-rename')
  })

  await test('3.5 Conflict Handling - Policy "skip": retains source and destination intact', async () => {
    const conflictFileName = 'conflict-skip.mp4'
    const sourceFile = path.join(TEST_SOURCE_DIR, conflictFileName)
    const destFile = path.join(TEST_TARGET_DIR, conflictFileName)

    createDummyFile(sourceFile, 'source-skip-content')
    createDummyFile(destFile, 'dest-skip-content')

    const result = await fsService.moveFile(sourceFile, TEST_TARGET_DIR, 'skip')
    assert.strictEqual(result.success, true)
    assert.strictEqual(result.skipped, true)
    assert.strictEqual(fs.existsSync(sourceFile), true, 'Source must not be removed')
    assert.strictEqual(fs.readFileSync(sourceFile, 'utf8'), 'source-skip-content')
    assert.strictEqual(fs.readFileSync(destFile, 'utf8'), 'dest-skip-content')
  })

  await test('3.6 Conflict Handling - Policy "overwrite": replaces existing destination file', async () => {
    const conflictFileName = 'conflict-overwrite.mp4'
    const sourceFile = path.join(TEST_SOURCE_DIR, conflictFileName)
    const destFile = path.join(TEST_TARGET_DIR, conflictFileName)

    createDummyFile(sourceFile, 'fresh-overwrite-payload')
    createDummyFile(destFile, 'old-payload-to-be-overwritten')

    const result = await fsService.moveFile(sourceFile, TEST_TARGET_DIR, 'overwrite')
    assert.strictEqual(result.success, true)
    assert.strictEqual(fs.existsSync(sourceFile), false, 'Source must be moved')
    assert.strictEqual(fs.existsSync(destFile), true)
    assert.strictEqual(
      fs.readFileSync(destFile, 'utf8'),
      'fresh-overwrite-payload',
      'Dest must contain new payload'
    )
  })

  await test('3.7 Undo latest move action: restores file to original path', async () => {
    const undoFileName = 'file-for-undo.png'
    const sourceFile = path.join(TEST_SOURCE_DIR, undoFileName)
    createDummyFile(sourceFile, 'undo-content-check')

    const moveResult = await fsService.moveFile(sourceFile, TEST_TARGET_DIR, 'ask', 3)
    assert.strictEqual(moveResult.success, true)
    assert.strictEqual(fs.existsSync(sourceFile), false)

    const undoResult = await fsService.undoLatestAction()
    assert.strictEqual(undoResult.success, true)
    assert.strictEqual(fs.existsSync(sourceFile), true, 'File should be restored to original path')
    assert.strictEqual(fs.readFileSync(sourceFile, 'utf8'), 'undo-content-check')
    assert.strictEqual(
      fs.existsSync(moveResult.destinationPath),
      false,
      'File must be removed from target dir'
    )
  })

  await test('3.8 Copy operation and copy undoing', async () => {
    const copyFileName = 'file-for-copy.png'
    const sourceFile = path.join(TEST_SOURCE_DIR, copyFileName)
    createDummyFile(sourceFile, 'copy-content')

    const copyResult = await fsService.copyFile(sourceFile, TEST_TARGET_DIR, 'ask', 4)
    assert.strictEqual(copyResult.success, true)
    assert.strictEqual(fs.existsSync(sourceFile), true, 'Source must still exist after copy')
    assert.strictEqual(
      fs.existsSync(copyResult.destinationPath),
      true,
      'Copy destination must exist'
    )

    const undoResult = await fsService.undoLatestAction()
    assert.strictEqual(undoResult.success, true)
    assert.strictEqual(
      fs.existsSync(copyResult.destinationPath),
      false,
      'Copied file must be deleted upon undo'
    )
    assert.strictEqual(fs.existsSync(sourceFile), true, 'Original file remains intact')
  })

  await test('3.9 Unicode & Emoji filename support with move and undo', async () => {
    const unicodeName = 'テスト動画_🎥_2026.webm'
    const sourceFile = path.join(TEST_SOURCE_DIR, unicodeName)
    createDummyFile(sourceFile, 'unicode-video-stream')

    const moveResult = await fsService.moveFile(sourceFile, TEST_TARGET_DIR, 'ask')
    assert.strictEqual(moveResult.success, true)
    assert.strictEqual(fs.existsSync(sourceFile), false)
    assert.strictEqual(fs.existsSync(moveResult.destinationPath), true)

    const undoResult = await fsService.undoLatestAction()
    assert.strictEqual(undoResult.success, true)
    assert.strictEqual(fs.existsSync(sourceFile), true)
  })

  await test('3.10 Non-existent source file returns error cleanly', async () => {
    const nonExistent = path.join(TEST_SOURCE_DIR, 'does-not-exist.mp4')
    const result = await fsService.moveFile(nonExistent, TEST_TARGET_DIR, 'ask')
    assert.strictEqual(result.success, false)
    assert.ok(result.error && result.error.includes('does not exist'))
  })

  await test('3.11 Folder creation and character validation edge cases', async () => {
    // Valid folder creation
    const valid = await fsService.createFolder(TEST_TARGET_DIR, 'New Subfolder')
    assert.strictEqual(valid.success, true)
    assert.ok(fs.existsSync(valid.path))

    // Duplicate folder rejection
    const duplicate = await fsService.createFolder(TEST_TARGET_DIR, 'New Subfolder')
    assert.strictEqual(duplicate.success, false)
    assert.strictEqual(duplicate.error, 'Folder already exists')

    // Empty folder name rejection
    const empty = await fsService.createFolder(TEST_TARGET_DIR, '   ')
    assert.strictEqual(empty.success, false)
    assert.strictEqual(empty.error, 'Folder name cannot be empty')

    // Invalid character rejection
    const invalid = await fsService.createFolder(TEST_TARGET_DIR, 'invalid:folder?name')
    assert.strictEqual(invalid.success, false)
    assert.strictEqual(invalid.error, 'Folder name contains invalid characters')
  })

  await test('3.12 Folder contents listing and natural sort order', async () => {
    const contents = await fsService.getFolderContents(TEST_TARGET_DIR, 'name', 'asc')
    assert.ok(Array.isArray(contents))
    assert.ok(contents.length > 0)
    for (const item of contents) {
      assert.ok(item.name)
      assert.ok(item.path)
      assert.ok(typeof item.isDirectory === 'boolean')
      assert.ok(typeof item.type === 'string')
    }
  })

  await test('3.13 Redo operation restores undone move and copy operations', async () => {
    const redoFileName = 'file-for-redo.mp4'
    const sourceFile = path.join(TEST_SOURCE_DIR, redoFileName)
    createDummyFile(sourceFile, 'redo-test-data')

    // 1. Move file
    const moveRes = await fsService.moveFile(sourceFile, TEST_TARGET_DIR, 'ask', 2)
    assert.strictEqual(moveRes.success, true)
    assert.strictEqual(fs.existsSync(sourceFile), false)
    assert.strictEqual(fs.existsSync(moveRes.destinationPath), true)

    // 2. Undo move
    const undoRes = await fsService.undoLatestAction()
    assert.strictEqual(undoRes.success, true)
    assert.strictEqual(fs.existsSync(sourceFile), true)
    assert.strictEqual(fs.existsSync(moveRes.destinationPath), false)

    // 3. Redo move
    const redoRes = await fsService.redoLatestAction()
    assert.strictEqual(redoRes.success, true)
    assert.strictEqual(fs.existsSync(sourceFile), false, 'Source must be moved again on redo')
    assert.strictEqual(fs.existsSync(moveRes.destinationPath), true, 'Dest must exist again on redo')
  })

  // ---------------------------------------------------------
  // SUITE 4: IPC Handler Contracts Integration
  // ---------------------------------------------------------
  suite('4. IPC Handler Contracts Integration')

  await test('4.1 IPC store:getSettings and store:saveSettings roundtrip', async () => {
    const saved = await ipcRendererMock.invoke('store:saveSettings', { videoVolume: 0.92 })
    assert.strictEqual(saved, true)
    const settings = await ipcRendererMock.invoke('store:getSettings')
    assert.strictEqual(settings.videoVolume, 0.92)
  })

  await test('4.2 IPC store:getTargetSlots and store:saveTargetSlots roundtrip', async () => {
    const testSlots = [{ id: 1, path: TEST_TARGET_DIR, name: 'Target Slot 1' }]
    const saved = await ipcRendererMock.invoke('store:saveTargetSlots', testSlots)
    assert.strictEqual(saved, true)
    const slots = await ipcRendererMock.invoke('store:getTargetSlots')
    assert.strictEqual(slots.length, 1)
    assert.strictEqual(slots[0].name, 'Target Slot 1')
  })

  await test('4.3 IPC fs:moveFile and fs:undoAction integration', async () => {
    const file = path.join(TEST_SOURCE_DIR, 'ipc-test.png')
    createDummyFile(file, 'ipc-file-data')

    const moveRes = await ipcRendererMock.invoke('fs:moveFile', file, TEST_TARGET_DIR, 'ask', 1)
    assert.strictEqual(moveRes.success, true)
    assert.strictEqual(fs.existsSync(file), false)

    const undoRes = await ipcRendererMock.invoke('fs:undoAction')
    assert.strictEqual(undoRes.success, true)
    assert.strictEqual(fs.existsSync(file), true)
  })

  await test('4.4 IPC dialog:selectFolder returns configured folder path', async () => {
    const selected = await ipcRendererMock.invoke('dialog:selectFolder')
    assert.strictEqual(selected, TEST_TARGET_DIR)
  })

  await test('4.5 IPC fs:redoAction and fs:getFileThumbnail integration', async () => {
    const redoFile = path.join(TEST_SOURCE_DIR, 'ipc-redo.png')
    createDummyFile(redoFile, 'ipc-redo-content')

    await ipcRendererMock.invoke('fs:moveFile', redoFile, TEST_TARGET_DIR, 'ask', 5)
    await ipcRendererMock.invoke('fs:undoAction')
    assert.strictEqual(fs.existsSync(redoFile), true)

    const redoResult = await ipcRendererMock.invoke('fs:redoAction')
    assert.strictEqual(redoResult.success, true)
    assert.strictEqual(fs.existsSync(redoFile), false)

    const thumb = await ipcRendererMock.invoke('fs:getFileThumbnail', redoFile)
    assert.ok(thumb && thumb.startsWith('data:image/jpeg;base64,'))
  })

  // ---------------------------------------------------------
  // SUITE 5: v2 Workspaces, Indexing, Tagging, Bookmarks, Temp Trash & Window Bounds
  // ---------------------------------------------------------
  suite('5. v2 Workspaces, Indexing, Tagging, Bookmarks, Temp Trash & Window Bounds')

  await test('5.1 Window bounds persistence across cold-start ConfigStore reload', () => {
    storeService.saveWindowBounds({
      width: 1620,
      height: 980,
      x: 120,
      y: 60,
      isMaximized: false
    })
    const fresh = new ConfigStore()
    fresh.setConfigPath(TEST_CONFIG_PATH)
    const loaded = fresh.getWindowBounds()
    assert.ok(loaded)
    assert.strictEqual(loaded.width, 1620)
    assert.strictEqual(loaded.height, 980)
    assert.strictEqual(loaded.x, 120)
    assert.strictEqual(loaded.y, 60)
    assert.strictEqual(loaded.isMaximized, false)
  })

  await test('5.2 Multi-folder workspace CRUD & recursive reindexWorkspace', async () => {
    const wsDirA = path.join(TEST_ROOT, 'ws-a')
    const wsDirB = path.join(TEST_ROOT, 'ws-b')
    const fileA1 = path.join(wsDirA, 'trip1.jpg')
    const fileA2 = path.join(wsDirA, 'sub', 'clip1.mp4')
    const fileB1 = path.join(wsDirB, 'night.mp4')
    createDummyFile(fileA1, 'img-a1')
    createDummyFile(fileA2, 'vid-a2')
    createDummyFile(fileB1, 'vid-b1')

    const ws = tagDbService.createWorkspace('Multi Folder WS', [wsDirA, wsDirB, wsDirA])
    assert.strictEqual(ws.folders.length, 2, 'Duplicate workspace folders must be deduplicated')

    const idxRes1 = await tagDbService.reindexWorkspace(ws.id)
    assert.strictEqual(idxRes1.totalFiles, 3)
    assert.strictEqual(idxRes1.addedCount, 3)
    assert.strictEqual(idxRes1.removedCount, 0)

    // Add a new file and remove one, then reindex
    const fileB2 = path.join(wsDirB, 'extra.png')
    createDummyFile(fileB2, 'img-b2')
    fs.unlinkSync(fileA1)

    const idxRes2 = await tagDbService.reindexWorkspace(ws.id)
    assert.strictEqual(idxRes2.totalFiles, 3)
    assert.strictEqual(idxRes2.addedCount, 1)
    assert.strictEqual(idxRes2.removedCount, 1)
  })

  await test('5.3 Tag Types, Tags, applyTagToFiles & type-separated filtering', () => {
    const db = tagDbService.getState()
    const placeType = db.tagTypes.find((t) => t.name === '장소') || tagDbService.createTagType('장소', '#3b82f6')
    const timeType = db.tagTypes.find((t) => t.name === '시간') || tagDbService.createTagType('시간', '#10b981')

    const seoul = tagDbService.createTag('서울', placeType.id)
    const busan = tagDbService.createTag('부산', placeType.id)
    const night = tagDbService.createTag('밤', timeType.id)

    const f1 = {
      name: 'clip1.mp4',
      path: path.join(TEST_ROOT, 'ws-a', 'sub', 'clip1.mp4'),
      isDirectory: false,
      size: 100,
      mtime: 1,
      extension: 'mp4',
      type: 'video'
    }
    const f2 = {
      name: 'night.mp4',
      path: path.join(TEST_ROOT, 'ws-b', 'night.mp4'),
      isDirectory: false,
      size: 100,
      mtime: 1,
      extension: 'mp4',
      type: 'video'
    }
    const f3 = {
      name: 'extra.png',
      path: path.join(TEST_ROOT, 'ws-b', 'extra.png'),
      isDirectory: false,
      size: 100,
      mtime: 1,
      extension: 'png',
      type: 'image'
    }

    tagDbService.applyTagToFiles([f1], seoul.id, 'add')
    tagDbService.applyTagToFiles([f1], night.id, 'add')
    tagDbService.applyTagToFiles([f2], busan.id, 'add')
    tagDbService.applyTagToFiles([f2], night.id, 'add')
    tagDbService.applyTagToFiles([f3], seoul.id, 'add')

    // Toggle removes when all targets already have the tag
    const toggleRes = tagDbService.applyTagToFiles([f3], seoul.id, 'toggle')
    assert.strictEqual(toggleRes.actionPerformed, 'remove')
    tagDbService.applyTagToFiles([f3], seoul.id, 'add')

    const freshState = tagDbService.getState()
    const selectedIds = [seoul.id, busan.id, night.id]
    const tagById = new Map(freshState.tags.map((t) => [t.id, t]))
    const pool = [f1, f2, f3]

    // Type-separated filtering: (서울 OR 부산) AND 밤 -> f1 and f2, NOT f3
    const groupsByType = new Map()
    for (const tid of selectedIds) {
      const typeId = tagById.get(tid).typeId
      if (!groupsByType.has(typeId)) groupsByType.set(typeId, new Set())
      groupsByType.get(typeId).add(tid)
    }
    const typeAndResult = pool.filter((file) => {
      const fTags = freshState.fileTags[normalizePathKey(file.path)] || []
      for (const setForType of groupsByType.values()) {
        if (!fTags.some((tid) => setForType.has(tid))) return false
      }
      return true
    })
    assert.strictEqual(typeAndResult.length, 2)
    assert.ok(typeAndResult.some((f) => f.name === 'clip1.mp4'))
    assert.ok(typeAndResult.some((f) => f.name === 'night.mp4'))

    // All-AND filtering: none has all 3 tags
    const allAndResult = pool.filter((file) => {
      const fTags = freshState.fileTags[normalizePathKey(file.path)] || []
      return selectedIds.every((tid) => fTags.includes(tid))
    })
    assert.strictEqual(allAndResult.length, 0)
  })

  await test('5.4 Tag Slots & Tag Slot Presets save/reload/delete roundtrip', () => {
    const tags = tagDbService.getState().tags
    assert.ok(tags.length >= 2)
    const slots = { 1: tags[0].id, 10: tags[1].id }
    const savedSlots = tagDbService.saveTagSlots(slots)
    assert.strictEqual(savedSlots[1], tags[0].id)
    assert.strictEqual(savedSlots[10], tags[1].id)

    const preset = tagDbService.saveTagSlotPreset('여행 Preset', savedSlots)
    assert.strictEqual(preset.name, '여행 Preset')

    const freshDb = new TagDbService()
    freshDb.setDbPath(TEST_V2_DB_PATH)
    const loadedState = freshDb.getState()
    assert.strictEqual(loadedState.tagSlots[1], tags[0].id)
    assert.strictEqual(loadedState.tagSlotPresets.length, 1)
    assert.strictEqual(loadedState.tagSlotPresets[0].slots[10], tags[1].id)

    const deleted = tagDbService.deleteTagSlotPreset(preset.id)
    assert.strictEqual(deleted, true)
    assert.strictEqual(tagDbService.getState().tagSlotPresets.length, 0)
  })

  await test('5.5 Multiple Video Bookmarks per file (point, range & reversed auto-swap)', () => {
    const vidPath = path.join(TEST_ROOT, 'ws-a', 'sub', 'clip1.mp4')
    const bm1 = tagDbService.addBookmark(vidPath, { startTime: 42.5, label: 'Highlight' })
    // Reversed start/end should normalize automatically
    const bm2 = tagDbService.addBookmark(vidPath, { startTime: 25, endTime: 10 })
    assert.strictEqual(bm2.startTime, 10)
    assert.strictEqual(bm2.endTime, 25)

    const list = tagDbService.getState().bookmarks[normalizePathKey(vidPath)]
    assert.strictEqual(list.length, 2)
    assert.strictEqual(list[0].id, bm2.id, 'Bookmarks must be sorted by startTime ascending')
    assert.strictEqual(list[1].id, bm1.id)

    const updated = tagDbService.updateBookmark(vidPath, bm1.id, { endTime: 55, label: 'Updated' })
    assert.ok(updated && updated.endTime === 55 && updated.label === 'Updated')

    const removed = tagDbService.deleteBookmark(vidPath, bm2.id)
    assert.strictEqual(removed, true)
    assert.strictEqual(tagDbService.getState().bookmarks[normalizePathKey(vidPath)].length, 1)
  })

  await test('5.6 Temporary Trash move, restore & physical emptyTempTrash cleanup', async () => {
    const trashKeepPath = path.join(TEST_ROOT, 'ws-b', 'night.mp4')
    const trashDeletePath = path.join(TEST_ROOT, 'ws-a', 'sub', 'clip1.mp4')

    const entryKeep = {
      name: 'night.mp4',
      path: trashKeepPath,
      isDirectory: false,
      size: 6,
      mtime: Date.now(),
      extension: 'mp4',
      type: 'video'
    }
    const entryDelete = {
      name: 'clip1.mp4',
      path: trashDeletePath,
      isDirectory: false,
      size: 6,
      mtime: Date.now(),
      extension: 'mp4',
      type: 'video'
    }

    const trashed = tagDbService.moveToTempTrash([entryKeep, entryDelete])
    assert.strictEqual(trashed.length, 2)
    // Files must still exist on disk while in temporary trash
    assert.strictEqual(fs.existsSync(trashKeepPath), true)
    assert.strictEqual(fs.existsSync(trashDeletePath), true)

    // Restore one item
    const afterRestore = tagDbService.restoreFromTempTrash([trashKeepPath])
    assert.strictEqual(afterRestore.length, 1)
    assert.strictEqual(fs.existsSync(trashKeepPath), true)

    // Empty trash physically deletes remaining item and cleans up tags/bookmarks/index
    const emptyRes = await tagDbService.emptyTempTrash()
    assert.strictEqual(emptyRes.deletedCount, 1)
    assert.strictEqual(emptyRes.failedItems.length, 0)
    assert.strictEqual(fs.existsSync(trashDeletePath), false, 'File must be physically deleted')
    assert.strictEqual(fs.existsSync(trashKeepPath), true, 'Restored file must remain on disk')

    const postState = tagDbService.getState()
    assert.strictEqual(postState.tempTrash.length, 0)
    assert.strictEqual(postState.fileTags[normalizePathKey(trashDeletePath)], undefined)
    assert.strictEqual(postState.bookmarks[normalizePathKey(trashDeletePath)], undefined)
  })

  await test('5.7 New v2 IPC handler contracts roundtrip', async () => {
    const ipcFile = path.join(TEST_SOURCE_DIR, 'ipc-v2-sample.mp4')
    createDummyFile(ipcFile, 'ipc-v2-video')

    const ws = await ipcRendererMock.invoke('workspace:create', 'IPC WS', [TEST_SOURCE_DIR])
    assert.ok(ws && ws.id)
    const idx = await ipcRendererMock.invoke('workspace:reindex', ws.id)
    assert.ok(idx.totalFiles >= 1)

    const tt = await ipcRendererMock.invoke('tagType:create', 'IPC Type', '#ec4899')
    const tag = await ipcRendererMock.invoke('tag:create', 'IPC Tag', tt.id)
    const fileEntry = {
      name: 'ipc-v2-sample.mp4',
      path: ipcFile,
      isDirectory: false,
      size: 12,
      mtime: Date.now(),
      extension: 'mp4',
      type: 'video'
    }
    const applyRes = await ipcRendererMock.invoke('tag:applyToFiles', [fileEntry], tag.id, 'add')
    assert.strictEqual(applyRes.actionPerformed, 'add')

    const slotsRes = await ipcRendererMock.invoke('tag:saveSlots', { 1: tag.id })
    assert.strictEqual(slotsRes[1], tag.id)
    const presetRes = await ipcRendererMock.invoke('tag:savePreset', 'IPC Preset', slotsRes)
    assert.strictEqual(presetRes.name, 'IPC Preset')

    const bm = await ipcRendererMock.invoke('bookmark:add', ipcFile, {
      startTime: 5,
      endTime: 15,
      label: 'Intro'
    })
    assert.strictEqual(bm.startTime, 5)
    assert.strictEqual(bm.endTime, 15)

    await ipcRendererMock.invoke('shell:openFileLocation', ipcFile)

    const trashList = await ipcRendererMock.invoke('trash:moveToTemp', [fileEntry])
    assert.strictEqual(trashList.length, 1)

    const emptyRes = await ipcRendererMock.invoke('trash:empty')
    assert.strictEqual(emptyRes.deletedCount, 1)
    assert.strictEqual(fs.existsSync(ipcFile), false)

    const finalState = await ipcRendererMock.invoke('db:getState')
    assert.ok(finalState && Array.isArray(finalState.workspaces))
  })

  await test('5.8 Bookmark tagging (applyTagToBookmark), tag deletion cleanup & clearBookmarksForFile', async () => {
    const bmVid = path.join(TEST_SOURCE_DIR, 'bm-tag-video.mp4')
    createDummyFile(bmVid, 'bm-tag-content')

    const tt = tagDbService.createTagType('BM Type', '#ef4444')
    const tagA = tagDbService.createTag('BM Tag A', tt.id)
    const tagB = tagDbService.createTag('BM Tag B', tt.id)
    const bm1 = tagDbService.addBookmark(bmVid, { startTime: 3, endTime: 12 })
    const bm2 = tagDbService.addBookmark(bmVid, { startTime: 20 })

    // Toggle/add tags onto bookmark via IPC
    const res1 = await ipcRendererMock.invoke('bookmark:applyTag', bmVid, bm1.id, tagA.id, 'add')
    assert.strictEqual(res1.actionPerformed, 'add')
    assert.deepStrictEqual(res1.bookmark.tagIds, [tagA.id])

    const res2 = await ipcRendererMock.invoke('bookmark:applyTag', bmVid, bm1.id, tagB.id, 'toggle')
    assert.strictEqual(res2.actionPerformed, 'add')
    assert.strictEqual(res2.bookmark.tagIds.length, 2)

    // Deleting tagA cleans up bookmark tagIds
    tagDbService.deleteTag(tagA.id)
    const afterTagDelete = tagDbService
      .getState()
      .bookmarks[normalizePathKey(bmVid)].find((b) => b.id === bm1.id)
    assert.deepStrictEqual(afterTagDelete.tagIds, [tagB.id])

    // Toggle off tagB removes tagIds
    const res3 = await ipcRendererMock.invoke('bookmark:applyTag', bmVid, bm1.id, tagB.id, 'toggle')
    assert.strictEqual(res3.actionPerformed, 'remove')
    assert.strictEqual(res3.bookmark.tagIds, undefined)

    // Clear all bookmarks for file
    assert.strictEqual(tagDbService.getState().bookmarks[normalizePathKey(bmVid)].length, 2)
    const cleared = await ipcRendererMock.invoke('bookmark:clearFile', bmVid)
    assert.strictEqual(cleared, true)
    assert.strictEqual(tagDbService.getState().bookmarks[normalizePathKey(bmVid)], undefined)
    assert.ok(bm2.id)
  })

  await test('5.9 Custom thumbnail persistence, rename migration & emptyTempTrash cleanup', async () => {
    const thumbVid = path.join(TEST_SOURCE_DIR, 'thumb-video.mp4')
    const renamedVid = path.join(TEST_SOURCE_DIR, 'thumb-video-renamed.mp4')
    createDummyFile(thumbVid, 'thumb-video-bytes')

    // 1x1 tiny PNG/JPEG base64 payload
    const dummyDataUrl =
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='

    const entry = await ipcRendererMock.invoke('thumbnail:setCustom', thumbVid, dummyDataUrl)
    assert.ok(entry && entry.path && fs.existsSync(entry.path), 'Custom thumbnail file must exist on disk')

    // Rename file via fs:renameFile IPC -> customThumbnails key must migrate
    const renRes = await ipcRendererMock.invoke('fs:renameFile', thumbVid, 'thumb-video-renamed.mp4')
    assert.strictEqual(renRes.success, true)
    assert.strictEqual(fs.existsSync(renamedVid), true)
    const afterRenameState = tagDbService.getState()
    assert.strictEqual(afterRenameState.customThumbnails[normalizePathKey(thumbVid)], undefined)
    assert.ok(afterRenameState.customThumbnails[normalizePathKey(renamedVid)])

    // Move to temp trash and empty -> thumbnail file on disk & DB entry must be cleaned up
    await ipcRendererMock.invoke('trash:moveToTemp', [
      {
        name: 'thumb-video-renamed.mp4',
        path: renamedVid,
        isDirectory: false,
        size: 17,
        mtime: Date.now(),
        extension: 'mp4',
        type: 'video'
      }
    ])
    const emptyRes = await ipcRendererMock.invoke('trash:empty')
    assert.strictEqual(emptyRes.deletedCount, 1)
    assert.strictEqual(fs.existsSync(entry.path), false, 'Custom thumbnail file must be removed on emptyTempTrash')
    assert.strictEqual(tagDbService.getState().customThumbnails[normalizePathKey(renamedVid)], undefined)
  })

  await test('5.10 shell:openFileLocation handles spaces & Unicode paths cleanly', async () => {
    const unicodeSpacedFile = path.join(TEST_SOURCE_DIR, '폴더 테스트', '샘플 영상 #1.mp4')
    createDummyFile(unicodeSpacedFile, 'unicode-spaced-content')
    await ipcRendererMock.invoke('shell:openFileLocation', unicodeSpacedFile)
    assert.strictEqual(fs.existsSync(unicodeSpacedFile), true)
  })

  await test('5.11 Customizable 5-tier seek, frame-step, bookmark & thumbnail hotkeys defaults and persistence', () => {
    const freshDefaults = new ConfigStore()
    const freshPath = path.join(TEST_ROOT, 'config', 'test-v24-hotkeys.json')
    freshDefaults.setConfigPath(freshPath)
    const defaults = freshDefaults.getSettings()
    assert.strictEqual(defaults.settingsVersion, 2)
    assert.strictEqual(defaults.seekFrames, 1)
    assert.strictEqual(defaults.seekSecCtrl, 5)
    assert.strictEqual(defaults.seekSecShift, 15)
    assert.strictEqual(defaults.seekSecCtrlAlt, 60)
    assert.strictEqual(defaults.seekSecExtra, 180)
    assert.strictEqual(defaults.hotkeys.bookmarkNew, 'V')
    assert.strictEqual(defaults.hotkeys.bookmark, 'B')
    assert.strictEqual(defaults.hotkeys.bookmarkEnd, 'N')
    assert.strictEqual(defaults.hotkeys.setThumbnail, 'T')
    assert.strictEqual(defaults.hotkeys.seekBackFrame, ',')
    assert.strictEqual(defaults.hotkeys.seekForwardFrame, '.')
    assert.strictEqual(defaults.hotkeys.seekBackX, 'ArrowLeft')
    assert.strictEqual(defaults.hotkeys.seekForwardX, 'ArrowRight')
    assert.strictEqual(defaults.hotkeys.seekBackY, 'Shift+ArrowLeft')
    assert.strictEqual(defaults.hotkeys.seekForwardY, 'Shift+ArrowRight')
    assert.strictEqual(defaults.hotkeys.seekBackZ, 'Alt+ArrowLeft')
    assert.strictEqual(defaults.hotkeys.seekForwardZ, 'Alt+ArrowRight')
    assert.strictEqual(defaults.hotkeys.seekBackW, 'Ctrl+Alt+ArrowLeft')
    assert.strictEqual(defaults.hotkeys.seekForwardW, 'Ctrl+Alt+ArrowRight')
    assert.strictEqual(defaults.hotkeys.assignNextSlot, 'Ctrl+Shift+ArrowUp')

    freshDefaults.saveSettings({
      hotkeys: {
        ...defaults.hotkeys,
        seekBackX: 'J',
        seekForwardX: 'L',
        setThumbnail: 'Ctrl+T'
      }
    })
    const reloaded = new ConfigStore()
    reloaded.setConfigPath(freshPath)
    const s = reloaded.getSettings()
    assert.strictEqual(s.hotkeys.seekBackX, 'J')
    assert.strictEqual(s.hotkeys.seekForwardX, 'L')
    assert.strictEqual(s.hotkeys.setThumbnail, 'Ctrl+T')
  })

  await test('5.12 Bulk clearTagsFromFiles removes tags for selected files only', async () => {
    const f1 = path.join(TEST_SOURCE_DIR, 'clear-tags-1.mp4')
    const f2 = path.join(TEST_SOURCE_DIR, 'clear-tags-2.mp4')
    const fKeep = path.join(TEST_SOURCE_DIR, 'clear-tags-keep.mp4')
    createDummyFile(f1, 'clear-content-1')
    createDummyFile(f2, 'clear-content-2')
    createDummyFile(fKeep, 'clear-content-keep')

    const tt = tagDbService.createTagType('ClearType', '#3b82f6')
    const t1 = tagDbService.createTag('ClearT1', tt.id)
    const t2 = tagDbService.createTag('ClearT2', tt.id)

    const mkEntry = (p, name, sz) => ({
      name,
      path: p,
      isDirectory: false,
      size: sz,
      mtime: Date.now(),
      extension: 'mp4',
      type: 'video'
    })
    const e1 = mkEntry(f1, 'clear-tags-1.mp4', 15)
    const e2 = mkEntry(f2, 'clear-tags-2.mp4', 15)
    const eKeep = mkEntry(fKeep, 'clear-tags-keep.mp4', 18)

    await ipcRendererMock.invoke('tag:applyToFiles', [e1, e2, eKeep], t1.id, 'add')
    await ipcRendererMock.invoke('tag:applyToFiles', [e1], t2.id, 'add')
    assert.strictEqual(tagDbService.getState().fileTags[normalizePathKey(f1)].length, 2)
    assert.strictEqual(tagDbService.getState().fileTags[normalizePathKey(f2)].length, 1)

    const cleared = await ipcRendererMock.invoke('tag:clearFromFiles', [e1, e2])
    assert.strictEqual(cleared.length, 2)
    assert.strictEqual(tagDbService.getState().fileTags[normalizePathKey(f1)], undefined)
    assert.strictEqual(tagDbService.getState().fileTags[normalizePathKey(f2)], undefined)
    assert.deepStrictEqual(tagDbService.getState().fileTags[normalizePathKey(fKeep)], [t1.id])
  })

  await test('5.13 TagType & Tag drag-order reordering persists (including cross-type move)', async () => {
    const typeA = await ipcRendererMock.invoke('tagType:create', 'OrderA', '#10b981')
    const typeB = await ipcRendererMock.invoke('tagType:create', 'OrderB', '#f59e0b')
    const tag1 = await ipcRendererMock.invoke('tag:create', 'TagOne', typeA.id)
    const tag2 = await ipcRendererMock.invoke('tag:create', 'TagTwo', typeA.id)
    const tag3 = await ipcRendererMock.invoke('tag:create', 'TagThree', typeB.id)

    // Reorder tagTypes so OrderB comes first, OrderA second
    const currentTypes = tagDbService.getState().tagTypes
    const reorderedIds = [
      typeB.id,
      typeA.id,
      ...currentTypes.filter((t) => t.id !== typeA.id && t.id !== typeB.id).map((t) => t.id)
    ]
    const updatedTypes = await ipcRendererMock.invoke('tagType:reorder', reorderedIds)
    assert.strictEqual(updatedTypes[0].id, typeB.id)
    assert.strictEqual(updatedTypes[0].order, 0)
    assert.strictEqual(updatedTypes[1].id, typeA.id)
    assert.strictEqual(updatedTypes[1].order, 1)

    // Move TagOne across into OrderB ahead of TagThree
    const updatedTags = await ipcRendererMock.invoke('tag:reorder', [
      { id: tag1.id, typeId: typeB.id, order: 0 },
      { id: tag3.id, typeId: typeB.id, order: 1 },
      { id: tag2.id, typeId: typeA.id, order: 0 }
    ])
    const moved = updatedTags.find((t) => t.id === tag1.id)
    assert.ok(moved && moved.typeId === typeB.id && moved.order === 0)

    // Reload from disk to confirm persistence
    const fresh = new TagDbService()
    fresh.setDbPath(TEST_V2_DB_PATH)
    const state = fresh.getState()
    assert.strictEqual(state.tagTypes.find((t) => t.id === typeB.id).order, 0)
    assert.strictEqual(state.tags.find((t) => t.id === tag1.id).typeId, typeB.id)
  })

  await test('5.14 Content fingerprint auto-relinks tags & bookmarks after move+rename (and skips 0-byte/copies)', async () => {
    const relinkRoot = path.join(TEST_ROOT, 'relink-ws')
    const dirOld = path.join(relinkRoot, 'before')
    const dirNew = path.join(relinkRoot, 'after-sub')
    fs.mkdirSync(dirOld, { recursive: true })
    fs.mkdirSync(dirNew, { recursive: true })

    const origPath = path.join(dirOld, 'original-name.mp4')
    const movedPath = path.join(dirNew, 'completely-renamed-clip.mp4')
    const payload = Buffer.alloc(150 * 1024, 0x41)
    payload.write('MID-SIG', 70 * 1024)
    payload.write('TAIL-SIG', 149 * 1024)
    fs.writeFileSync(origPath, payload)

    // Also test a 0-byte file and a duplicated copy whose original still exists
    const zeroPath = path.join(dirOld, 'empty.mp4')
    const zeroMoved = path.join(dirNew, 'empty-moved.mp4')
    fs.writeFileSync(zeroPath, Buffer.alloc(0))

    const dupOrig = path.join(dirOld, 'dup-orig.mp4')
    const dupCopy = path.join(dirNew, 'dup-copy.mp4')
    const dupBuf = Buffer.from('duplicate-file-payload-12345')
    fs.writeFileSync(dupOrig, dupBuf)
    fs.writeFileSync(dupCopy, dupBuf)

    const tt = tagDbService.createTagType('RelinkType', '#06b6d4')
    const relinkTag = tagDbService.createTag('RelinkTag', tt.id)

    tagDbService.applyTagToFiles(
      [
        {
          name: 'original-name.mp4',
          path: origPath,
          isDirectory: false,
          size: payload.length,
          mtime: Date.now(),
          extension: 'mp4',
          type: 'video'
        },
        {
          name: 'empty.mp4',
          path: zeroPath,
          isDirectory: false,
          size: 0,
          mtime: Date.now(),
          extension: 'mp4',
          type: 'video'
        },
        {
          name: 'dup-orig.mp4',
          path: dupOrig,
          isDirectory: false,
          size: dupBuf.length,
          mtime: Date.now(),
          extension: 'mp4',
          type: 'video'
        }
      ],
      relinkTag.id,
      'add'
    )
    tagDbService.addBookmark(origPath, { startTime: 12.5, label: 'KeepMe' })

    // Move & rename original-name.mp4 -> after-sub/completely-renamed-clip.mp4
    fs.renameSync(origPath, movedPath)
    fs.renameSync(zeroPath, zeroMoved)

    // Reading target folder via IPC emits fs:loadProgress & db:relinked and re-links movedPath
    emittedIpcEvents.length = 0
    const entries = await ipcRendererMock.invoke('fs:readDirectory', dirNew)
    assert.ok(entries.some((e) => e.path === movedPath))
    assert.ok(
      emittedIpcEvents.some((ev) => ev.ch === 'fs:loadProgress' && ev.payload.percent === 100),
      'fs:loadProgress must report 100%'
    )
    // Fingerprint reconciliation runs asynchronously in background after readDirectory returns
    let relinkEvent = null
    for (let w = 0; w < 60; w++) {
      relinkEvent = emittedIpcEvents.find((ev) => ev.ch === 'db:relinked')
      if (relinkEvent) break
      await new Promise((r) => setTimeout(r, 20))
    }
    assert.ok(relinkEvent && relinkEvent.payload.relinkedCount === 1, 'Expected 1 relinked file')

    const post = tagDbService.getState()
    assert.strictEqual(post.fileTags[normalizePathKey(origPath)], undefined, 'Old key removed')
    assert.deepStrictEqual(post.fileTags[normalizePathKey(movedPath)], [relinkTag.id])
    assert.strictEqual(post.bookmarks[normalizePathKey(origPath)], undefined)
    assert.strictEqual(post.bookmarks[normalizePathKey(movedPath)][0].startTime, 12.5)
    assert.strictEqual(
      post.fileTags[normalizePathKey(zeroMoved)],
      undefined,
      '0-byte file must not be relinked'
    )
    assert.deepStrictEqual(
      post.fileTags[normalizePathKey(dupOrig)],
      [relinkTag.id],
      'Still-existing original copy must retain its tags'
    )
    assert.strictEqual(
      post.fileTags[normalizePathKey(dupCopy)],
      undefined,
      'Copy alongside existing original must not steal tags'
    )
  })

  await test('5.15 classifyVideoProbe accurately classifies all 3 video cases', () => {
    // Case 1: Special colorspace H.264 (gbr, primaries/transfer reserved, 720p)
    const c1 = classifyVideoProbe({
      codecName: 'h264',
      pixelFormat: 'gbrp',
      colorSpace: 'gbr',
      colorPrimaries: 'reserved',
      colorTransfer: 'reserved',
      width: 1280,
      height: 720,
      fps: 30,
      durationSec: 12,
      hasAudio: true
    })
    assert.strictEqual(c1.recommendedMode, 'sw-ffmpeg')
    assert.strictEqual(c1.needsColorCorrection, true)
    assert.strictEqual(c1.targetColorStandard, 'bt709')

    // Case 2: Standard H.264 1080p NV12 -> keep GPU HW direct decoding
    const c2 = classifyVideoProbe({
      codecName: 'h264',
      pixelFormat: 'nv12',
      colorSpace: 'bt709',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      width: 1920,
      height: 1080,
      fps: 29.97,
      durationSec: 20,
      hasAudio: true
    })
    assert.strictEqual(c2.recommendedMode, 'hw-direct')
    assert.strictEqual(c2.needsColorCorrection, false)
    assert.strictEqual(c2.targetColorStandard, 'bt709')

    // Case 3: Legacy MPEG-4 Part 2 (mp4v/mpeg4, yuv420p, 1080p) -> SW FFmpeg + timestamp repair
    const c3 = classifyVideoProbe({
      codecName: 'mpeg4',
      pixelFormat: 'yuv420p',
      colorSpace: 'unknown',
      colorPrimaries: 'unknown',
      colorTransfer: 'unknown',
      width: 1920,
      height: 1080,
      fps: 24,
      durationSec: 15,
      hasAudio: false
    })
    assert.strictEqual(c3.recommendedMode, 'sw-ffmpeg')
    assert.strictEqual(c3.needsTimestampRepair, true)
    assert.strictEqual(c3.targetColorStandard, 'bt709')

    // SD unassigned colorspace defaults to BT.601
    const cSd = classifyVideoProbe({
      codecName: 'h264',
      pixelFormat: 'yuv420p',
      colorSpace: 'reserved',
      colorPrimaries: 'reserved',
      colorTransfer: 'reserved',
      width: 640,
      height: 480,
      fps: 30
    })
    assert.strictEqual(cSd.recommendedMode, 'hw-direct')
    assert.strictEqual(cSd.needsColorCorrection, true)
    assert.strictEqual(cSd.targetColorStandard, 'bt601')
  })

  await test('5.16 Live ffmpeg-static/ffprobe-static probe & HTTP /stream fMP4 integration', async () => {
    const ffmpegExe = videoPipelineService.getFfmpegPath()
    const ffprobeExe = videoPipelineService.getFfprobePath()
    assert.ok(ffmpegExe && fs.existsSync(ffmpegExe), 'ffmpeg-static binary must exist')
    assert.ok(ffprobeExe && fs.existsSync(ffprobeExe), 'ffprobe-static binary must exist')

    const vidDir = path.join(TEST_ROOT, 'video-samples')
    fs.mkdirSync(vidDir, { recursive: true })
    const gbrClip = path.join(vidDir, 'case1-gbr.mp4')
    const mp4vClip = path.join(vidDir, 'case3-mp4v.mp4')

    // Generate tiny 0.4s synthetic Case 1 (GBR H.264) & Case 3 (MPEG-4 Part 2) clips
    execFileSync(
      ffmpegExe,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=128x72:r=25:d=0.4',
        '-c:v',
        'libx264rgb',
        '-pix_fmt',
        'gbrp',
        gbrClip
      ],
      { stdio: 'pipe', windowsHide: true }
    )
    execFileSync(
      ffmpegExe,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=128x72:r=25:d=0.4',
        '-c:v',
        'mpeg4',
        '-pix_fmt',
        'yuv420p',
        mp4vClip
      ],
      { stdio: 'pipe', windowsHide: true }
    )

    try {
      const probeGbr = await ipcRendererMock.invoke('video:probe', gbrClip)
      assert.strictEqual(probeGbr.recommendedMode, 'sw-ffmpeg')
      assert.strictEqual(probeGbr.needsColorCorrection, true)
      assert.ok(probeGbr.streamUrl && probeGbr.streamUrl.startsWith('http://127.0.0.1:'))

      const probeMp4v = await ipcRendererMock.invoke('video:probe', mp4vClip)
      assert.strictEqual(probeMp4v.codecName, 'mpeg4')
      assert.strictEqual(probeMp4v.recommendedMode, 'sw-ffmpeg')
      assert.strictEqual(probeMp4v.needsTimestampRepair, true)
      assert.ok(probeMp4v.streamUrl && probeMp4v.streamUrl.startsWith('http://127.0.0.1:'))

      const fetchStreamHead = (streamUrl) =>
        new Promise((resolve, reject) => {
          const req = http.get(streamUrl, (res) => {
            const chunks = []
            let total = 0
            res.on('data', (chunk) => {
              chunks.push(chunk)
              total += chunk.length
              if (total >= 256) {
                req.destroy()
                resolve({
                  status: res.statusCode,
                  contentType: res.headers['content-type'],
                  buf: Buffer.concat(chunks)
                })
              }
            })
            res.on('end', () => {
              resolve({
                status: res.statusCode,
                contentType: res.headers['content-type'],
                buf: Buffer.concat(chunks)
              })
            })
            res.on('error', reject)
          })
          req.on('error', (err) => {
            // req.destroy() after collecting enough bytes can trigger ECONNRESET on keepalive
            if (err && err.code === 'ECONNRESET') return
            reject(err)
          })
        })

      for (const u of [probeGbr.streamUrl, probeMp4v.streamUrl]) {
        const res = await fetchStreamHead(u)
        assert.strictEqual(res.status, 200)
        assert.strictEqual(res.contentType, 'video/mp4')
        assert.ok(res.buf.includes(Buffer.from('ftyp')), 'Stream output must contain MP4 ftyp box')
      }
    } finally {
      videoPipelineService.stopServer()
    }
  })

  await test('5.17 Real Electron CSP + corsEnabled media:// + SW FFmpeg live playback & WebGL2 regression', async () => {
    const htmlPath = path.join(__dirname, '..', 'src', 'renderer', 'index.html')
    const htmlContent = fs.readFileSync(htmlPath, 'utf8')
    const cspMatch = htmlContent.match(/content="([^"]+)"/i)
    assert.ok(cspMatch, 'index.html must define Content-Security-Policy')
    const cspString = cspMatch[1]
    assert.ok(cspString.includes('media-src'), 'CSP must declare media-src')
    assert.ok(cspString.includes('media:'), 'CSP media-src must allow media:')
    assert.ok(cspString.includes('http://127.0.0.1:*'), 'CSP media-src must allow local stream')

    registeredSchemes.length = 0
    registerMediaScheme()
    const mediaSchemeCfg = registeredSchemes.find((s) => s.scheme === 'media')
    assert.ok(
      mediaSchemeCfg && mediaSchemeCfg.privileges && mediaSchemeCfg.privileges.corsEnabled === true,
      'media:// scheme must enable corsEnabled: true'
    )

    const electronExe = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron.exe')
    const ffmpegExe = videoPipelineService.getFfmpegPath()
    assert.ok(fs.existsSync(electronExe), 'Electron binary must exist for headless playback test')
    assert.ok(ffmpegExe && fs.existsSync(ffmpegExe), 'ffmpeg-static binary must exist')

    const elDir = path.join(TEST_ROOT, 'electron-playback')
    fs.mkdirSync(elDir, { recursive: true })
    const h264File = path.join(elDir, 'case2-h264.mp4')
    const gbrFile = path.join(elDir, 'case1-gbr.mp4')
    const mp4vFile = path.join(elDir, 'case3-mp4v.mp4')

    execFileSync(
      ffmpegExe,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=green:s=160x90:r=25:d=0.6',
        '-f',
        'lavfi',
        '-i',
        'sine=f=440:d=0.6',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        h264File
      ],
      { stdio: 'pipe', windowsHide: true }
    )
    execFileSync(
      ffmpegExe,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=160x90:r=25:d=0.6',
        '-c:v',
        'libx264rgb',
        '-pix_fmt',
        'gbrp',
        gbrFile
      ],
      { stdio: 'pipe', windowsHide: true }
    )
    execFileSync(
      ffmpegExe,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=160x90:r=25:d=0.6',
        '-c:v',
        'mpeg4',
        '-pix_fmt',
        'yuv420p',
        mp4vFile
      ],
      { stdio: 'pipe', windowsHide: true }
    )

    const electronTestHtml = path.join(elDir, 'test.html')
    fs.writeFileSync(
      electronTestHtml,
      `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${cspString}"></head><body></body></html>`
    )

    const runnerJs = path.join(elDir, 'runner.js')
    const runnerScript = `
const { app, BrowserWindow, protocol } = require('electron');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const http = require('http');
const { spawn } = require('child_process');
const ffmpeg = ${JSON.stringify(ffmpegExe)};
const files = ${JSON.stringify({ h264File, gbrFile, mp4vFile })};

protocol.registerSchemesAsPrivileged([{
  scheme: 'media',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true, corsEnabled: true }
}]);

app.whenReady().then(async () => {
  protocol.handle('media', (req) => {
    const fp = decodeURIComponent(new URL(req.url).searchParams.get('p'));
    const st = fs.statSync(fp);
    return new Response(Readable.toWeb(fs.createReadStream(fp)), {
      status: 200,
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(st.size),
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length'
      }
    });
  });

  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const fp = u.searchParams.get('p');
    const args = [
      '-hide_banner','-loglevel','error',
      '-fflags','+genpts+igndts+discardcorrupt','-err_detect','ignore_err',
      '-threads','0','-i',fp,
      '-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:flags=fast_bilinear,format=yuv420p',
      '-fps_mode','cfr','-avoid_negative_ts','make_zero',
      '-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-crf','20','-pix_fmt','yuv420p','-g','30',
      '-an','-f','mp4','-movflags','frag_keyframe+empty_moov+default_base_moof','pipe:1'
    ];
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Access-Control-Allow-Origin': '*' });
    const c = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore','pipe','pipe'] });
    c.stdout.pipe(res);
    req.on('close', () => { try { c.kill('SIGKILL'); } catch {} });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true } });
  await win.loadFile(${JSON.stringify(electronTestHtml)});

  const js = [
    '(async () => {',
    '  const runOne = (label, src, crossOrigin, testWebgl) => new Promise((resolve) => {',
    '    const v = document.createElement("video");',
    '    v.muted = true;',
    '    if (crossOrigin) v.crossOrigin = crossOrigin;',
    '    v.src = src;',
    '    const timer = setTimeout(() => resolve({ label, ok: false, err: "timeout", rs: v.readyState }), 6000);',
    '    v.onloadeddata = () => {',
    '      clearTimeout(timer);',
    '      let webglOk = !testWebgl;',
    '      if (testWebgl) {',
    '        try {',
    '          const c = document.createElement("canvas"); c.width = 32; c.height = 32;',
    '          const gl = c.getContext("webgl2");',
    '          if (gl) { const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v); webglOk = true; }',
    '        } catch { webglOk = false; }',
    '      }',
    '      resolve({ label, ok: true, w: v.videoWidth, h: v.videoHeight, webglOk });',
    '    };',
    '    v.onerror = () => {',
    '      clearTimeout(timer);',
    '      resolve({ label, ok: false, code: v.error && v.error.code, msg: v.error && v.error.message });',
    '    };',
    '  });',
    '  const files = ' + JSON.stringify(files) + ';',
    '  return [',
    '    await runOne("h264-hw-no-cors", "media://local/?p=" + encodeURIComponent(files.h264File), null, false),',
    '    await runOne("h264-hw-cors-webgl2", "media://local/?p=" + encodeURIComponent(files.h264File), "anonymous", true),',
    '    await runOne("gbr-sw-ffmpeg", "http://127.0.0.1:" + ' + port + ' + "/stream?p=" + encodeURIComponent(files.gbrFile), "anonymous", true),',
    '    await runOne("mp4v-sw-ffmpeg", "http://127.0.0.1:" + ' + port + ' + "/stream?p=" + encodeURIComponent(files.mp4vFile), "anonymous", true)',
    '  ];',
    '})()'
  ].join('\\n');

  const results = await win.webContents.executeJavaScript(js);
  console.log('ELECTRON_PLAYBACK_JSON=' + JSON.stringify(results));
  srv.close();
  app.quit();
}).catch((err) => { console.error(err); app.exit(1); });
`;
    fs.writeFileSync(runnerJs, runnerScript)
    const runRes = spawnSync(electronExe, [runnerJs], { encoding: 'utf8', timeout: 30000 })
    assert.strictEqual(runRes.status, 0, `Electron runner failed: ${runRes.stderr}`)
    const match = (runRes.stdout || '').match(/ELECTRON_PLAYBACK_JSON=(\[.*\])/)
    assert.ok(match, `Missing ELECTRON_PLAYBACK_JSON in stdout: ${runRes.stdout}`)
    const parsed = JSON.parse(match[1])
    assert.strictEqual(parsed.length, 4)
    for (const item of parsed) {
      assert.strictEqual(item.ok, true, `Playback failed for ${item.label}: ${JSON.stringify(item)}`)
      assert.ok(item.w > 0 && item.h > 0, `Invalid video dimensions for ${item.label}`)
      assert.strictEqual(item.webglOk, true, `WebGL2 upload failed for ${item.label}`)
    }
  })

  await test('5.18 TagType slot cycling (1-of-N mutual exclusion) on files & bookmarks + deleteTagType slot cleanup', async () => {
    const cycleFile = path.join(TEST_SOURCE_DIR, 'cycle-test.mp4')
    createDummyFile(cycleFile, 'cycle-video-content-bytes')

    const ttPlace = await ipcRendererMock.invoke('tagType:create', 'CyclePlace', '#3b82f6')
    const ttMood = await ipcRendererMock.invoke('tagType:create', 'CycleMood', '#a855f7')
    const tagSeoul = await ipcRendererMock.invoke('tag:create', '서울', ttPlace.id)
    const tagBusan = await ipcRendererMock.invoke('tag:create', '부산', ttPlace.id)
    const tagJeju = await ipcRendererMock.invoke('tag:create', '제주', ttPlace.id)
    const tagCalm = await ipcRendererMock.invoke('tag:create', '잔잔', ttMood.id)

    const entry = {
      name: 'cycle-test.mp4',
      path: cycleFile,
      isDirectory: false,
      size: 0, // Verify stat enrichment works even when size starts 0
      mtime: 0,
      extension: 'mp4',
      type: 'video'
    }

    // Apply mood tag separately; it must stay untouched when cycling CyclePlace
    await ipcRendererMock.invoke('tag:applyToFiles', [entry], tagCalm.id, 'add')
    const slotKey = `${TAG_TYPE_SLOT_PREFIX}${ttPlace.id}`
    await ipcRendererMock.invoke('tag:saveSlots', { 1: slotKey })
    await ipcRendererMock.invoke('tag:savePreset', 'CyclePreset', { 1: slotKey })

    // Cycle 1 -> 서울, Cycle 2 -> 부산, Cycle 3 -> 제주, Cycle 4 -> clears CyclePlace (tagCalm kept), Cycle 5 -> 서울
    const r1 = await ipcRendererMock.invoke('tag:cycleTypeOnFiles', [entry], ttPlace.id)
    assert.strictEqual(r1.appliedTag.id, tagSeoul.id)
    assert.strictEqual(Boolean(r1.clearedType), false)
    assert.deepStrictEqual(
      tagDbService.getState().fileTags[normalizePathKey(cycleFile)].sort(),
      [tagCalm.id, tagSeoul.id].sort()
    )

    const r2 = await ipcRendererMock.invoke('tag:cycleTypeOnFiles', [entry], ttPlace.id)
    assert.strictEqual(r2.appliedTag.id, tagBusan.id)
    assert.deepStrictEqual(
      tagDbService.getState().fileTags[normalizePathKey(cycleFile)].sort(),
      [tagCalm.id, tagBusan.id].sort()
    )

    const r3 = await ipcRendererMock.invoke('tag:cycleTypeOnFiles', [entry], ttPlace.id)
    assert.strictEqual(r3.appliedTag.id, tagJeju.id)

    const r4 = await ipcRendererMock.invoke('tag:cycleTypeOnFiles', [entry], ttPlace.id)
    assert.strictEqual(r4.appliedTag, null)
    assert.strictEqual(r4.clearedType, true)
    assert.deepStrictEqual(tagDbService.getState().fileTags[normalizePathKey(cycleFile)], [
      tagCalm.id
    ])

    const r5 = await ipcRendererMock.invoke('tag:cycleTypeOnFiles', [entry], ttPlace.id)
    assert.strictEqual(r5.appliedTag.id, tagSeoul.id)
    assert.ok(tagDbService.getState().knownFiles[normalizePathKey(cycleFile)].size > 0)

    // Bookmark cycling: b1 -> 서울, b2 -> 부산, b3 -> 제주, b4 -> cleared (tagCalm kept), b5 -> 서울
    const bm = await ipcRendererMock.invoke('bookmark:add', cycleFile, { startTime: 3.5 })
    await ipcRendererMock.invoke('bookmark:applyTag', cycleFile, bm.id, tagCalm.id, 'add')
    const b1 = await ipcRendererMock.invoke('bookmark:cycleType', cycleFile, bm.id, ttPlace.id)
    assert.strictEqual(b1.appliedTag.id, tagSeoul.id)
    const b2 = await ipcRendererMock.invoke('bookmark:cycleType', cycleFile, bm.id, ttPlace.id)
    assert.strictEqual(b2.appliedTag.id, tagBusan.id)
    assert.deepStrictEqual(b2.bookmark.tagIds.sort(), [tagCalm.id, tagBusan.id].sort())
    const b3 = await ipcRendererMock.invoke('bookmark:cycleType', cycleFile, bm.id, ttPlace.id)
    assert.strictEqual(b3.appliedTag.id, tagJeju.id)
    const b4 = await ipcRendererMock.invoke('bookmark:cycleType', cycleFile, bm.id, ttPlace.id)
    assert.strictEqual(b4.appliedTag, null)
    assert.strictEqual(b4.clearedType, true)
    assert.deepStrictEqual(b4.bookmark.tagIds, [tagCalm.id])
    const b5 = await ipcRendererMock.invoke('bookmark:cycleType', cycleFile, bm.id, ttPlace.id)
    assert.strictEqual(b5.appliedTag.id, tagSeoul.id)

    // Deleting TagType clears `type:${id}` from both tagSlots and tagSlotPresets
    await ipcRendererMock.invoke('tagType:delete', ttPlace.id)
    const postDelete = tagDbService.getState()
    assert.strictEqual(postDelete.tagSlots[1], null)
    const presetAfter = postDelete.tagSlotPresets.find((p) => p.name === 'CyclePreset')
    assert.strictEqual(presetAfter.slots[1], null)
  })

  await test('5.19 Legacy pre-v2.2 file relinking (no prior fingerprints) via reindexWorkspace & folder open', async () => {
    const legacyRoot = path.join(TEST_ROOT, 'legacy-relink')
    const dirSrc = path.join(legacyRoot, 'src')
    const dirDst = path.join(legacyRoot, 'dst')
    fs.mkdirSync(dirSrc, { recursive: true })
    fs.mkdirSync(dirDst, { recursive: true })

    const oldA = path.join(dirSrc, 'legacy-same-name.mp4')
    const newA = path.join(dirDst, 'legacy-same-name.mp4')
    const oldB = path.join(dirSrc, 'legacy-orig-name.mp4')
    const newB = path.join(dirDst, 'legacy-renamed-target.mp4')
    const oldC = path.join(dirSrc, 'legacy-crossdrive.mp4')
    const newC = path.join(dirDst, 'legacy-crossdrive.mp4')

    const bufA = Buffer.from('legacy-payload-alpha-11111111111')
    const bufB = Buffer.from('legacy-payload-beta-2222222222222222')
    const bufC = Buffer.from('legacy-payload-gamma-33333333333333333333')
    fs.writeFileSync(oldA, bufA)
    fs.writeFileSync(oldB, bufB)
    fs.writeFileSync(oldC, bufC)

    const tt = tagDbService.createTagType('LegacyType', '#ec4899')
    const legTag = tagDbService.createTag('LegacyTag', tt.id)

    const ws = await ipcRendererMock.invoke('workspace:create', 'LegacyWS', [legacyRoot])
    tagDbService.applyTagToFiles(
      [oldA, oldB, oldC].map((p) => {
        const st = fs.statSync(p)
        return {
          name: path.basename(p),
          path: p,
          isDirectory: false,
          size: st.size,
          mtime: st.mtimeMs,
          extension: 'mp4',
          type: 'video'
        }
      }),
      legTag.id,
      'add'
    )

    // Strip fileFingerprints & fingerprintMetadata to simulate an upgraded v2.0/v2.1 DB!
    const rawState = tagDbService.getState()
    const strippedFps = { ...(rawState.fileFingerprints || {}) }
    delete strippedFps[normalizePathKey(oldA)]
    delete strippedFps[normalizePathKey(oldB)]
    delete strippedFps[normalizePathKey(oldC)]
    tagDbService.saveDb({
      ...rawState,
      fileFingerprints: strippedFps,
      fingerprintMetadata: {}
    })

    // External move/rename + cross-drive mtime shift for C
    fs.renameSync(oldA, newA)
    fs.renameSync(oldB, newB)
    fs.renameSync(oldC, newC)
    const futureSec = Date.now() / 1000 + 3600
    fs.utimesSync(newC, futureSec, futureSec)

    const idxRes = await ipcRendererMock.invoke('workspace:reindex', ws.id)
    assert.strictEqual(idxRes.relinkedCount, 3, 'All 3 legacy unfingerprinted files must relink')

    const post = tagDbService.getState()
    assert.deepStrictEqual(post.fileTags[normalizePathKey(newA)], [legTag.id])
    assert.deepStrictEqual(post.fileTags[normalizePathKey(newB)], [legTag.id])
    assert.deepStrictEqual(post.fileTags[normalizePathKey(newC)], [legTag.id])
    assert.strictEqual(post.fileTags[normalizePathKey(oldA)], undefined)
    assert.strictEqual(post.fileTags[normalizePathKey(oldB)], undefined)
    assert.strictEqual(post.fileTags[normalizePathKey(oldC)], undefined)
    // Fingerprints must now be backfilled on all relinked files
    assert.ok(post.fileFingerprints[normalizePathKey(newB)])
  })

  await test('5.20 In-app fs:moveFile/fs:renameFile (including folder move) updates tags & emits db:relinked', async () => {
    const moveRoot = path.join(TEST_ROOT, 'folder-move-sync')
    const subOld = path.join(moveRoot, 'old-folder')
    const subNewName = 'renamed-folder'
    const subNew = path.join(moveRoot, subNewName)
    fs.mkdirSync(subOld, { recursive: true })

    const childFile = path.join(subOld, 'inside-clip.mp4')
    const childMovedPath = path.join(subNew, 'inside-clip.mp4')
    createDummyFile(childFile, 'child-folder-move-bytes')

    const tt = tagDbService.createTagType('FolderSyncType', '#06b6d4')
    const syncTag = tagDbService.createTag('ChildKeepTag', tt.id)
    tagDbService.applyTagToFiles(
      [
        {
          name: 'inside-clip.mp4',
          path: childFile,
          isDirectory: false,
          size: 23,
          mtime: Date.now(),
          extension: 'mp4',
          type: 'video'
        }
      ],
      syncTag.id,
      'add'
    )
    tagDbService.addBookmark(childFile, { startTime: 8.0 })

    emittedIpcEvents.length = 0
    const renRes = await ipcRendererMock.invoke('fs:renameFile', subOld, subNewName)
    assert.strictEqual(renRes.success, true)
    assert.ok(fs.existsSync(childMovedPath))

    const relinkEv = emittedIpcEvents.find((ev) => ev.ch === 'db:relinked')
    assert.ok(relinkEv && relinkEv.payload.silent === true, 'In-app rename must emit silent db:relinked')

    const post = tagDbService.getState()
    assert.strictEqual(post.fileTags[normalizePathKey(childFile)], undefined)
    assert.deepStrictEqual(post.fileTags[normalizePathKey(childMovedPath)], [syncTag.id])
    assert.strictEqual(post.bookmarks[normalizePathKey(childMovedPath)][0].startTime, 8.0)
    assert.ok(post.fileFingerprints[normalizePathKey(childMovedPath)])
  })

  await test('5.21 Bookmark TagTypes & Tags stay completely separated by scope from File Tags', async () => {
    const state = tagDbService.getState()
    const bmDefaultScene = state.tagTypes.find((t) => t.id === 'btype-scene')
    const bmDefaultHighlight = state.tagTypes.find((t) => t.id === 'btype-highlight')
    assert.ok(bmDefaultScene && bmDefaultScene.scope === 'bookmark')
    assert.ok(bmDefaultHighlight && bmDefaultHighlight.scope === 'bookmark')

    const customFileType = await ipcRendererMock.invoke('tagType:create', 'FileOnlyType', '#3b82f6', 'file')
    const customBmType = await ipcRendererMock.invoke('tagType:create', 'BmOnlyType', '#ef4444', 'bookmark')
    assert.strictEqual(customFileType.scope, 'file')
    assert.strictEqual(customBmType.scope, 'bookmark')

    const fTag = await ipcRendererMock.invoke('tag:create', 'FileScopedTag', customFileType.id, undefined, 'file')
    const bTag = await ipcRendererMock.invoke('tag:create', 'BmScopedTag', customBmType.id, undefined, 'bookmark')
    assert.strictEqual(fTag.scope, 'file')
    assert.strictEqual(bTag.scope, 'bookmark')

    // Reload from disk to confirm scope separation persists
    const fresh = new TagDbService()
    fresh.setDbPath(TEST_V2_DB_PATH)
    const reloaded = fresh.getState()
    assert.strictEqual(reloaded.tagTypes.find((t) => t.id === customBmType.id).scope, 'bookmark')
    assert.strictEqual(reloaded.tags.find((t) => t.id === bTag.id).scope, 'bookmark')
    assert.strictEqual(reloaded.tags.find((t) => t.id === fTag.id).scope, 'file')
  })

  await test('5.22 Atomic undo/redo tag snapshots (restoreFileTagsSnapshot & setBookmarkTags) persist cleanly', async () => {
    const snapFile = path.join(TEST_SOURCE_DIR, 'undo-snap-clip.mp4')
    createDummyFile(snapFile, 'undo-snapshot-video-bytes')
    const entry = {
      name: 'undo-snap-clip.mp4',
      path: snapFile,
      isDirectory: false,
      size: 25,
      mtime: Date.now(),
      extension: 'mp4',
      type: 'video'
    }

    const ftType = tagDbService.createTagType('UndoFType', '#3b82f6', 'file')
    const ft1 = tagDbService.createTag('UndoFTag1', ftType.id, undefined, 'file')
    const ft2 = tagDbService.createTag('UndoFTag2', ftType.id, undefined, 'file')
    const bmType = tagDbService.createTagType('UndoBType', '#ef4444', 'bookmark')
    const bt1 = tagDbService.createTag('UndoBTag1', bmType.id, undefined, 'bookmark')

    await ipcRendererMock.invoke('tag:applyToFiles', [entry], ft1.id, 'add')
    const bm = await ipcRendererMock.invoke('bookmark:add', snapFile, { startTime: 3.5 })
    await ipcRendererMock.invoke('bookmark:setTags', snapFile, bm.id, [bt1.id])

    // Overwrite file tags via snapshot (simulating undo back to []) and redo back to [ft1, ft2]
    await ipcRendererMock.invoke('tag:restoreFileTagsSnapshot', [
      { file: entry, tagIds: [] }
    ])
    assert.strictEqual(tagDbService.getState().fileTags[normalizePathKey(snapFile)], undefined)

    await ipcRendererMock.invoke('tag:restoreFileTagsSnapshot', [
      { file: entry, tagIds: [ft1.id, ft2.id] }
    ])
    assert.deepStrictEqual(tagDbService.getState().fileTags[normalizePathKey(snapFile)], [ft1.id, ft2.id])

    // Overwrite bookmark tags via snapshot (undo to [], redo back to [bt1])
    await ipcRendererMock.invoke('bookmark:setTags', snapFile, bm.id, [])
    let bmState = tagDbService.getState().bookmarks[normalizePathKey(snapFile)].find((b) => b.id === bm.id)
    assert.deepStrictEqual(bmState.tagIds || [], [])

    await ipcRendererMock.invoke('bookmark:setTags', snapFile, bm.id, [bt1.id])
    const fresh = new TagDbService()
    fresh.setDbPath(TEST_V2_DB_PATH)
    bmState = fresh.getState().bookmarks[normalizePathKey(snapFile)].find((b) => b.id === bm.id)
    assert.deepStrictEqual(bmState.tagIds, [bt1.id])
    assert.deepStrictEqual(fresh.getState().fileTags[normalizePathKey(snapFile)], [ft1.id, ft2.id])
  })

  await test('5.23 ConfigStore v1->v2 migration updates legacy defaults while keeping custom bindings', () => {
    const legacyPath = path.join(TEST_ROOT, 'config', 'test-v1-legacy.json')
    fs.mkdirSync(path.dirname(legacyPath), { recursive: true })
    fs.writeFileSync(
      legacyPath,
      JSON.stringify({
        settings: {
          seekSecCtrl: 5,
          seekSecShift: 15,
          seekSecCtrlAlt: 60,
          hotkeys: {
            seekBackX: 'Ctrl+ArrowLeft',
            seekForwardX: 'Ctrl+ArrowRight',
            seekBackY: 'J', // user-customized! Must survive migration
            seekForwardY: 'Shift+ArrowRight',
            seekBackZ: 'Ctrl+Alt+ArrowLeft',
            seekForwardZ: 'Ctrl+Alt+ArrowRight',
            assignNextSlot: 'Ctrl+ArrowUp'
          }
        }
      })
    )

    const migratedStore = new ConfigStore()
    migratedStore.setConfigPath(legacyPath)
    const migrated = migratedStore.getSettings()
    assert.strictEqual(migrated.settingsVersion, 2)
    assert.strictEqual(migrated.seekFrames, 1)
    assert.strictEqual(migrated.seekSecExtra, 180)
    assert.strictEqual(migrated.hotkeys.seekBackX, 'ArrowLeft')
    assert.strictEqual(migrated.hotkeys.seekForwardX, 'ArrowRight')
    assert.strictEqual(migrated.hotkeys.seekBackY, 'J')
    assert.strictEqual(migrated.hotkeys.seekBackZ, 'Alt+ArrowLeft')
    assert.strictEqual(migrated.hotkeys.seekForwardZ, 'Alt+ArrowRight')
    assert.strictEqual(migrated.hotkeys.seekBackW, 'Ctrl+Alt+ArrowLeft')
    assert.strictEqual(migrated.hotkeys.seekForwardW, 'Ctrl+Alt+ArrowRight')
    assert.strictEqual(migrated.hotkeys.assignNextSlot, 'Ctrl+Shift+ArrowUp')
    assert.strictEqual(migrated.hotkeys.bookmarkNew, 'V')
  })

  await test('5.24 Individual multi-bookmark expansion per file & bookmark tag clearing', async () => {
    const multiBmFile = path.join(TEST_SOURCE_DIR, 'multi-bm-list.mp4')
    createDummyFile(multiBmFile, 'multi-bookmark-video-bytes')
    const entry = {
      name: 'multi-bm-list.mp4',
      path: multiBmFile,
      isDirectory: false,
      size: 26,
      mtime: Date.now(),
      extension: 'mp4',
      type: 'video'
    }
    const ws = tagDbService.createWorkspace('MultiBmWS', [TEST_SOURCE_DIR])
    await tagDbService.reindexWorkspace(ws.id)

    const bmType = tagDbService.createTagType('MultiBmType', '#ef4444', 'bookmark')
    const bmTagA = tagDbService.createTag('SceneAction', bmType.id, undefined, 'bookmark')
    const bmTagB = tagDbService.createTag('SceneDialog', bmType.id, undefined, 'bookmark')

    const bm1 = await ipcRendererMock.invoke('bookmark:add', multiBmFile, { startTime: 5.0, endTime: 12.0 })
    const bm2 = await ipcRendererMock.invoke('bookmark:add', multiBmFile, { startTime: 25.0 })
    await ipcRendererMock.invoke('bookmark:applyTag', multiBmFile, bm1.id, bmTagA.id, 'add')
    await ipcRendererMock.invoke('bookmark:applyTag', multiBmFile, bm2.id, bmTagB.id, 'add')

    const list = tagDbService.getState().bookmarks[normalizePathKey(multiBmFile)]
    assert.strictEqual(list.length, 2)

    // Expand one virtual entry per bookmark (filtered by bmTagA yields only bm1)
    const expandedAll = list.map((bm) => ({
      ...entry,
      entryKey: `${entry.path}::bm::${bm.id}`,
      bookmarkId: bm.id,
      bookmarkStartTime: bm.startTime,
      bookmarkEndTime: bm.endTime
    }))
    assert.strictEqual(expandedAll.length, 2)
    assert.notStrictEqual(expandedAll[0].entryKey, expandedAll[1].entryKey)

    const filteredByA = list.filter((bm) => (bm.tagIds || []).includes(bmTagA.id))
    assert.strictEqual(filteredByA.length, 1)
    assert.strictEqual(filteredByA[0].id, bm1.id)

    // Clearing tags on bm1 leaves bm2 tags intact
    await ipcRendererMock.invoke('bookmark:setTags', multiBmFile, bm1.id, [])
    const afterClear = tagDbService.getState().bookmarks[normalizePathKey(multiBmFile)]
    assert.deepStrictEqual(afterClear.find((b) => b.id === bm1.id).tagIds || [], [])
    assert.deepStrictEqual(afterClear.find((b) => b.id === bm2.id).tagIds || [], [bmTagB.id])
  })

  await test('5.25 Background worker TransferManager copy/move emits progress, preserves folders & batch-updates TagDB', async () => {
    const xferRoot = path.join(TEST_ROOT, 'xfer-test')
    const xferSrcDir = path.join(xferRoot, 'src-folder')
    const xferDestDir = path.join(xferRoot, 'dest-folder')
    fs.mkdirSync(xferSrcDir, { recursive: true })
    fs.mkdirSync(xferDestDir, { recursive: true })

    // Create a nested directory + 3MB binary file + tagged clip
    const nestedDir = path.join(xferSrcDir, 'album')
    fs.mkdirSync(nestedDir, { recursive: true })
    const bigSrc = path.join(nestedDir, 'chunked-video.mp4')
    const bigBuf = Buffer.alloc(3 * 1024 * 1024, 0x5a)
    bigBuf.write('CHUNK-HEADER', 0)
    bigBuf.write('CHUNK-TAIL', bigBuf.length - 16)
    fs.writeFileSync(bigSrc, bigBuf)

    const taggedFile = path.join(xferSrcDir, 'tagged-move.mp4')
    createDummyFile(taggedFile, 'tagged-move-content')
    const xType = tagDbService.createTagType('XferType', '#3b82f6', 'file')
    const xTag = tagDbService.createTag('XferKeep', xType.id, undefined, 'file')
    tagDbService.applyTagToFiles(
      [
        {
          name: 'tagged-move.mp4',
          path: taggedFile,
          isDirectory: false,
          size: 19,
          mtime: Date.now(),
          extension: 'mp4',
          type: 'video'
        }
      ],
      xTag.id,
      'add'
    )

    emittedIpcEvents.length = 0
    const copyRes = await ipcRendererMock.invoke('transfer:start', {
      action: 'copy',
      sourcePaths: [nestedDir],
      targetDir: xferDestDir,
      resolution: 'rename'
    })
    assert.strictEqual(copyRes.status, 'completed')
    assert.strictEqual(copyRes.percent, 100)
    assert.strictEqual(copyRes.copiedBytes, bigBuf.length)

    const progressEvents = emittedIpcEvents.filter((ev) => ev.ch === 'transfer:progress')
    assert.ok(progressEvents.length >= 2, 'Expected multiple transfer:progress updates')

    const copiedBig = path.join(xferDestDir, 'album', 'chunked-video.mp4')
    assert.ok(fs.existsSync(copiedBig), 'Copied nested directory file missing')
    assert.strictEqual(fs.statSync(copiedBig).size, bigBuf.length)
    assert.ok(fs.existsSync(bigSrc), 'Copy must preserve original source file')

    // Now move the tagged file via transfer:start and verify TagDB batch migration
    const moveRes = await ipcRendererMock.invoke('transfer:start', {
      action: 'move',
      sourcePaths: [taggedFile],
      targetDir: xferDestDir,
      resolution: 'rename'
    })
    assert.strictEqual(moveRes.status, 'completed')
    assert.ok(!fs.existsSync(taggedFile), 'Moved source file should be removed')
    const movedTarget = path.join(xferDestDir, 'tagged-move.mp4')
    assert.ok(fs.existsSync(movedTarget), 'Moved file missing at destination')
    assert.strictEqual(tagDbService.getState().fileTags[normalizePathKey(taggedFile)], undefined)
    assert.deepStrictEqual(tagDbService.getState().fileTags[normalizePathKey(movedTarget)], [xTag.id])
  })

  await test('5.26 Background worker TransferManager cancel cleans partial file & preserves source', async () => {
    const cancelRoot = path.join(TEST_ROOT, 'xfer-cancel')
    const cancelSrc = path.join(cancelRoot, 'src')
    const cancelDst = path.join(cancelRoot, 'dst')
    fs.mkdirSync(cancelSrc, { recursive: true })
    fs.mkdirSync(cancelDst, { recursive: true })

    // Create 6 files (~4MB each = 24MB) so cancellation reliably catches worker mid-flight
    const filesToMove = []
    const fourMb = Buffer.alloc(4 * 1024 * 1024, 0x33)
    for (let i = 1; i <= 6; i++) {
      const p = path.join(cancelSrc, `large-${i}.mp4`)
      fs.writeFileSync(p, fourMb)
      filesToMove.push(p)
    }

    let triggeredCancel = false
    const onProg = (p) => {
      if (!triggeredCancel && p.status === 'running' && p.copiedBytes > 0) {
        triggeredCancel = true
        ipcRendererMock.invoke('transfer:cancel', p.id).catch(() => {})
      }
    }
    const { transferManager } = require('../src/main/transfer-manager')
    transferManager.on('progress', onProg)
    let cancelRes
    try {
      cancelRes = await ipcRendererMock.invoke('transfer:start', {
        action: 'move',
        sourcePaths: filesToMove,
        targetDir: cancelDst,
        resolution: 'rename'
      })
    } finally {
      transferManager.off('progress', onProg)
    }

    assert.strictEqual(cancelRes.status, 'cancelled')
    // Remaining source files must remain intact on disk
    const lastSrc = filesToMove[filesToMove.length - 1]
    assert.ok(fs.existsSync(lastSrc), 'Original source file must remain untouched on cancel')
    // No truncated incomplete destination file may exist
    const dstEntries = fs.readdirSync(cancelDst)
    for (const name of dstEntries) {
      const st = fs.statSync(path.join(cancelDst, name))
      assert.strictEqual(
        st.size,
        fourMb.length,
        `Partial incomplete file left behind on cancel: ${name} (${st.size} bytes)`
      )
    }
  })

  await test('5.27 Regression guards: MediaPreview unconditional crossOrigin=anonymous & async reconcileFilesByFingerprint', async () => {
    const mediaPreviewSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'MediaPreview.tsx'),
      'utf8'
    )
    assert.ok(
      mediaPreviewSrc.includes('crossOrigin="anonymous"'),
      'MediaPreview <video> must unconditionally include crossOrigin="anonymous" so Canvas thumbnail capture works for HW videos'
    )
    assert.ok(
      !mediaPreviewSrc.includes("useShaderCanvas || activeDecodeMode === 'sw-ffmpeg' ? 'anonymous' : undefined"),
      'Legacy conditional crossOrigin restriction must not exist'
    )

    // Verify tagDbService.reconcileFilesByFingerprint resolves cleanly without throwing on async paths
    const relinkRes = await tagDbService.reconcileFilesByFingerprint([])
    assert.strictEqual(typeof relinkRes.relinkedCount, 'number')
  })

  await test('5.28 VideoPipelineService GET /thumb returns valid JPEG frame at requested timestamp', async () => {
    const thumbTestDir = path.join(TEST_ROOT, 'thumb-endpoint')
    fs.mkdirSync(thumbTestDir, { recursive: true })
    const sampleVid = path.join(thumbTestDir, 'sample-thumb.mp4')
    const ffmpegExe = videoPipelineService.getFfmpegPath()
    assert.ok(ffmpegExe && fs.existsSync(ffmpegExe), 'ffmpeg binary must exist')

    execFileSync(
      ffmpegExe,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x180:r=10:d=1.2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        sampleVid
      ],
      { windowsHide: true, stdio: 'ignore' }
    )

    const port = await videoPipelineService.startServer()
    const thumbUrl = `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(sampleVid)}&t=0.5`
    const thumbRes = await new Promise((resolve, reject) => {
      http
        .get(thumbUrl, (res) => {
          const chunks = []
          res.on('data', (d) => chunks.push(d))
          res.on('end', () =>
            resolve({
              statusCode: res.statusCode,
              contentType: res.headers['content-type'],
              body: Buffer.concat(chunks)
            })
          )
        })
        .on('error', reject)
    })

    assert.strictEqual(thumbRes.statusCode, 200)
    assert.strictEqual(thumbRes.contentType, 'image/jpeg')
    assert.ok(thumbRes.body.length > 200, 'Expected non-empty JPEG thumbnail payload')
    assert.strictEqual(thumbRes.body[0], 0xff)
    assert.strictEqual(thumbRes.body[1], 0xd8)

    // EOF fallback: requesting a timestamp past video duration must still yield a valid JPEG
    const eofThumbUrl = `http://127.0.0.1:${port}/thumb?path=${encodeURIComponent(sampleVid)}&t=999`
    const eofRes = await new Promise((resolve, reject) => {
      http
        .get(eofThumbUrl, (res) => {
          const chunks = []
          res.on('data', (d) => chunks.push(d))
          res.on('end', () =>
            resolve({
              statusCode: res.statusCode,
              contentType: res.headers['content-type'],
              body: Buffer.concat(chunks)
            })
          )
        })
        .on('error', reject)
    })
    assert.strictEqual(eofRes.statusCode, 200)
    assert.strictEqual(eofRes.contentType, 'image/jpeg')
    assert.ok(eofRes.body.length > 200, 'Expected non-empty JPEG payload on EOF fallback')
    assert.strictEqual(eofRes.body[0], 0xff)
    assert.strictEqual(eofRes.body[1], 0xd8)

    // Regression checks for MediaPreview hover thumbnail & video-pipeline pixel format
    const mediaPreviewSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'MediaPreview.tsx'),
      'utf8'
    )
    assert.ok(
      mediaPreviewSrc.includes('updateHoverSeekFromElement(videoViewportRef.current, e.clientX, true)'),
      'videoViewportRef hover must pass showThumb=true'
    )
    assert.ok(
      !/ref=\{hoverVideoRef\}[\s\S]{0,200}className="hidden"/.test(mediaPreviewSrc),
      'hoverVideoRef must not use display:none (className="hidden")'
    )
    assert.ok(
      mediaPreviewSrc.includes('hoverBucket,') && !mediaPreviewSrc.includes('hoverSeekInfo?.time,'),
      'Hover thumbnail effect must depend on quantized hoverBucket rather than raw hoverSeekInfo?.time'
    )

    const videoPipelineSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'main', 'video-pipeline.ts'),
      'utf8'
    )
    assert.ok(
      videoPipelineSrc.includes('format=yuvj420p'),
      'handleThumbRequest must normalize pixel format with format=yuvj420p for MJPEG output'
    )
  })

  await test('5.29 Tag copy-paste merge & ArrowUp/ArrowDown volume auto-unmute regression checks', async () => {
    const srcClip = path.join(TEST_SOURCE_DIR, 'tag-copy-src.mp4')
    const dstClip = path.join(TEST_SOURCE_DIR, 'tag-copy-dst.mp4')
    createDummyFile(srcClip, 'src-copy-tag-bytes')
    createDummyFile(dstClip, 'dst-copy-tag-bytes')
    const entrySrc = {
      name: 'tag-copy-src.mp4',
      path: srcClip,
      isDirectory: false,
      size: 18,
      mtime: Date.now(),
      extension: 'mp4',
      type: 'video'
    }
    const entryDst = {
      name: 'tag-copy-dst.mp4',
      path: dstClip,
      isDirectory: false,
      size: 18,
      mtime: Date.now(),
      extension: 'mp4',
      type: 'video'
    }

    const cpType = tagDbService.createTagType('CopyPasteType', '#3b82f6', 'file')
    const cpT1 = tagDbService.createTag('CPTag1', cpType.id, undefined, 'file')
    const cpT2 = tagDbService.createTag('CPTag2', cpType.id, undefined, 'file')
    const cpKeep = tagDbService.createTag('CPKeep', cpType.id, undefined, 'file')

    await ipcRendererMock.invoke('tag:applyToFiles', [entrySrc], cpT1.id, 'add')
    await ipcRendererMock.invoke('tag:applyToFiles', [entrySrc], cpT2.id, 'add')
    await ipcRendererMock.invoke('tag:applyToFiles', [entryDst], cpKeep.id, 'add')

    const copied = [...(tagDbService.getState().fileTags[normalizePathKey(srcClip)] || [])]
    const mergedDst = Array.from(
      new Set([...(tagDbService.getState().fileTags[normalizePathKey(dstClip)] || []), ...copied])
    )
    await ipcRendererMock.invoke('tag:restoreFileTagsSnapshot', [{ file: entryDst, tagIds: mergedDst }])
    assert.deepStrictEqual(
      tagDbService.getState().fileTags[normalizePathKey(dstClip)].sort(),
      [cpKeep.id, cpT1.id, cpT2.id].sort()
    )

    // Verify ArrowUp/ArrowDown volume handler and unmute-on-raise exist in renderer code
    const routerSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'hooks', 'useKeyboardRouter.ts'),
      'utf8'
    )
    const settingsSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'store', 'useSettingsStore.ts'),
      'utf8'
    )
    assert.ok(routerSrc.includes("action: 'volumeFeedback'"))
    assert.ok(routerSrc.includes("e.key === 'ArrowUp' || e.key === 'ArrowDown'"))
    assert.ok(settingsSrc.includes('videoMuted: clamped === 0'))
  })

  await test('5.30 TagType showOnThumbnail checkbox persistence & thumbnail top-left row rendering checks', async () => {
    const thumbType = tagDbService.createTagType('ThumbOverlayType', '#10b981', 'file')
    assert.ok(!thumbType.showOnThumbnail)

    const enabled = await ipcRendererMock.invoke('tagType:update', thumbType.id, {
      showOnThumbnail: true
    })
    assert.strictEqual(enabled.showOnThumbnail, true)

    // Verify cold-start persistence from disk
    const fresh = new TagDbService()
    fresh.setDbPath(TEST_V2_DB_PATH)
    const reloaded = fresh.getState().tagTypes.find((t) => t.id === thumbType.id)
    assert.ok(reloaded)
    assert.strictEqual(reloaded.showOnThumbnail, true)

    const disabled = await ipcRendererMock.invoke('tagType:update', thumbType.id, {
      showOnThumbnail: false
    })
    assert.strictEqual(disabled.showOnThumbnail, false)

    // Regression checks for TagPanel checkbox and FolderContents top-left per-type row layout
    const tagPanelSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'TagPanel.tsx'),
      'utf8'
    )
    assert.ok(
      (tagPanelSrc.includes('checked={Boolean(tagType.showOnThumbnail)}') ||
        tagPanelSrc.includes('checked={isShownOnThumb}')) &&
        tagPanelSrc.includes('updateTagType(tagType.id, { showOnThumbnail: e.target.checked })'),
      'TagPanel must render a checkbox toggling TagType.showOnThumbnail'
    )

    const folderContentsSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'FolderContents.tsx'),
      'utf8'
    )
    assert.ok(
      folderContentsSrc.includes('checkedTagRows') &&
        folderContentsSrc.includes('flex-col items-start') &&
        folderContentsSrc.includes('checkedTagRows.map(({ type: tt, tags: rowTags })'),
      'FolderContents must render checked TagTypes at thumbnail top-left with one line per TagType'
    )
  })

  await test('5.31 Thumbnail sprite sheet (/thumb-strip), compact thumbnail tags & folder tag-completion badges', async () => {
    const stripTestDir = path.join(TEST_ROOT, 'thumb-strip-endpoint')
    fs.mkdirSync(stripTestDir, { recursive: true })
    const sampleVid = path.join(stripTestDir, 'sample-strip.mp4')
    const ffmpegExe = videoPipelineService.getFfmpegPath()
    assert.ok(ffmpegExe && fs.existsSync(ffmpegExe), 'ffmpeg binary must exist')

    execFileSync(
      ffmpegExe,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=320x180:r=10:d=1.2',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        sampleVid
      ],
      { windowsHide: true, stdio: 'ignore' }
    )

    const port = await videoPipelineService.startServer()
    const stripUrl = `http://127.0.0.1:${port}/thumb-strip?path=${encodeURIComponent(sampleVid)}&duration=1.2&count=6`
    const fetchStrip = () =>
      new Promise((resolve, reject) => {
        http
          .get(stripUrl, (res) => {
            const chunks = []
            res.on('data', (d) => chunks.push(d))
            res.on('end', () =>
              resolve({
                statusCode: res.statusCode,
                contentType: res.headers['content-type'],
                cols: res.headers['x-strip-cols'],
                rows: res.headers['x-strip-rows'],
                count: res.headers['x-strip-count'],
                body: Buffer.concat(chunks)
              })
            )
          })
          .on('error', reject)
      })

    const stripRes = await fetchStrip()
    assert.strictEqual(stripRes.statusCode, 200)
    assert.strictEqual(stripRes.contentType, 'image/jpeg')
    assert.strictEqual(stripRes.cols, '6')
    assert.strictEqual(stripRes.rows, '1')
    assert.strictEqual(stripRes.count, '6')
    assert.ok(stripRes.body.length > 500, 'Expected valid non-empty JPEG sprite payload')
    assert.strictEqual(stripRes.body[0], 0xff)
    assert.strictEqual(stripRes.body[1], 0xd8)

    // Second request must hit server LRU cache cleanly
    const cachedRes = await fetchStrip()
    assert.strictEqual(cachedRes.statusCode, 200)
    assert.strictEqual(cachedRes.body.length, stripRes.body.length)

    // Verify compact text-only thumbnail tags, sprite prefetch/fastSeek, and folder badges
    const folderContentsSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'FolderContents.tsx'),
      'utf8'
    )
    const tagRowBlock = folderContentsSrc.slice(
      folderContentsSrc.indexOf('checkedTagRows.map'),
      folderContentsSrc.indexOf('Bookmark time badge OR count badge')
    )
    assert.ok(tagRowBlock.includes('gap-[2px]'), 'Checked tag rows must use tight gap-[2px]')
    assert.ok(!tagRowBlock.includes('rounded-full'), 'Checked thumbnail tags must not include circular dots')
    assert.ok(
      folderContentsSrc.includes('folderTagStatusMap') &&
        folderContentsSrc.includes("badgeState === 'complete' ? 'bg-blue-500' : 'bg-amber-400'"),
      'FolderContents must render top-right blue/amber completion dots on folders'
    )

    const folderTreeSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'FolderTree.tsx'),
      'utf8'
    )
    assert.ok(
      folderTreeSrc.includes('computeFolderTagStatusMap') &&
        folderTreeSrc.includes("badgeState === 'complete' ? 'bg-blue-500' : 'bg-amber-400'"),
      'FolderTree must render top-right blue/amber completion dots on folders'
    )

    const mediaPreviewSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'MediaPreview.tsx'),
      'utf8'
    )
    assert.ok(
      mediaPreviewSrc.includes('/thumb-strip?') &&
        mediaPreviewSrc.includes('fastSeek') &&
        mediaPreviewSrc.includes('hoverSprite'),
      'MediaPreview must prefetch /thumb-strip sprite sheet and use fastSeek fallback'
    )

    const tagStoreSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'store', 'useTagStore.ts'),
      'utf8'
    )
    assert.ok(
      tagStoreSrc.includes('export function computeFolderTagStatusMap') &&
        tagStoreSrc.includes("file.type !== 'image' && file.type !== 'video'") &&
        tagStoreSrc.includes('trashSet.has(key)'),
      'computeFolderTagStatusMap must aggregate media-only recursively and exclude tempTrash'
    )
  })

  await test('5.32 Separate bookmarkTagSlots, temp-trash slot, cross-search 2-col TagPanel & yellow playhead regressions', async () => {
    const fType = tagDbService.createTagType('FileSepType', '#3b82f6', 'file')
    const fTag = tagDbService.createTag('FileSepTag', fType.id, undefined, 'file')
    const bType = tagDbService.createTagType('BmSepType', '#ef4444', 'bookmark')
    const bTag = tagDbService.createTag('BmSepTag', bType.id, undefined, 'bookmark')

    const fileSlotsPayload = { 1: fTag.id, 2: 'special:temp-trash' }
    const bmSlotsPayload = { 1: bTag.id, 2: `type:${bType.id}`, 3: 'special:temp-trash' }
    await ipcRendererMock.invoke('tag:saveSlots', fileSlotsPayload, 'file')
    await ipcRendererMock.invoke('tag:saveSlots', bmSlotsPayload, 'bookmark')

    const fPreset = await ipcRendererMock.invoke('tag:savePreset', 'SepPreset', fileSlotsPayload, 'file')
    const bPreset = await ipcRendererMock.invoke('tag:savePreset', 'SepPreset', bmSlotsPayload, 'bookmark')
    assert.strictEqual(fPreset.scope, 'file')
    assert.strictEqual(bPreset.scope, 'bookmark')

    const fresh = new TagDbService()
    fresh.setDbPath(TEST_V2_DB_PATH)
    const freshState = fresh.getState()
    assert.strictEqual(freshState.tagSlots[1], fTag.id)
    assert.strictEqual(freshState.tagSlots[2], 'special:temp-trash')
    assert.strictEqual(freshState.bookmarkTagSlots[1], bTag.id)
    assert.strictEqual(freshState.bookmarkTagSlots[2], `type:${bType.id}`)
    assert.strictEqual(freshState.bookmarkTagSlots[3], 'special:temp-trash')
    assert.ok(freshState.tagSlotPresets.some((p) => p.id === fPreset.id && p.scope === 'file'))
    assert.ok(freshState.tagSlotPresets.some((p) => p.id === bPreset.id && p.scope === 'bookmark'))

    // Delete bookmark tag & type must clean bookmarkTagSlots as well
    await ipcRendererMock.invoke('tag:delete', bTag.id)
    assert.strictEqual(tagDbService.getState().bookmarkTagSlots[1], null)
    assert.strictEqual(tagDbService.getState().bookmarkTagSlots[2], `type:${bType.id}`)
    await ipcRendererMock.invoke('tagType:delete', bType.id)
    assert.strictEqual(tagDbService.getState().bookmarkTagSlots[2], null)

    // UI regression assertions across modified components
    const tagSlotsSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'TagSlots.tsx'),
      'utf8'
    )
    assert.ok(
      tagSlotsSrc.includes('bookmarkTagSlots') &&
        tagSlotsSrc.includes('TEMP_TRASH_SLOT_VALUE') &&
        tagSlotsSrc.includes('application/x-fmo-temp-trash'),
      'TagSlots must separate bookmarkTagSlots and support TEMP_TRASH_SLOT_VALUE'
    )

    const tagPanelSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'TagPanel.tsx'),
      'utf8'
    )
    assert.ok(
      tagPanelSrc.includes('crossSearchFileTags') &&
        tagPanelSrc.includes('grid-cols-2') &&
        tagPanelSrc.includes('application/x-fmo-temp-trash'),
      'TagPanel must support cross-search, 2-col responsive layout, and draggable temp trash'
    )

    const folderContentsSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'FolderContents.tsx'),
      'utf8'
    )
    assert.ok(
      folderContentsSrc.includes("(tt.scope || 'file') === 'bookmark'") &&
        folderContentsSrc.includes('className="absolute bottom-1 left-1'),
      'FolderContents must show bookmark tags top-left by default and keep timeline badge bottom-left'
    )

    const mediaPreviewSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'MediaPreview.tsx'),
      'utf8'
    )
    assert.ok(
      mediaPreviewSrc.includes('bg-yellow-400') &&
        mediaPreviewSrc.includes('flex-wrap content-start') &&
        mediaPreviewSrc.includes('text-sm font-semibold text-zinc-100'),
      'MediaPreview must show yellow playhead, 2-row wrapped bookmarks, and larger bottom time'
    )

    const appSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'App.tsx'),
      'utf8'
    )
    assert.ok(appSrc.includes('760'), 'App must widen TagPanel max width for 2-col layout')

    const tagStoreSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'renderer', 'src', 'store', 'useTagStore.ts'),
      'utf8'
    )
    assert.ok(
      tagStoreSrc.includes("special:temp-trash") &&
        tagStoreSrc.includes("filterLogic === 'any-or'"),
      'useTagStore must support TEMP_TRASH_SLOT_VALUE and any-or filter logic'
    )
  })

  // Cleanup test artifacts
  try {
    fs.rmSync(TEST_ROOT, { recursive: true, force: true })
  } catch {
    // Ignore cleanup errors on Windows locks
  }

  // ---------------------------------------------------------
  // FINAL RESULTS SUMMARY
  // ---------------------------------------------------------
  console.log(`\n=======================================================`)
  console.log(`  QA Test Results: ${passedTests} Passed, ${failedTests} Failed  `)
  console.log(`=======================================================`)

  if (failedTests > 0) {
    console.error(`\nFailed tests detail:`)
    failures.forEach((f, idx) => {
      console.error(`  ${idx + 1}) ${f.name}: ${f.error.message}`)
    })
    process.exit(1)
  } else {
    console.log(`\nAll core flows verified successfully!\n`)
    process.exit(0)
  }
}

runAllTests().catch((err) => {
  console.error('Fatal test runner error:', err)
  process.exit(1)
})
