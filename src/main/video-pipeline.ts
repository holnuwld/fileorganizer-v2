import { ChildProcess, execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { ColorStandard, VideoDecodeMode, VideoProbeInfo } from '../preload/types'

const execFileAsync = promisify(execFile)
const nodeRequire =
  typeof require === 'function'
    ? require
    : createRequire(pathToFileURL(`${process.cwd()}/package.json`).href)

const LEGACY_SW_CODECS = new Set([
  'mpeg4',
  'mp4v',
  'xvid',
  'divx',
  'msmpeg4',
  'msmpeg4v1',
  'msmpeg4v2',
  'msmpeg4v3',
  'wmv1',
  'wmv2',
  'flv1',
  'h263',
  'theora'
])

export type RawProbeInput = {
  codecName?: string
  pixelFormat?: string
  colorSpace?: string
  colorPrimaries?: string
  colorTransfer?: string
  colorRange?: string
  width?: number
  height?: number
  fps?: number
  durationSec?: number
  hasAudio?: boolean
  audioCodec?: string
  hasInvalidTimestamps?: boolean
}

function normalizeTag(value?: string): string {
  return (value || '').trim().toLowerCase()
}

function isMissingOrReservedColor(value: string): boolean {
  return !value || value === 'unknown' || value === 'reserved' || value === 'undef'
}

/**
 * Classify probed stream metadata into HW direct vs SW FFmpeg decode mode,
 * colorspace normalization target, and timestamp-repair requirements.
 */
export function classifyVideoProbe(
  raw: RawProbeInput
): Omit<VideoProbeInfo, 'filePath' | 'streamUrl'> {
  const codecName = normalizeTag(raw.codecName)
  const pixelFormat = normalizeTag(raw.pixelFormat)
  const colorSpace = normalizeTag(raw.colorSpace)
  const colorPrimaries = normalizeTag(raw.colorPrimaries)
  const colorTransfer = normalizeTag(raw.colorTransfer)
  const colorRange = normalizeTag(raw.colorRange) || 'unknown'
  const width = Number.isFinite(raw.width) ? Math.max(0, Number(raw.width)) : 0
  const height = Number.isFinite(raw.height) ? Math.max(0, Number(raw.height)) : 0
  const fps = Number.isFinite(raw.fps) ? Number(raw.fps) : 0
  const durationSec = Number.isFinite(raw.durationSec) ? Math.max(0, Number(raw.durationSec)) : 0
  const hasAudio = Boolean(raw.hasAudio)
  const audioCodec = raw.audioCodec ? normalizeTag(raw.audioCodec) : undefined

  const isGbrOrRgb =
    colorSpace.startsWith('gbr') ||
    pixelFormat.startsWith('gbr') ||
    pixelFormat.startsWith('rgb') ||
    pixelFormat.startsWith('bgr')

  const isLegacyCodec =
    LEGACY_SW_CODECS.has(codecName) ||
    codecName.includes('mpeg4') ||
    codecName.includes('mp4v')

  const hasBrokenTiming =
    Boolean(raw.hasInvalidTimestamps) || (fps > 0 && fps > 240) || (width > 0 && fps <= 0)

  const isUnassignedColor =
    isMissingOrReservedColor(colorSpace) ||
    isMissingOrReservedColor(colorPrimaries) ||
    isMissingOrReservedColor(colorTransfer)

  let targetColorStandard: ColorStandard =
    width >= 1280 || height >= 720 ? 'bt709' : 'bt601'

  if (colorSpace === 'bt709' || colorPrimaries === 'bt709') {
    targetColorStandard = 'bt709'
  } else if (
    colorSpace === 'smpte170m' ||
    colorSpace === 'bt470bg' ||
    colorPrimaries === 'smpte170m' ||
    colorPrimaries === 'bt470bg'
  ) {
    targetColorStandard = 'bt601'
  } else if (colorTransfer === 'iec61966-2-1') {
    targetColorStandard = 'srgb'
  }

  const needsColorCorrection = isGbrOrRgb || isUnassignedColor
  const needsTimestampRepair = isLegacyCodec || hasBrokenTiming

  let recommendedMode: VideoDecodeMode = 'hw-direct'
  let reason = '표준 코덱/픽셀 포맷 — GPU 하드웨어 디코딩 유지'

  if (isGbrOrRgb) {
    recommendedMode = 'sw-ffmpeg'
    reason = `특수 색공간(${colorSpace || pixelFormat}) — SW 멀티스레드 디코딩 + 색역 보정`
  } else if (isLegacyCodec || hasBrokenTiming) {
    recommendedMode = 'sw-ffmpeg'
    reason = `구형 코덱(${codecName || 'unknown'}) 또는 타임스탬프 손상 — SW FFmpeg(+genpts+igndts) 복구 재생`
  } else if (needsColorCorrection) {
    reason = '표준 H.264 HW 디코딩 + GPU 셰이더 색역(BT.709/BT.601) 보정'
  }

  return {
    codecName: codecName || 'unknown',
    pixelFormat: pixelFormat || 'unknown',
    colorSpace: colorSpace || 'unknown',
    colorPrimaries: colorPrimaries || 'unknown',
    colorTransfer: colorTransfer || 'unknown',
    colorRange,
    width,
    height,
    fps,
    durationSec,
    hasAudio,
    ...(audioCodec ? { audioCodec } : {}),
    recommendedMode,
    reason,
    targetColorStandard,
    needsColorCorrection,
    needsTimestampRepair
  }
}

function parseFrameRate(rateStr?: string): number {
  if (!rateStr) return 0
  const trimmed = rateStr.trim()
  if (!trimmed || trimmed === '0/0') return 0
  if (trimmed.includes('/')) {
    const [numStr, denStr] = trimmed.split('/')
    const num = Number(numStr)
    const den = Number(denStr)
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return num / den
    }
    return 0
  }
  const n = Number(trimmed)
  return Number.isFinite(n) ? n : 0
}

