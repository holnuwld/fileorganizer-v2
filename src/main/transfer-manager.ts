import { Worker } from 'node:worker_threads'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { ConflictResolution, TransferProgress } from '../preload/types'
import { storeService } from './store'
import { tagDbService } from './tag-db'

export interface StartTransferRequest {
  action: 'copy' | 'move'
  sourcePaths: string[]
  targetDir: string
  resolution?: ConflictResolution
}

const TRANSFER_WORKER_SCRIPT = `'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');

const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB chunks for responsive cancel & ETA
const cancelArr = new Int32Array(workerData.cancelBuffer);

function isCancelled() {
  return Atomics.load(cancelArr, 0) !== 0;
}

function normalizeCmp(p) {
  const res = path.resolve(p);
  return process.platform === 'win32' ? res.toLowerCase() : res;
}

function generateNonConflictingPathSync(targetPath, isDir) {
  const dir = path.dirname(targetPath);
  const ext = isDir ? '' : path.extname(targetPath);
  const baseName = isDir ? path.basename(targetPath) : path.basename(targetPath, ext);
  let counter = 1;
  let candidate = targetPath;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, baseName + ' (' + counter + ')' + ext);
    counter++;
  }
  return candidate;
}

function walkDirCollect(srcDir, destDir, filesOut, emptyDirsOut) {
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  if (entries.length === 0) {
    emptyDirsOut.push(destDir);
    return;
  }
  for (const ent of entries) {
    const childSrc = path.join(srcDir, ent.name);
    const childDest = path.join(destDir, ent.name);
    if (ent.isDirectory()) {
      walkDirCollect(childSrc, childDest, filesOut, emptyDirsOut);
    } else if (ent.isFile()) {
      let size = 0;
      try {
        size = fs.statSync(childSrc).size;
      } catch {}
      filesOut.push({ src: childSrc, dest: childDest, size });
    }
  }
}

function copyFileChunked(src, dest, fileSize, onChunk) {
  const destDir = path.dirname(dest);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  let srcStat = null;
  try {
    srcStat = fs.statSync(src);
  } catch {}

  let inFd = null;
  let outFd = null;
  let partialCreated = false;
  const buf = Buffer.allocUnsafe(Math.min(CHUNK_SIZE, Math.max(64 * 1024, fileSize || 64 * 1024)));

  try {
    inFd = fs.openSync(src, 'r');
    outFd = fs.openSync(dest, 'w');
    partialCreated = true;

    let offset = 0;
    while (true) {
      if (isCancelled()) {
        fs.closeSync(outFd);
        outFd = null;
        try { fs.unlinkSync(dest); } catch {}
        return { cancelled: true };
      }

      const bytesRead = fs.readSync(inFd, buf, 0, buf.length, offset);
      if (bytesRead === 0) break;

      let writtenTotal = 0;
      while (writtenTotal < bytesRead) {
        const w = fs.writeSync(outFd, buf, writtenTotal, bytesRead - writtenTotal);
        writtenTotal += w;
      }
      offset += bytesRead;
      onChunk(bytesRead);
    }

    fs.closeSync(inFd);
    inFd = null;
    fs.closeSync(outFd);
    outFd = null;
    partialCreated = false;

    if (srcStat) {
      try {
        fs.utimesSync(dest, srcStat.atime, srcStat.mtime);
      } catch {}
    }

    return { cancelled: false };
  } catch (err) {
    if (inFd !== null) { try { fs.closeSync(inFd); } catch {} }
    if (outFd !== null) { try { fs.closeSync(outFd); } catch {} }
    if (partialCreated) { try { fs.unlinkSync(dest); } catch {} }
    throw err;
  }
}

function unlinkWithRetry(targetPath) {
  let lastErr = null;
  for (let i = 0; i < 4; i++) {
    try {
      fs.unlinkSync(targetPath);
      return;
    } catch (err) {
      lastErr = err;
      const start = Date.now();
      while (Date.now() - start < 40) {}
    }
  }
  if (lastErr) throw lastErr;
}

(async () => {
  const { jobId, action, sourcePaths, targetDir, resolution } = workerData;
  const policy = resolution === 'overwrite' || resolution === 'skip' ? resolution : 'rename';

  try {
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const rootPlans = [];
    let totalFiles = 0;
    let totalBytes = 0;

    for (const rawSrc of sourcePaths) {
      if (isCancelled()) break;
      if (!rawSrc || !fs.existsSync(rawSrc)) continue;

      const srcResolved = path.resolve(rawSrc);
      const st = fs.statSync(srcResolved);
      const isDir = st.isDirectory();
      const targetResolved = path.resolve(targetDir);

      if (isDir) {
        const cmpSrc = normalizeCmp(srcResolved);
        const cmpTarget = normalizeCmp(targetResolved);
        if (cmpTarget === cmpSrc || cmpTarget.startsWith(cmpSrc + path.sep)) {
          throw new Error('원본 폴더를 자기 자신의 하위 폴더로 복사/이동할 수 없습니다.');
        }
      }

      const defaultDest = path.join(targetResolved, path.basename(srcResolved));
      const sameLocation = normalizeCmp(srcResolved) === normalizeCmp(defaultDest);

      let finalRootDest = defaultDest;
      if (fs.existsSync(defaultDest)) {
        if (policy === 'skip' || (policy === 'overwrite' && sameLocation)) {
          continue;
        } else if (policy === 'rename') {
          finalRootDest = generateNonConflictingPathSync(defaultDest, isDir);
        }
      }

      if (isDir) {
        const filesOut = [];
        const emptyDirsOut = [];
        walkDirCollect(srcResolved, finalRootDest, filesOut, emptyDirsOut);
        const dirBytes = filesOut.reduce((sum, f) => sum + f.size, 0);
        totalFiles += Math.max(1, filesOut.length);
        totalBytes += dirBytes;
        rootPlans.push({
          isDir: true,
          src: srcResolved,
          dest: finalRootDest,
          files: filesOut,
          emptyDirs: emptyDirsOut,
          dirBytes
        });
      } else {
        totalFiles += 1;
        totalBytes += st.size;
        rootPlans.push({
          isDir: false,
          src: srcResolved,
          dest: finalRootDest,
          size: st.size
        });
      }
    }

    let completedFiles = 0;
    let copiedBytes = 0;
    const movedPairs = [];
    const copiedPairs = [];
    const startedAt = Date.now();
    let lastEmitAt = 0;
    let smoothedSpeed = 0;
    let lastSampleAt = startedAt;
    let lastSampleBytes = 0;

    const emitProgress = (status, currentFileName, force = false, errorMsg) => {
      const now = Date.now();
      if (!force && now - lastEmitAt < 140) return;
      const dt = (now - lastSampleAt) / 1000;
      if (dt >= 0.12) {
        const instSpeed = (copiedBytes - lastSampleBytes) / dt;
        smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.7 + instSpeed * 0.3 : instSpeed;
        lastSampleAt = now;
        lastSampleBytes = copiedBytes;
      }
      const overallDt = Math.max(0.1, (now - startedAt) / 1000);
      const effectiveSpeed = smoothedSpeed > 0 ? smoothedSpeed : copiedBytes / overallDt;
      const remainingBytes = Math.max(0, totalBytes - copiedBytes);
      const etaSeconds =
        status === 'running' && effectiveSpeed > 1024
          ? Math.max(0, Math.ceil(remainingBytes / effectiveSpeed))
          : status === 'running'
            ? null
            : 0;
      const percent =
        totalBytes > 0
          ? Math.min(100, Math.round((copiedBytes / totalBytes) * 100))
          : totalFiles > 0
            ? Math.min(100, Math.round((completedFiles / totalFiles) * 100))
            : 100;

      lastEmitAt = now;
      parentPort.postMessage({
        type: 'progress',
        payload: {
          id: jobId,
          action,
          status,
          targetDir,
          currentFileName: currentFileName || '',
          completedFiles,
          totalFiles,
          copiedBytes,
          totalBytes,
          percent: status === 'completed' ? 100 : percent,
          bytesPerSec: Math.round(effectiveSpeed),
          etaSeconds,
          ...(errorMsg ? { error: errorMsg } : {}),
          ...(status !== 'running' ? { movedPairs, copiedPairs } : {})
        }
      });
    };

    emitProgress('running', rootPlans[0] ? path.basename(rootPlans[0].src) : '', true);

    let cancelledFlag = isCancelled();

    for (const plan of rootPlans) {
      if (isCancelled()) {
        cancelledFlag = true;
        break;
      }
      const rootName = path.basename(plan.src);

      if (!plan.isDir) {
        emitProgress('running', rootName, true);
        if (policy === 'overwrite' && fs.existsSync(plan.dest)) {
          try { fs.unlinkSync(plan.dest); } catch {}
        }

        if (action === 'move') {
          let movedViaRename = false;
          try {
            fs.renameSync(plan.src, plan.dest);
            movedViaRename = true;
          } catch (err) {
            if (!(err && (err.code === 'EXDEV' || err.code === 'EPERM' || err.code === 'EBUSY'))) {
              throw err;
            }
          }

          if (movedViaRename) {
            copiedBytes += plan.size;
            completedFiles += 1;
            movedPairs.push({ sourcePath: plan.src, destinationPath: plan.dest });
            emitProgress('running', rootName);
            continue;
          }

          const res = copyFileChunked(plan.src, plan.dest, plan.size, (delta) => {
            copiedBytes += delta;
            emitProgress('running', rootName);
          });
          if (res.cancelled) {
            cancelledFlag = true;
            break;
          }
          unlinkWithRetry(plan.src);
          completedFiles += 1;
          movedPairs.push({ sourcePath: plan.src, destinationPath: plan.dest });
          emitProgress('running', rootName);
        } else {
          const res = copyFileChunked(plan.src, plan.dest, plan.size, (delta) => {
            copiedBytes += delta;
            emitProgress('running', rootName);
          });
          if (res.cancelled) {
            cancelledFlag = true;
            break;
          }
          completedFiles += 1;
          copiedPairs.push({ sourcePath: plan.src, destinationPath: plan.dest });
          emitProgress('running', rootName);
        }
      } else {
        // Directory copy or move
        emitProgress('running', rootName, true);
        if (action === 'move' && (!fs.existsSync(plan.dest) || policy === 'rename')) {
          let movedDirViaRename = false;
          try {
            fs.renameSync(plan.src, plan.dest);
            movedDirViaRename = true;
          } catch (err) {
            if (!(err && (err.code === 'EXDEV' || err.code === 'EPERM' || err.code === 'EBUSY'))) {
              throw err;
            }
          }
          if (movedDirViaRename) {
            copiedBytes += plan.dirBytes;
            completedFiles += Math.max(1, plan.files.length);
            movedPairs.push({ sourcePath: plan.src, destinationPath: plan.dest });
            emitProgress('running', rootName);
            continue;
          }
        }

        if (!fs.existsSync(plan.dest)) {
          fs.mkdirSync(plan.dest, { recursive: true });
        }
        for (const d of plan.emptyDirs) {
          if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
        }

        let dirAllDone = true;
        for (const f of plan.files) {
          if (isCancelled()) {
            cancelledFlag = true;
            dirAllDone = false;
            break;
          }
          const fName = path.basename(f.src);
          emitProgress('running', fName);
          if (policy === 'overwrite' && fs.existsSync(f.dest)) {
            try { fs.unlinkSync(f.dest); } catch {}
          }
          const res = copyFileChunked(f.src, f.dest, f.size, (delta) => {
            copiedBytes += delta;
            emitProgress('running', fName);
          });
          if (res.cancelled) {
            cancelledFlag = true;
            dirAllDone = false;
            break;
          }
          if (action === 'move') {
            unlinkWithRetry(f.src);
          }
          completedFiles += 1;
        }

        if (!dirAllDone) break;

        if (plan.files.length === 0) {
          completedFiles += 1;
        }
        if (action === 'move') {
          try { fs.rmSync(plan.src, { recursive: true, force: true }); } catch {}
          movedPairs.push({ sourcePath: plan.src, destinationPath: plan.dest });
        } else {
          copiedPairs.push({ sourcePath: plan.src, destinationPath: plan.dest });
        }
        emitProgress('running', rootName);
      }
    }

    if (cancelledFlag || isCancelled()) {
      emitProgress('cancelled', '', true);
    } else {
      emitProgress('completed', '', true);
    }
  } catch (err) {
    parentPort.postMessage({
      type: 'progress',
      payload: {
        id: jobId,
        action,
        status: 'error',
        targetDir,
        currentFileName: '',
        completedFiles: 0,
        totalFiles: sourcePaths.length,
        copiedBytes: 0,
        totalBytes: 0,
        percent: 0,
        bytesPerSec: 0,
        etaSeconds: null,
        error: err && err.message ? err.message : String(err)
      }
    });
  }
})();
`;

export class TransferManager extends EventEmitter {
  private activeJobId: string | null = null
  private activeWorker: Worker | null = null
  private cancelArr: Int32Array | null = null
  private activeProgress: TransferProgress | null = null

  public getActiveTransfer(): TransferProgress | null {
    return this.activeProgress
  }

  public cancelTransfer(jobId?: string): boolean {
    if (!this.activeJobId || !this.cancelArr) return false
    if (jobId && jobId !== this.activeJobId) return false
    Atomics.store(this.cancelArr, 0, 1)
    return true
  }

  public async startTransfer(
    req: StartTransferRequest,
    onProgress?: (progress: TransferProgress) => void
  ): Promise<TransferProgress> {
    if (this.activeWorker) {
      throw new Error('이미 다른 파일 복사/이동 작업이 진행 중입니다.')
    }

    const jobId = `xfer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const cancelBuffer = new SharedArrayBuffer(4)
    const cancelArr = new Int32Array(cancelBuffer)
    this.activeJobId = jobId
    this.cancelArr = cancelArr

    const initial: TransferProgress = {
      id: jobId,
      action: req.action,
      status: 'running',
      targetDir: req.targetDir,
      currentFileName: req.sourcePaths[0] ? path.basename(req.sourcePaths[0]) : '',
      completedFiles: 0,
      totalFiles: req.sourcePaths.length,
      copiedBytes: 0,
      totalBytes: 0,
      percent: 0,
      bytesPerSec: 0,
      etaSeconds: null
    }
    this.activeProgress = initial
    onProgress?.(initial)
    this.emit('progress', initial)

    return await new Promise<TransferProgress>((resolve) => {
      const worker = new Worker(TRANSFER_WORKER_SCRIPT, {
        eval: true,
        workerData: {
          jobId,
          action: req.action,
          sourcePaths: req.sourcePaths,
          targetDir: req.targetDir,
          resolution: req.resolution || 'rename',
          cancelBuffer
        }
      })
      this.activeWorker = worker

      let finalPayload: TransferProgress = initial
      let settled = false

      const finalize = (payload: TransferProgress) => {
        if (settled) return
        settled = true
        this.activeWorker = null
        this.activeJobId = null
        this.cancelArr = null
        this.activeProgress = payload.status === 'running' ? payload : null

        const movedPairs = payload.movedPairs || []
        const copiedPairs = payload.copiedPairs || []

        for (const pair of movedPairs) {
          storeService.pushUndoAction({
            id: `move-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: 'move',
            sourcePath: pair.sourcePath,
            destinationPath: pair.destinationPath,
            timestamp: Date.now()
          })
        }
        for (const pair of copiedPairs) {
          storeService.pushUndoAction({
            id: `copy-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: 'copy',
            sourcePath: pair.sourcePath,
            destinationPath: pair.destinationPath,
            timestamp: Date.now()
          })
        }

        if (movedPairs.length > 0) {
          tagDbService.handleBatchFilePathsChanged(
            movedPairs.map((p) => ({
              oldPath: p.sourcePath,
              newPath: p.destinationPath
            }))
          )
        }

        onProgress?.(payload)
        this.emit('progress', payload)
        resolve(payload)
      }

      worker.on('message', (msg: { type: string; payload: TransferProgress }) => {
        if (!msg || msg.type !== 'progress') return
        const payload = msg.payload
        finalPayload = payload
        if (payload.status === 'running') {
          this.activeProgress = payload
          onProgress?.(payload)
          this.emit('progress', payload)
        } else {
          finalize(payload)
        }
      })

      worker.on('error', (err) => {
        finalize({
          ...finalPayload,
          status: 'error',
          error: err.message || 'Transfer worker failed'
        })
      })

      worker.on('exit', (code) => {
        if (!settled) {
          finalize({
            ...finalPayload,
            status: code === 0 ? 'completed' : 'error',
            ...(code !== 0 ? { error: `Transfer worker exited with code ${code}` } : {})
          })
        }
      })
    })
  }
}

export const transferManager = new TransferManager()