function resolveBinaryFromPackage(pkgName: 'ffmpeg-static' | 'ffprobe-static'): string | null {
  try {
    const mod = nodeRequire(pkgName)
    let rawPath: string | null = null
    if (typeof mod === 'string') {
      rawPath = mod
    } else if (mod && typeof mod.path === 'string') {
      rawPath = mod.path
    }
    if (!rawPath) return null

    // When packaged inside Electron ASAR, binaries live under app.asar.unpacked
    const unpackedPath = rawPath.includes('app.asar')
      ? rawPath.replace(/app\.asar([\\/])/g, 'app.asar.unpacked$1')
      : rawPath

    if (fs.existsSync(unpackedPath)) return unpackedPath
    if (fs.existsSync(rawPath)) return rawPath
    return unpackedPath
  } catch {
    return null
  }
}

type ProbeCacheEntry = {
  cacheKey: string
  info: VideoProbeInfo
}

type FfprobeStream = {
  codec_type?: string
  codec_name?: string
  pix_fmt?: string
  color_space?: string
  color_primaries?: string
  color_transfer?: string
  color_range?: string
  width?: number
  height?: number
  avg_frame_rate?: string
  r_frame_rate?: string
  duration?: string
  start_time?: string
  nb_frames?: string
}

type FfprobeJson = {
  streams?: FfprobeStream[]
  format?: {
    duration?: string
    start_time?: string
  }
}

/**
 * Hybrid video pipeline service backed by ffprobe inspection and an on-demand
 * local HTTP FFmpeg remux/transcode stream server for non-standard or damaged videos.
 */
export class VideoPipelineService {
  private server: http.Server | null = null
  private port: number = 0
  private activeProcesses = new Set<ChildProcess>()
  private probeCache = new Map<string, ProbeCacheEntry>()
  private readonly maxCacheEntries = 128
  private thumbStripCache = new Map<
    string,
    { buf: Buffer; cols: number; rows: number; count: number; cellW: number; cellH: number }
  >()
  private readonly maxStripCacheEntries = 24
  private ffmpegPath: string | null = null
  private ffprobePath: string | null = null

  public getFfmpegPath(): string | null {
    if (!this.ffmpegPath) {
      this.ffmpegPath = resolveBinaryFromPackage('ffmpeg-static')
    }
    return this.ffmpegPath
  }

  public getFfprobePath(): string | null {
    if (!this.ffprobePath) {
      this.ffprobePath = resolveBinaryFromPackage('ffprobe-static')
    }
    return this.ffprobePath
  }

  public async startServer(): Promise<number> {
    if (this.server && this.port > 0) {
      return this.port
    }

    return new Promise<number>((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this.handleStreamRequest(req, res)
      })

      server.on('error', (err) => {
        reject(err)
      })

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        if (addr && typeof addr === 'object') {
          this.port = addr.port
          this.server = server
          resolve(this.port)
        } else {
          reject(new Error('Failed to bind video pipeline HTTP server'))
        }
      })
    })
  }

  public stopServer(): void {
    for (const child of Array.from(this.activeProcesses)) {
      try {
        child.kill('SIGKILL')
      } catch {
        // ignore cleanup error
      }
      this.activeProcesses.delete(child)
    }

    if (this.server) {
      try {
        this.server.close()
      } catch {
        // ignore close error
      }
      this.server = null
      this.port = 0
    }
  }

  public getStreamUrl(
    filePath: string,
    options?: {
      startSec?: number
      colorStandard?: ColorStandard
      repairTimestamps?: boolean
      gbrSource?: boolean
      hasAudio?: boolean
      fps?: number
      format?: 'mp4' | 'webm'
    }
  ): string {
    if (!this.port) return ''
    const params = new URLSearchParams()
    params.set('path', filePath)
    if (options?.startSec && options.startSec > 0) {
      params.set('start', options.startSec.toFixed(3))
    }
    if (options?.colorStandard) {
      params.set('cs', options.colorStandard)
    }
    params.set('repair', options?.repairTimestamps === false ? '0' : '1')
    if (options?.gbrSource) {
      params.set('gbr', '1')
    }
    if (options?.hasAudio === false) {
      params.set('audio', '0')
    }
    if (options?.fps && Number.isFinite(options.fps) && options.fps > 0) {
      params.set('fps', options.fps.toFixed(3))
    }
    if (options?.format) {
      params.set('fmt', options.format)
    }
    return `http://127.0.0.1:${this.port}/stream?${params.toString()}`
  }

  public async probeVideo(filePath: string): Promise<VideoProbeInfo> {
    if (!this.server || !this.port) {
      try {
        await this.startServer()
      } catch {
        // continue without stream server if unavailable
      }
    }

    let statKey = filePath
    try {
      const st = await fs.promises.stat(filePath)
      statKey = `${filePath}:${st.size}:${st.mtimeMs}`
    } catch {
      // ignore stat failure
    }

    const cached = this.probeCache.get(filePath)
    if (cached && cached.cacheKey === statKey) {
      // Refresh LRU ordering
      this.probeCache.delete(filePath)
      this.probeCache.set(filePath, cached)
      return cached.info
    }

    const ffprobe = this.getFfprobePath()
    let classification = classifyVideoProbe({})

    if (ffprobe && fs.existsSync(ffprobe) && fs.existsSync(filePath)) {
      try {
        const { stdout } = await execFileAsync(
          ffprobe,
          ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
          { timeout: 10000, maxBuffer: 4 * 1024 * 1024 }
        )
        const parsed = JSON.parse(stdout || '{}') as FfprobeJson
        const streams = Array.isArray(parsed.streams) ? parsed.streams : []
        const videoStream = streams.find((s) => s.codec_type === 'video')
        const audioStream = streams.find((s) => s.codec_type === 'audio')

        const avgFps = parseFrameRate(videoStream?.avg_frame_rate)
        const rFps = parseFrameRate(videoStream?.r_frame_rate)
        const fps = avgFps > 0 ? avgFps : rFps
        const durationSec = Number(videoStream?.duration || parsed.format?.duration || 0) || 0

        const hasWeirdFps = avgFps <= 0 || avgFps > 240 || (rFps > 0 && rFps > 240 && avgFps > 120)
        classification = classifyVideoProbe({
          codecName: videoStream?.codec_name,
          pixelFormat: videoStream?.pix_fmt,
          colorSpace: videoStream?.color_space,
          colorPrimaries: videoStream?.color_primaries,
          colorTransfer: videoStream?.color_transfer,
          colorRange: videoStream?.color_range,
          width: videoStream?.width,
          height: videoStream?.height,
          fps,
          durationSec,
          hasAudio: Boolean(audioStream),
          audioCodec: audioStream?.codec_name,
          hasInvalidTimestamps: hasWeirdFps
        })
      } catch (err) {
        console.warn('[video-pipeline] ffprobe failed, falling back to safe defaults:', err)
      }
    }

    const isGbr =
      classification.colorSpace.startsWith('gbr') ||
      classification.pixelFormat.startsWith('gbr') ||
      classification.pixelFormat.startsWith('rgb') ||
      classification.pixelFormat.startsWith('bgr')

    const info: VideoProbeInfo = {
      filePath,
      ...classification,
      streamUrl: this.getStreamUrl(filePath, {
        colorStandard: classification.targetColorStandard,
        repairTimestamps: classification.needsTimestampRepair || classification.recommendedMode === 'sw-ffmpeg',
        gbrSource: isGbr,
        hasAudio: classification.hasAudio,
        fps: classification.fps
      })
    }

    if (this.probeCache.size >= this.maxCacheEntries) {
      const oldestKey = this.probeCache.keys().next().value
      if (oldestKey !== undefined) {
        this.probeCache.delete(oldestKey)
      }
    }
    this.probeCache.set(filePath, { cacheKey: statKey, info })

    return info
  }

  private runThumbExtract(
    ffmpeg: string,
    filePath: string,
    seekSec: number,
    req: http.IncomingMessage,
    onDone: (buf: Buffer | null, timedOut: boolean) => void
  ): void {
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-noaccurate_seek',
      '-probesize',
      '65536',
      '-analyzeduration',
      '100000',
      '-ss',
      seekSec.toFixed(3),
      '-i',
      filePath,
      '-frames:v',
      '1',
      '-vf',
      'scale=200:120:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=fast_bilinear,format=yuvj420p',
      '-strict',
      '-1',
      '-q:v',
      '6',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      'pipe:1'
    ]

    const child = spawn(ffmpeg, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.activeProcesses.add(child)

    let finished = false
    const chunks: Buffer[] = []
    child.stdout.on('data', (c: Buffer) => {
      chunks.push(c)
    })

    const finish = (buf: Buffer | null, timedOut: boolean): void => {
      if (finished) return
      finished = true
      clearTimeout(timeout)
      req.off('close', onReqClose)
      this.activeProcesses.delete(child)
      onDone(buf, timedOut)
    }

    const onReqClose = (): void => {
      if (this.activeProcesses.has(child)) {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
      finish(null, false)
    }

    const timeout = setTimeout(() => {
      if (this.activeProcesses.has(child)) {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
      finish(null, true)
    }, 4500)

    req.on('close', onReqClose)

    child.on('close', () => {
      finish(Buffer.concat(chunks), false)
    })

    child.on('error', (err) => {
      console.error('[video-pipeline] thumb ffmpeg error:', err)
      finish(null, false)
    })
  }

  private handleThumbRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    reqUrl: URL
  ): void {
    const filePath = reqUrl.searchParams.get('path') || ''
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404)
      res.end('File not found')
      return
    }

    const ffmpeg = this.getFfmpegPath()
    if (!ffmpeg || !fs.existsSync(ffmpeg)) {
      res.writeHead(500)
      res.end('FFmpeg binary not available')
      return
    }

    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=120',
        'Access-Control-Allow-Origin': '*'
      })
      res.end()
      return
    }

    const rawT = Number(reqUrl.searchParams.get('t') || '0')
    const startSec = Number.isFinite(rawT) && rawT > 0 ? rawT : 0

    const sendResponse = (buf: Buffer | null, timedOut: boolean): void => {
      if (req.destroyed || res.writableEnded) return
      if (timedOut) {
        if (!res.headersSent) res.writeHead(504)
        res.end()
        return
      }
      if (!res.headersSent) {
        if (buf && buf.length > 0) {
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Content-Length': String(buf.length),
            'Cache-Control': 'private, max-age=120',
            'Access-Control-Allow-Origin': '*'
          })
          res.end(buf)
        } else {
          res.writeHead(500)
          res.end('Thumbnail capture failed')
        }
      } else if (!res.writableEnded) {
        res.end()
      }
    }

    this.runThumbExtract(ffmpeg, filePath, startSec, req, (buf, timedOut) => {
      if (!timedOut && (!buf || buf.length === 0) && startSec > 0 && !req.destroyed && !res.headersSent) {
        this.runThumbExtract(ffmpeg, filePath, 0, req, sendResponse)
        return
      }
      sendResponse(buf, timedOut)
    })
  }

  private handleThumbStripRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    reqUrl: URL
  ): void {
    const filePath = reqUrl.searchParams.get('path') || ''
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404)
      res.end('File not found')
      return
    }

    const ffmpeg = this.getFfmpegPath()
    if (!ffmpeg || !fs.existsSync(ffmpeg)) {
      res.writeHead(500)
      res.end('FFmpeg binary not available')
      return
    }

    const rawCount = Math.round(Number(reqUrl.searchParams.get('count') || '24'))
    const count = Number.isFinite(rawCount) ? Math.max(4, Math.min(36, rawCount)) : 24
    const cols = Math.min(6, count)
    const rows = Math.ceil(count / cols)
    const cellW = 160
    const cellH = 90

    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=300',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers':
          'X-Strip-Cols, X-Strip-Rows, X-Strip-Count, X-Strip-Cell-W, X-Strip-Cell-H',
        'X-Strip-Cols': String(cols),
        'X-Strip-Rows': String(rows),
        'X-Strip-Count': String(count),
        'X-Strip-Cell-W': String(cellW),
        'X-Strip-Cell-H': String(cellH)
      })
      res.end()
      return
    }

    let statKey = filePath
    try {
      const st = fs.statSync(filePath)
      statKey = `${filePath}:${st.size}:${st.mtimeMs}:${count}`
    } catch {
      statKey = `${filePath}:${count}`
    }

    const cached = this.thumbStripCache.get(statKey)
    if (cached) {
      this.thumbStripCache.delete(statKey)
      this.thumbStripCache.set(statKey, cached)
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(cached.buf.length),
        'Cache-Control': 'private, max-age=300',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers':
          'X-Strip-Cols, X-Strip-Rows, X-Strip-Count, X-Strip-Cell-W, X-Strip-Cell-H',
        'X-Strip-Cols': String(cached.cols),
        'X-Strip-Rows': String(cached.rows),
        'X-Strip-Count': String(cached.count),
        'X-Strip-Cell-W': String(cached.cellW),
        'X-Strip-Cell-H': String(cached.cellH)
      })
      res.end(cached.buf)
      return
    }

    const rawDur = Number(reqUrl.searchParams.get('duration') || '0')
    const cachedProbeDur = this.probeCache.get(filePath)?.info?.durationSec || 0
    const dur =
      Number.isFinite(rawDur) && rawDur > 0
        ? rawDur
        : cachedProbeDur > 0
          ? cachedProbeDur
          : 10

    const args: string[] = ['-hide_banner', '-loglevel', 'error']
    const filterParts: string[] = []
    const concatIns: string[] = []
    const maxSeek = Math.max(0, dur - 0.15)
    for (let i = 0; i < count; i++) {
      const t = Math.max(0, Math.min(maxSeek, ((i + 0.5) / count) * dur))
      args.push(
        '-noaccurate_seek',
        '-probesize',
        '65536',
        '-analyzeduration',
        '100000',
        '-ss',
        t.toFixed(3),
        '-i',
        filePath
      )
      filterParts.push(
        `[${i}:v]trim=end_frame=1,setpts=PTS-STARTPTS,scale=${cellW}:${cellH}:force_original_aspect_ratio=decrease:flags=fast_bilinear,pad=${cellW}:${cellH}:(ow-iw)/2:(oh-ih)/2:black[v${i}]`
      )
      concatIns.push(`[v${i}]`)
    }
    const filterComplex = `${filterParts.join(';')};${concatIns.join('')}concat=n=${count}:v=1:a=0,tile=${cols}x${rows},format=yuvj420p[out]`
    args.push(
      '-filter_complex',
      filterComplex,
      '-map',
      '[out]',
      '-frames:v',
      '1',
      '-strict',
      '-1',
      '-q:v',
      '6',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      'pipe:1'
    )

    const child = spawn(ffmpeg, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.activeProcesses.add(child)

    let finished = false
    const chunks: Buffer[] = []
    child.stdout.on('data', (c: Buffer) => {
      chunks.push(c)
    })

    const finish = (buf: Buffer | null, timedOut: boolean): void => {
      if (finished) return
      finished = true
      clearTimeout(timeout)
      req.off('close', onReqClose)
      this.activeProcesses.delete(child)
      if (req.destroyed || res.writableEnded) return
      if (timedOut) {
        if (!res.headersSent) res.writeHead(504)
        res.end()
        return
      }
      if (!res.headersSent) {
        if (buf && buf.length > 0) {
          if (this.thumbStripCache.size >= this.maxStripCacheEntries) {
            const oldestKey = this.thumbStripCache.keys().next().value
            if (oldestKey !== undefined) {
              this.thumbStripCache.delete(oldestKey)
            }
          }
          this.thumbStripCache.set(statKey, { buf, cols, rows, count, cellW, cellH })
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Content-Length': String(buf.length),
            'Cache-Control': 'private, max-age=300',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Expose-Headers':
              'X-Strip-Cols, X-Strip-Rows, X-Strip-Count, X-Strip-Cell-W, X-Strip-Cell-H',
            'X-Strip-Cols': String(cols),
            'X-Strip-Rows': String(rows),
            'X-Strip-Count': String(count),
            'X-Strip-Cell-W': String(cellW),
            'X-Strip-Cell-H': String(cellH)
          })
          res.end(buf)
        } else {
          res.writeHead(500)
          res.end('Thumbnail strip generation failed')
        }
      } else if (!res.writableEnded) {
        res.end()
      }
    }

    const onReqClose = (): void => {
      if (this.activeProcesses.has(child)) {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
      finish(null, false)
    }

    const timeout = setTimeout(() => {
      if (this.activeProcesses.has(child)) {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
      finish(null, true)
    }, 15000)

    req.on('close', onReqClose)

    child.on('close', () => {
      finish(Buffer.concat(chunks), false)
    })

    child.on('error', (err) => {
      console.error('[video-pipeline] thumb-strip ffmpeg error:', err)
      finish(null, false)
    })
  }

  private handleStreamRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${this.port || 80}`)
    if (reqUrl.pathname === '/thumb') {
      this.handleThumbRequest(req, res, reqUrl)
      return
    }
    if (reqUrl.pathname === '/thumb-strip') {
      this.handleThumbStripRequest(req, res, reqUrl)
      return
    }
    if (reqUrl.pathname !== '/stream') {
      res.writeHead(404)
      res.end('Not found')
      return
    }

    const filePath = reqUrl.searchParams.get('path') || ''
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404)
      res.end('File not found')
      return
    }

    const ffmpeg = this.getFfmpegPath()
    if (!ffmpeg || !fs.existsSync(ffmpeg)) {
      res.writeHead(500)
      res.end('FFmpeg binary not available')
      return
    }

    const startSec = Number(reqUrl.searchParams.get('start') || '0')
    const cs = (reqUrl.searchParams.get('cs') || 'bt709') as ColorStandard
    const repair = reqUrl.searchParams.get('repair') !== '0'
    const hasAudio = reqUrl.searchParams.get('audio') !== '0'
    const fpsParam = Number(reqUrl.searchParams.get('fps') || '0')
    const fmt = reqUrl.searchParams.get('fmt') === 'webm' ? 'webm' : 'mp4'
    const contentType = fmt === 'webm' ? 'video/webm' : 'video/mp4'

    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      })
      res.end()
      return
    }

    const args: string[] = ['-hide_banner', '-loglevel', 'error']

    if (repair) {
      args.push(
        '-fflags',
        '+genpts+igndts+discardcorrupt',
        '-err_detect',
        'ignore_err',
        '-analyzeduration',
        '10000000',
        '-probesize',
        '10000000'
      )
    }

    if (Number.isFinite(startSec) && startSec > 0.05) {
      args.push('-ss', startSec.toFixed(3))
    }

    args.push('-threads', '0', '-i', filePath)

    // Ensure even dimensions and normalize colorspace to standard YUV420P
    const outMatrix = cs === 'bt601' ? 'smpte170m' : 'bt709'
    const colorTag = outMatrix
    const vf = `scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=${outMatrix}:flags=fast_bilinear,format=yuv420p`

    args.push('-vf', vf)

    // Stabilize broken timestamps with constant frame rate
    if (fpsParam > 0 && fpsParam <= 120) {
      args.push('-fps_mode', 'cfr')
    } else if (repair) {
      args.push('-r', '30', '-fps_mode', 'cfr')
    }
    args.push('-avoid_negative_ts', 'make_zero')

    if (fmt === 'webm') {
      args.push(
        '-c:v',
        'libvpx',
        '-deadline',
        'realtime',
        '-cpu-used',
        '8',
        '-crf',
        '18',
        '-b:v',
        '4M',
        '-pix_fmt',
        'yuv420p'
      )
      if (hasAudio) {
        args.push('-c:a', 'libopus', '-b:a', '128k', '-ac', '2')
      } else {
        args.push('-an')
      }
      args.push('-f', 'webm', 'pipe:1')
      res.writeHead(200, {
        'Content-Type': 'video/webm',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      })
    } else {
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-tune',
        'zerolatency',
        '-crf',
        '20',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '30',
        '-colorspace',
        colorTag,
        '-color_primaries',
        colorTag,
        '-color_trc',
        colorTag,
        '-color_range',
        'tv'
      )
      if (hasAudio) {
        args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2')
      } else {
        args.push('-an')
      }
      args.push(
        '-f',
        'mp4',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        'pipe:1'
      )
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      })
    }

    const child = spawn(ffmpeg, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.activeProcesses.add(child)

    let stderrBuf = ''
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrBuf.length < 2048) {
        stderrBuf += chunk.toString('utf-8')
      }
    })

    child.stdout.pipe(res)

    const cleanup = (): void => {
      if (this.activeProcesses.has(child)) {
        this.activeProcesses.delete(child)
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
    }

    req.on('close', cleanup)
    res.on('close', cleanup)

    child.on('close', (code) => {
      this.activeProcesses.delete(child)
      if (code && code !== 0 && code !== 255 && stderrBuf) {
        console.warn(`[video-pipeline] ffmpeg exited with ${code}: ${stderrBuf.trim()}`)
      }
      if (!res.writableEnded) {
        res.end()
      }
    })

    child.on('error', (err) => {
      this.activeProcesses.delete(child)
      console.error('[video-pipeline] failed to spawn ffmpeg:', err)
      if (!res.headersSent) {
        res.writeHead(500)
      }
      if (!res.writableEnded) {
        res.end()
      }
    })
  }
}

export const videoPipelineService = new VideoPipelineService()
