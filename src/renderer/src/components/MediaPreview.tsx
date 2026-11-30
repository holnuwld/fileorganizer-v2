import React, { useState, useRef, useEffect, useMemo } from 'react'
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
  RotateCw,
  Maximize2,
  Film,
  Image as ImageIcon,
  Clock,
  Sparkles,
  ExternalLink,
  AlertTriangle,
  Bookmark,
  Star,
  Camera,
  Trash2,
  X,
  Cpu,
  Monitor
} from 'lucide-react'
import { useExplorerStore } from '../store/useExplorerStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { useTagStore, normalizePathKey } from '../store/useTagStore'
import { VideoDecodeMode, VideoProbeInfo } from '../types'
import { VideoShaderCanvas } from './VideoShaderCanvas'

function formatDuration(sec: number): string {
  if (isNaN(sec) || sec < 0) return '00:00'
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)

  if (h > 0) {
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
}

export const MediaPreview: React.FC = () => {
  const { selectedFile } = useExplorerStore()
  const { settings, setVideoVolume, toggleMute } = useSettingsStore()
  const {
    tags,
    tagTypes,
    bookmarks,
    selectedBookmark,
    randomPlayEnabled,
    activePlaybackRange,
    setSelectedBookmark,
    addBookmark,
    updateBookmark,
    deleteBookmark,
    clearBookmarksForFile,
    setCustomThumbnail,
    playNextRandom,
    getPreferredBookmarkForFile
  } = useTagStore()

  // Video playback states
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoViewportRef = useRef<HTMLDivElement>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  const [isPlaying, setIsPlaying] = useState<boolean>(false)
  const [currentTime, setCurrentTime] = useState<number>(0)
  const [duration, setDuration] = useState<number>(0)
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false)
  const [hoverSeekInfo, setHoverSeekInfo] = useState<{
    ratio: number
    time: number
    showThumb?: boolean
    barWidth?: number
  } | null>(null)
  const [hoverThumbUrl, setHoverThumbUrl] = useState<string | null>(null)
  const [hoverSprite, setHoverSprite] = useState<{
    url: string
    cols: number
    rows: number
    count: number
    cellW: number
    cellH: number
  } | null>(null)
  const hoverThumbCacheRef = useRef<Map<number, string>>(new Map())
  const hoverVideoRef = useRef<HTMLVideoElement | null>(null)
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverAbortRef = useRef<AbortController | null>(null)
  const spriteAbortRef = useRef<AbortController | null>(null)
  const hoverSpriteUrlRef = useRef<string | null>(null)

  // Bookmark range pending state
  const [pendingRangeStart, setPendingRangeStart] = useState<number | null>(null)
  const pendingRangeStartRef = useRef<number | null>(null)
  const setPendingRange = (val: number | null) => {
    pendingRangeStartRef.current = val
    setPendingRangeStart(val)
  }

  // Guard so random range-end trigger fires at most once per triggerId
  const firedRangeTriggerRef = useRef<number | null>(null)

  // Seek / bookmark indicator banner
  const [seekBanner, setSeekBanner] = useState<{ text: string; id: number } | null>(null)
  const seekBannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showHudBanner = (text: string, ms = 1100) => {
    if (seekBannerTimer.current) clearTimeout(seekBannerTimer.current)
    setSeekBanner({ text, id: Date.now() })
    seekBannerTimer.current = setTimeout(() => {
      setSeekBanner(null)
    }, ms)
  }

  // Codec/Playback error & Hybrid decoding pipeline state
  const [videoError, setVideoError] = useState<string | null>(null)
  const [probeInfo, setProbeInfo] = useState<VideoProbeInfo | null>(null)
  const [isProbing, setIsProbing] = useState<boolean>(false)
  const [activeDecodeMode, setActiveDecodeMode] = useState<VideoDecodeMode>('hw-direct')
  const [swStreamOffsetSec, setSwStreamOffsetSec] = useState<number>(0)
  const [swSeekVersion, setSwSeekVersion] = useState<number>(0)
  const [shaderFailed, setShaderFailed] = useState<boolean>(false)
  const [fallbackTriggered, setFallbackTriggered] = useState<boolean>(false)
  const [scrubPreviewSec, setScrubPreviewSec] = useState<number | null>(null)

  const pendingAutoPlayRef = useRef<boolean>(false)
  const handleShaderFallback = React.useCallback(() => {
    setShaderFailed(true)
  }, [])

  // Photo viewer states
  const [zoomLevel, setZoomLevel] = useState<number>(1)
  const [rotation, setRotation] = useState<number>(0)
  const [imgNaturalSize, setImgNaturalSize] = useState<{ width: number; height: number } | null>(
    null
  )

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags])
  const typeMap = useMemo(() => new Map(tagTypes.map((t) => [t.id, t])), [tagTypes])

  const fileBookmarks = useMemo(() => {
    if (!selectedFile) return []
    return bookmarks[normalizePathKey(selectedFile.path)] || []
  }, [selectedFile, bookmarks])

  // Reset states when selectedFile changes & run ffprobe classification for videos
  useEffect(() => {
    setZoomLevel(1)
    setRotation(0)
    setImgNaturalSize(null)
    setCurrentTime(0)
    setDuration(0)
    setIsPlaying(false)
    setVideoError(null)
    setHoverSeekInfo(null)
    setHoverThumbUrl(null)
    if (hoverSpriteUrlRef.current?.startsWith('blob:')) {
      URL.revokeObjectURL(hoverSpriteUrlRef.current)
    }
    hoverSpriteUrlRef.current = null
    setHoverSprite(null)
    spriteAbortRef.current?.abort()
    spriteAbortRef.current = null
    hoverThumbCacheRef.current.forEach((url) => {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url)
    })
    hoverThumbCacheRef.current.clear()
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    hoverAbortRef.current?.abort()
    hoverAbortRef.current = null
    setPendingRange(null)
    if (selectedFile?.bookmarkId) {
      setSelectedBookmark({ filePath: selectedFile.path, bookmarkId: selectedFile.bookmarkId })
    } else {
      setSelectedBookmark(null)
    }
    setProbeInfo(null)
    setActiveDecodeMode('hw-direct')
    setSwStreamOffsetSec(0)
    setSwSeekVersion(0)
    setShaderFailed(false)
    setFallbackTriggered(false)
    setScrubPreviewSec(null)
    pendingAutoPlayRef.current = false

    if (!selectedFile || selectedFile.type !== 'video') {
      setIsProbing(false)
      return
    }

    const api = typeof window !== 'undefined' ? window.electronAPI : undefined
    if (!api?.probeVideo) {
      setIsProbing(false)
      return
    }

    let cancelled = false
    setIsProbing(true)
    api
      .probeVideo(selectedFile.path)
      .then((info) => {
        if (cancelled) return
        setProbeInfo(info)
        if (info.durationSec > 0) {
          setDuration(info.durationSec)
        }
        setActiveDecodeMode(info.recommendedMode)

        if (info.recommendedMode === 'sw-ffmpeg') {
          const tagState = useTagStore.getState()
          const activeRange = tagState.activePlaybackRange
          if (
            activeRange &&
            normalizePathKey(activeRange.filePath) === normalizePathKey(selectedFile.path)
          ) {
            setSwStreamOffsetSec(activeRange.startTime)
          } else if (
            selectedFile.bookmarkId &&
            selectedFile.bookmarkStartTime !== undefined
          ) {
            setSwStreamOffsetSec(selectedFile.bookmarkStartTime)
          } else if (useSettingsStore.getState().settings.playFromBookmark) {
            const preferredBm = tagState.getPreferredBookmarkForFile(selectedFile.path)
            if (preferredBm) {
              setSwStreamOffsetSec(preferredBm.startTime)
            }
          }
          if (
            useSettingsStore.getState().settings.autoPlayVideo ||
            tagState.randomPlayEnabled
          ) {
            pendingAutoPlayRef.current = true
          }
        }
      })
      .catch((err) => {
        console.warn('[MediaPreview] probeVideo failed:', err)
      })
      .finally(() => {
        if (!cancelled) setIsProbing(false)
      })

    return () => {
      cancelled = true
    }
  }, [selectedFile?.path, setSelectedBookmark])

  const effectiveDuration =
    activeDecodeMode === 'hw-direct' && duration > 0
      ? duration
      : probeInfo?.durationSec && probeInfo.durationSec > 0
        ? probeInfo.durationSec
        : duration
  const effectiveCurrentTime =
    scrubPreviewSec !== null
      ? scrubPreviewSec
      : activeDecodeMode === 'sw-ffmpeg'
        ? swStreamOffsetSec + currentTime
        : currentTime

  const useShaderCanvas = Boolean(
    selectedFile?.type === 'video' &&
      !videoError &&
      !isProbing &&
      !shaderFailed &&
      (probeInfo?.needsColorCorrection || activeDecodeMode === 'sw-ffmpeg')
  )

  // Keep latest values accessible inside event listeners without stale closures
  const playbackStateRef = useRef({
    activeDecodeMode,
    effectiveDuration,
    effectiveCurrentTime,
    swStreamOffsetSec,
    probeInfo
  })
  useEffect(() => {
    playbackStateRef.current = {
      activeDecodeMode,
      effectiveDuration,
      effectiveCurrentTime,
      swStreamOffsetSec,
      probeInfo
    }
  }, [activeDecodeMode, effectiveDuration, effectiveCurrentTime, swStreamOffsetSec, probeInfo])

  // Watchdog: detect stalled HW decoding (FPS drops to 0 / readyState stalls > 1.8s) and switch to SW FFmpeg
  useEffect(() => {
    if (
      !selectedFile ||
      selectedFile.type !== 'video' ||
      activeDecodeMode !== 'hw-direct' ||
      !isPlaying ||
      isScrubbing ||
      Boolean(videoError) ||
      fallbackTriggered ||
      !probeInfo?.streamUrl
    ) {
      return
    }

    let lastTime = videoRef.current?.currentTime ?? 0
    let lastProgressAt = Date.now()

    const timer = setInterval(() => {
      const v = videoRef.current
      if (!v || v.paused || v.ended) {
        lastProgressAt = Date.now()
        lastTime = v?.currentTime ?? 0
        return
      }
      const cur = v.currentTime
      if (Math.abs(cur - lastTime) > 0.01) {
        lastTime = cur
        lastProgressAt = Date.now()
        return
      }

      if (Date.now() - lastProgressAt >= 1800) {
        setFallbackTriggered(true)
        setActiveDecodeMode('sw-ffmpeg')
        setSwStreamOffsetSec(cur)
        setCurrentTime(0)
        pendingAutoPlayRef.current = true
        setSwSeekVersion((s) => s + 1)
        showHudBanner('HW 디코딩 정지 감지 → SW FFmpeg 자동 전환', 1800)
      }
    }, 500)

    return () => clearInterval(timer)
  }, [
    selectedFile,
    activeDecodeMode,
    isPlaying,
    isScrubbing,
    videoError,
    fallbackTriggered,
    probeInfo?.streamUrl
  ])

  // Escape cancels pending bookmark start
  useEffect(() => {
    if (pendingRangeStart === null) return
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingRange(null)
        showHudBanner('북마크 지정 취소', 800)
      }
    }
    window.addEventListener('keydown', handleEsc)
    return () => window.removeEventListener('keydown', handleEsc)
  }, [pendingRangeStart])

  // Smooth 60fps playhead updates while playing so the yellow playhead stays exact over bookmarks
  useEffect(() => {
    if (!isPlaying || isScrubbing || !selectedFile || selectedFile.type !== 'video') return
    let rafId = 0
    const tick = () => {
      if (videoRef.current) {
        setCurrentTime(videoRef.current.currentTime)
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [isPlaying, isScrubbing, selectedFile?.path, selectedFile?.type])

  const getLiveCurrentTime = (): number => {
    const v = videoRef.current
    if (!v) return playbackStateRef.current.effectiveCurrentTime || 0
    const local = Number.isFinite(v.currentTime) ? v.currentTime : 0
    return playbackStateRef.current.activeDecodeMode === 'sw-ffmpeg'
      ? playbackStateRef.current.swStreamOffsetSec + local
      : local
  }

  const seekVideoTo = (targetSec: number, autoPlayAfter = true) => {
    const v = videoRef.current
    if (!v) return
    const dur = playbackStateRef.current.effectiveDuration || v.duration || targetSec
    const clamped = Math.max(0, Math.min(dur > 0 ? dur : targetSec, targetSec))

    if (playbackStateRef.current.activeDecodeMode === 'sw-ffmpeg') {
      const offset = playbackStateRef.current.swStreamOffsetSec
      const localTarget = clamped - offset
      // Fast in-buffer seek if target lies within current stream's seekable range
      if (localTarget >= 0 && v.seekable && v.seekable.length > 0) {
        const seekEnd = v.seekable.end(v.seekable.length - 1)
        if (localTarget <= seekEnd - 0.15) {
          v.currentTime = localTarget
          setCurrentTime(localTarget)
          if (autoPlayAfter && v.paused) {
            v.play()
              .then(() => setIsPlaying(true))
              .catch(() => {})
          }
          return
        }
      }

      pendingAutoPlayRef.current = autoPlayAfter || !v.paused
      setSwStreamOffsetSec(clamped)
      setCurrentTime(0)
      setSwSeekVersion((s) => s + 1)
      return
    }

    v.currentTime = clamped
    setCurrentTime(clamped)
    if (autoPlayAfter && v.paused) {
      v.play()
        .then(() => setIsPlaying(true))
        .catch(() => {})
    }
  }

  // Sync bookmark selection & jump when switching directly between bookmark rows of the same video
  useEffect(() => {
    if (!selectedFile || selectedFile.type !== 'video' || !selectedFile.bookmarkId) return
    setSelectedBookmark({ filePath: selectedFile.path, bookmarkId: selectedFile.bookmarkId })
    const startSec = selectedFile.bookmarkStartTime
    if (startSec === undefined || !videoRef.current) return

    if (playbackStateRef.current.activeDecodeMode === 'hw-direct') {
      if (videoRef.current.readyState >= 1) {
        const dur = playbackStateRef.current.effectiveDuration || videoRef.current.duration || startSec
        const clamped = Math.max(0, Math.min(dur > 0 ? dur : startSec, startSec))
        videoRef.current.currentTime = clamped
        setCurrentTime(clamped)
        showHudBanner(`★ ${formatDuration(clamped)}`, 1100)
      }
    } else if (!isProbing) {
      seekVideoTo(startSec, !videoRef.current.paused || settings.autoPlayVideo)
      showHudBanner(`★ ${formatDuration(startSec)}`, 1100)
    }
  }, [selectedFile?.entryKey, selectedFile?.bookmarkId, selectedFile?.bookmarkStartTime])

  // Handle same-file random bookmark jumps when activePlaybackRange changes
  useEffect(() => {
    if (!activePlaybackRange || !selectedFile || !videoRef.current) return
    if (normalizePathKey(activePlaybackRange.filePath) !== normalizePathKey(selectedFile.path)) {
      return
    }
    firedRangeTriggerRef.current = null
    if (activeDecodeMode === 'sw-ffmpeg') {
      pendingAutoPlayRef.current = true
      setSwStreamOffsetSec(activePlaybackRange.startTime)
      setCurrentTime(0)
      setSwSeekVersion((s) => s + 1)
    } else if (videoRef.current.readyState >= 1) {
      videoRef.current.currentTime = activePlaybackRange.startTime
      setCurrentTime(activePlaybackRange.startTime)
      videoRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => {})
    }
  }, [activePlaybackRange?.triggerId, activeDecodeMode, selectedFile])

  const triggerBookmarkNew = async () => {
    if (!videoRef.current || !selectedFile || selectedFile.type !== 'video') return
    const cur = getLiveCurrentTime()
    setPendingRange(null)
    const created = await addBookmark(selectedFile.path, { startTime: cur })
    if (created) {
      setSelectedBookmark({ filePath: selectedFile.path, bookmarkId: created.id })
    }
    showHudBanner(`새 북마크: ${formatDuration(cur)} (B: 시작 / N: 종료)`, 1400)
  }

  const triggerBookmarkStart = async () => {
    if (!videoRef.current || !selectedFile || selectedFile.type !== 'video') return
    const cur = getLiveCurrentTime()
    const tagState = useTagStore.getState()
    const selBm = tagState.selectedBookmark
    if (selBm && normalizePathKey(selBm.filePath) === normalizePathKey(selectedFile.path)) {
      const bmList = tagState.bookmarks[normalizePathKey(selectedFile.path)] || []
      const existing = bmList.find((b) => b.id === selBm.bookmarkId)
      if (existing) {
        const patch =
          existing.endTime !== undefined && cur > existing.endTime
            ? { startTime: cur, endTime: null }
            : { startTime: cur }
        await updateBookmark(selectedFile.path, existing.id, patch)
        setPendingRange(null)
        showHudBanner(`시작 위치 수정: ${formatDuration(cur)}`, 1200)
        return
      }
    }

    setPendingRange(null)
    const created = await addBookmark(selectedFile.path, { startTime: cur })
    if (created) {
      setSelectedBookmark({ filePath: selectedFile.path, bookmarkId: created.id })
    }
    showHudBanner(`북마크 시작: ${formatDuration(cur)} (N: 종료 / V: 새 북마크)`, 1500)
  }

  const triggerBookmarkEnd = async () => {
    if (!videoRef.current || !selectedFile || selectedFile.type !== 'video') return
    const cur = getLiveCurrentTime()
    const tagState = useTagStore.getState()
    const selBm = tagState.selectedBookmark
    if (selBm && normalizePathKey(selBm.filePath) === normalizePathKey(selectedFile.path)) {
      const bmList = tagState.bookmarks[normalizePathKey(selectedFile.path)] || []
      const existing = bmList.find((b) => b.id === selBm.bookmarkId)
      if (existing) {
        if (cur < existing.startTime) {
          await updateBookmark(selectedFile.path, existing.id, {
            startTime: cur,
            endTime: existing.startTime
          })
          showHudBanner(`구간 북마크: ${formatDuration(cur)} ~ ${formatDuration(existing.startTime)}`, 1400)
        } else {
          await updateBookmark(selectedFile.path, existing.id, { endTime: cur })
          showHudBanner(`구간 북마크: ${formatDuration(existing.startTime)} ~ ${formatDuration(cur)}`, 1400)
        }
        return
      }
    }

    const pending = pendingRangeStartRef.current
    if (pending !== null) {
      const start = Math.min(pending, cur)
      const end = Math.max(pending, cur)
      const created = await addBookmark(selectedFile.path, { startTime: start, endTime: end })
      setPendingRange(null)
      if (created) {
        setSelectedBookmark({ filePath: selectedFile.path, bookmarkId: created.id })
      }
      showHudBanner(`구간 북마크: ${formatDuration(start)} ~ ${formatDuration(end)}`, 1400)
      return
    }

    showHudBanner('먼저 V 또는 B 키로 북마크를 선택/추가하세요', 1200)
  }

  const triggerCaptureThumbnail = async () => {
    if (!videoRef.current || !selectedFile || selectedFile.type !== 'video' || videoError) return
    const video = videoRef.current
    const vw = video.videoWidth
    const vh = video.videoHeight
    if (!vw || !vh) {
      showHudBanner('영상 프레임을 캡처할 수 없습니다', 1100)
      return
    }
    try {
      const scale = Math.min(1, 480 / vw)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(vw * scale))
      canvas.height = Math.max(1, Math.floor(vh * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
      const ok = await setCustomThumbnail(selectedFile.path, dataUrl)
      if (ok) {
        showHudBanner('현재 화면으로 썸네일 교체 완료', 1200)
      }
    } catch (err) {
      console.error('Failed to capture custom thumbnail:', err)
      showHudBanner('썸네일 캡처 실패', 1200)
    }
  }

  // Custom event listener for keyboard router commands
  useEffect(() => {
    const handleMediaCommand = (e: Event) => {
      const customEvent = e as CustomEvent<{
        action: string
        seconds?: number
        frames?: number
        volume?: number
      }>
      const { action, seconds, frames, volume } = customEvent.detail

      if (action === 'volumeFeedback' && typeof volume === 'number') {
        const pct = Math.round(volume * 100)
        showHudBanner(pct <= 0 ? '음소거 (0%)' : `볼륨 ${pct}%`, 850)
        return
      }

      if (!videoRef.current || selectedFile?.type !== 'video') return

      if (action === 'playPause') {
        if (videoRef.current.paused) {
          videoRef.current.play().catch(console.error)
          setIsPlaying(true)
        } else {
          videoRef.current.pause()
          setIsPlaying(false)
        }
      } else if (action === 'seek' && typeof seconds === 'number') {
        const v = videoRef.current
        const baseCur = getLiveCurrentTime()
        const dur = playbackStateRef.current.effectiveDuration || v.duration || 0
        const newTime = Math.max(0, dur > 0 ? Math.min(dur, baseCur + seconds) : baseCur + seconds)
        seekVideoTo(newTime, !v.paused)

        const sign = seconds > 0 ? `+${seconds}s` : `${seconds}s`
        showHudBanner(sign, 850)
      } else if (action === 'seekFrame' && typeof frames === 'number') {
        const v = videoRef.current
        if (!v.paused) {
          v.pause()
          setIsPlaying(false)
        }
        const fps = playbackStateRef.current.probeInfo?.fps
        const frameDur = fps && fps > 0 && fps <= 240 ? 1 / fps : 1 / 30
        const baseCur = getLiveCurrentTime()
        const dur = playbackStateRef.current.effectiveDuration || v.duration || 0
        const delta = frames * frameDur
        const newTime = Math.max(0, dur > 0 ? Math.min(dur, baseCur + delta) : baseCur + delta)
        seekVideoTo(newTime, false)

        const sign = frames > 0 ? `+${frames}f` : `${frames}f`
        showHudBanner(sign, 850)
      } else if (action === 'bookmarkNew') {
        void triggerBookmarkNew()
      } else if (action === 'bookmarkStart') {
        void triggerBookmarkStart()
      } else if (action === 'bookmarkEnd') {
        void triggerBookmarkEnd()
      } else if (action === 'setThumbnail') {
        void triggerCaptureThumbnail()
      }
    }

    window.addEventListener('media-command', handleMediaCommand)
    return () => {
      window.removeEventListener('media-command', handleMediaCommand)
      if (seekBannerTimer.current) clearTimeout(seekBannerTimer.current)
    }
  }, [selectedFile, videoError])

  // Quantize hover seek timestamp into discrete buckets so tiny mouse moves don't abort extraction
  const hoverStep = effectiveDuration > 600 ? 2 : effectiveDuration > 180 ? 1 : 0.5
  const maxThumbSec = effectiveDuration > 0.2 ? effectiveDuration - 0.15 : 0
  const hoverBucket =
    hoverSeekInfo && hoverSeekInfo.showThumb && effectiveDuration > 0
      ? Number(
          (
            Math.round(Math.max(0, Math.min(maxThumbSec, hoverSeekInfo.time)) / hoverStep) *
            hoverStep
          ).toFixed(2)
        )
      : null

  // Revoke any cached blob URLs when component unmounts
  useEffect(() => {
    const cache = hoverThumbCacheRef.current
    return () => {
      spriteAbortRef.current?.abort()
      spriteAbortRef.current = null
      if (hoverSpriteUrlRef.current?.startsWith('blob:')) {
        URL.revokeObjectURL(hoverSpriteUrlRef.current)
      }
      hoverSpriteUrlRef.current = null
      cache.forEach((url) => {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url)
      })
      cache.clear()
    }
  }, [])

  // Prefetch a multi-frame sprite sheet once per video so playbar hover is instantaneous (0ms)
  useEffect(() => {
    spriteAbortRef.current?.abort()
    spriteAbortRef.current = null

    if (
      !selectedFile ||
      selectedFile.type !== 'video' ||
      isProbing ||
      videoError ||
      effectiveDuration <= 0 ||
      !probeInfo?.streamUrl
    ) {
      return
    }

    let cancelled = false
    const ac = new AbortController()
    spriteAbortRef.current = ac

    const count =
      effectiveDuration >= 120
        ? 36
        : effectiveDuration >= 20
          ? 24
          : Math.max(4, Math.min(16, Math.ceil(effectiveDuration * 2)))

    const prefetchSprite = async () => {
      try {
        const origin = new URL(probeInfo.streamUrl!).origin
        const stripUrl = `${origin}/thumb-strip?path=${encodeURIComponent(selectedFile.path)}&duration=${effectiveDuration.toFixed(2)}&count=${count}`
        const resp = await fetch(stripUrl, { signal: ac.signal })
        if (!resp.ok || cancelled) return
        const cols = Number(resp.headers.get('X-Strip-Cols')) || Math.min(6, count)
        const rows = Number(resp.headers.get('X-Strip-Rows')) || Math.ceil(count / cols)
        const resCount = Number(resp.headers.get('X-Strip-Count')) || count
        const cellW = Number(resp.headers.get('X-Strip-Cell-W')) || 160
        const cellH = Number(resp.headers.get('X-Strip-Cell-H')) || 90
        const blob = await resp.blob()
        if (cancelled || blob.size === 0) return
        const objUrl = URL.createObjectURL(blob)
        if (cancelled) {
          URL.revokeObjectURL(objUrl)
          return
        }
        if (hoverSpriteUrlRef.current?.startsWith('blob:')) {
          URL.revokeObjectURL(hoverSpriteUrlRef.current)
        }
        hoverSpriteUrlRef.current = objUrl
        setHoverSprite({ url: objUrl, cols, rows, count: resCount, cellW, cellH })
      } catch {
        // aborted or strip endpoint unavailable; single-frame fallback handles preview
      }
    }

    void prefetchSprite()

    return () => {
      cancelled = true
      ac.abort()
    }
  }, [selectedFile?.path, selectedFile?.type, isProbing, videoError, effectiveDuration, probeInfo?.streamUrl])

  // Timeline & viewport hover thumbnail fallback while sprite sheet is still warming up
  useEffect(() => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    hoverAbortRef.current?.abort()
    hoverAbortRef.current = null

    if (hoverSprite) {
      return
    }

    if (
      hoverBucket === null ||
      !selectedFile ||
      selectedFile.type !== 'video' ||
      videoError ||
      isProbing
    ) {
      setHoverThumbUrl(null)
      return
    }

    const cached = hoverThumbCacheRef.current.get(hoverBucket)
    if (cached) {
      setHoverThumbUrl(cached)
      return
    }

    let cancelled = false
    let activeSeekVideo: HTMLVideoElement | null = null
    let activeOnSeeked: (() => void) | null = null
    let seekTimeout: ReturnType<typeof setTimeout> | null = null

    const cacheThumb = (key: number, url: string) => {
      const cache = hoverThumbCacheRef.current
      if (cache.size >= 90) {
        const firstKey = cache.keys().next().value
        if (firstKey !== undefined) {
          const oldUrl = cache.get(firstKey)
          if (oldUrl?.startsWith('blob:')) URL.revokeObjectURL(oldUrl)
          cache.delete(firstKey)
        }
      }
      cache.set(key, url)
      if (!cancelled) setHoverThumbUrl(url)
    }

    const fetchViaFfmpegThumb = async () => {
      if (!probeInfo?.streamUrl || cancelled) return
      try {
        const origin = new URL(probeInfo.streamUrl).origin
        const thumbApiUrl = `${origin}/thumb?path=${encodeURIComponent(selectedFile.path)}&t=${hoverBucket.toFixed(2)}`
        const ac = new AbortController()
        hoverAbortRef.current = ac
        const resp = await fetch(thumbApiUrl, { signal: ac.signal })
        if (!resp.ok || cancelled) return
        const blob = await resp.blob()
        if (cancelled || blob.size === 0) return
        const objUrl = URL.createObjectURL(blob)
        cacheThumb(hoverBucket, objUrl)
      } catch {
        // aborted or unavailable
      }
    }

    const drawFromHoverVideo = (hv: HTMLVideoElement): boolean => {
      if (hv.readyState < 2 || hv.videoWidth <= 0 || hv.videoHeight <= 0) return false
      try {
        const vw = hv.videoWidth
        const vh = hv.videoHeight
        const scale = Math.min(200 / vw, 120 / vh)
        const w = Math.max(2, Math.round(vw * scale))
        const h = Math.max(2, Math.round(vh * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) return false
        ctx.drawImage(hv, 0, 0, w, h)
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72)
        if (!dataUrl || dataUrl === 'data:,') return false
        cacheThumb(hoverBucket, dataUrl)
        return true
      } catch {
        return false
      }
    }

    hoverTimerRef.current = setTimeout(() => {
      if (cancelled) return
      const hv = hoverVideoRef.current
      if (
        activeDecodeMode === 'hw-direct' &&
        !useShaderCanvas &&
        hv &&
        hv.readyState >= 1 &&
        hv.videoWidth > 0
      ) {
        if (Math.abs(hv.currentTime - hoverBucket) < 0.05) {
          if (drawFromHoverVideo(hv)) return
          void fetchViaFfmpegThumb()
          return
        }

        const cleanupSeek = () => {
          if (seekTimeout) {
            clearTimeout(seekTimeout)
            seekTimeout = null
          }
          if (activeSeekVideo && activeOnSeeked) {
            activeSeekVideo.removeEventListener('seeked', activeOnSeeked)
          }
          activeSeekVideo = null
          activeOnSeeked = null
        }

        const onSeeked = () => {
          cleanupSeek()
          if (cancelled) return
          if (!drawFromHoverVideo(hv)) {
            void fetchViaFfmpegThumb()
          }
        }

        activeSeekVideo = hv
        activeOnSeeked = onSeeked
        hv.addEventListener('seeked', onSeeked, { once: true })
        seekTimeout = setTimeout(() => {
          cleanupSeek()
          if (!cancelled) {
            void fetchViaFfmpegThumb()
          }
        }, 350)

        try {
          if (typeof hv.fastSeek === 'function') {
            hv.fastSeek(hoverBucket)
          } else {
            hv.currentTime = hoverBucket
          }
        } catch {
          cleanupSeek()
          void fetchViaFfmpegThumb()
        }
      } else {
        void fetchViaFfmpegThumb()
      }
    }, 20)

    return () => {
      cancelled = true
      if (hoverTimerRef.current) {
        clearTimeout(hoverTimerRef.current)
        hoverTimerRef.current = null
      }
      if (seekTimeout) {
        clearTimeout(seekTimeout)
        seekTimeout = null
      }
      if (activeSeekVideo && activeOnSeeked) {
        activeSeekVideo.removeEventListener('seeked', activeOnSeeked)
      }
      hoverAbortRef.current?.abort()
      hoverAbortRef.current = null
    }
  }, [
    hoverBucket,
    hoverSprite,
    selectedFile?.path,
    selectedFile?.type,
    activeDecodeMode,
    useShaderCanvas,
    probeInfo?.streamUrl,
    videoError,
    isProbing
  ])

  // Update video volume/mute when store settings change
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = settings.videoVolume
      videoRef.current.muted = settings.videoMuted
    }
  }, [settings.videoVolume, settings.videoMuted])

  // Video events
  const handleTimeUpdate = () => {
    if (!videoRef.current) return
    const localCur = videoRef.current.currentTime
    if (!isScrubbing) {
      setCurrentTime(localCur)
    }

    const absCur =
      activeDecodeMode === 'sw-ffmpeg' ? swStreamOffsetSec + localCur : localCur

    const tagState = useTagStore.getState()
    if (
      tagState.randomPlayEnabled &&
      tagState.randomRangeBookmarksOnly &&
      tagState.activePlaybackRange &&
      selectedFile &&
      normalizePathKey(tagState.activePlaybackRange.filePath) ===
        normalizePathKey(selectedFile.path) &&
      absCur >= tagState.activePlaybackRange.endTime &&
      firedRangeTriggerRef.current !== tagState.activePlaybackRange.triggerId
    ) {
      firedRangeTriggerRef.current = tagState.activePlaybackRange.triggerId
      tagState.playNextRandom()
    }
  }

  const handleLoadedMetadata = () => {
    if (videoRef.current && selectedFile) {
      const rawDur = videoRef.current.duration
      if (Number.isFinite(rawDur) && rawDur > 0) {
        setDuration((prev) => Math.max(prev, rawDur))
      }
      const dur =
        probeInfo?.durationSec && probeInfo.durationSec > 0
          ? probeInfo.durationSec
          : Number.isFinite(rawDur)
            ? rawDur
            : 0
      videoRef.current.volume = settings.videoVolume
      videoRef.current.muted = settings.videoMuted

      const tagState = useTagStore.getState()
      const activeRange = tagState.activePlaybackRange
      if (activeDecodeMode === 'hw-direct') {
        if (
          activeRange &&
          normalizePathKey(activeRange.filePath) === normalizePathKey(selectedFile.path)
        ) {
          firedRangeTriggerRef.current = null
          const targetStart = Math.max(
            0,
            Math.min(dur || activeRange.startTime, activeRange.startTime)
          )
          videoRef.current.currentTime = targetStart
          setCurrentTime(targetStart)
          showHudBanner(
            `랜덤 구간: ${formatDuration(targetStart)}~${formatDuration(activeRange.endTime)}`,
            1400
          )
        } else if (
          selectedFile.bookmarkId &&
          selectedFile.bookmarkStartTime !== undefined
        ) {
          const targetStart = Math.max(
            0,
            Math.min(dur || selectedFile.bookmarkStartTime, selectedFile.bookmarkStartTime)
          )
          videoRef.current.currentTime = targetStart
          setCurrentTime(targetStart)
          showHudBanner(`★ 북마크 (${formatDuration(targetStart)})`, 1400)
        } else if (useSettingsStore.getState().settings.playFromBookmark) {
          const preferredBm = getPreferredBookmarkForFile(selectedFile.path)
          if (preferredBm) {
            const targetStart = Math.max(
              0,
              Math.min(dur || preferredBm.startTime, preferredBm.startTime)
            )
            videoRef.current.currentTime = targetStart
            setCurrentTime(targetStart)
            showHudBanner(`★ 북마크부터 재생 (${formatDuration(targetStart)})`, 1400)
          }
        }
      }

      if (pendingAutoPlayRef.current || settings.autoPlayVideo || tagState.randomPlayEnabled) {
        pendingAutoPlayRef.current = false
        videoRef.current
          .play()
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false))
      } else {
        setIsPlaying(false)
      }
    }
  }

  const handleVideoEnded = () => {
    setIsPlaying(false)
    if (randomPlayEnabled) {
      playNextRandom()
    }
  }

  const togglePlay = () => {
    if (!videoRef.current) return
    if (videoRef.current.paused) {
      videoRef.current.play().catch(console.error)
      setIsPlaying(true)
    } else {
      videoRef.current.pause()
      setIsPlaying(false)
    }
  }

  const jumpToTime = (sec: number, autoPlay = true) => {
    seekVideoTo(sec, autoPlay)
  }

  const calcClientSeekTime = (el: HTMLElement | null, clientX: number): number | null => {
    if (!el || !videoRef.current) return null
    const dur = effectiveDuration || videoRef.current.duration || 0
    if (dur <= 0 || !Number.isFinite(dur)) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return null
    const pos = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    return pos * dur
  }

  // Seek helper for any element (playbar OR video viewport)
  const seekFromElementClientX = (el: HTMLElement | null, clientX: number, commitSw = true) => {
    const seekTo = calcClientSeekTime(el, clientX)
    if (seekTo === null) return
    if (activeDecodeMode === 'sw-ffmpeg' && !commitSw) {
      setScrubPreviewSec(seekTo)
      return
    }
    setScrubPreviewSec(null)
    seekVideoTo(seekTo, isPlaying || !videoRef.current?.paused)
  }

  const startScrubFromElement = (el: HTMLElement | null, e: React.MouseEvent) => {
    if (e.button !== 0 || !el) return
    setIsScrubbing(true)
    let latestClientX = e.clientX
    seekFromElementClientX(el, e.clientX, false)

    const handleMouseMove = (moveEvent: MouseEvent) => {
      latestClientX = moveEvent.clientX
      seekFromElementClientX(el, moveEvent.clientX, false)
      updateHoverSeekFromElement(el, moveEvent.clientX, true)
    }

    const handleMouseUp = (upEvent: MouseEvent) => {
      setIsScrubbing(false)
      setScrubPreviewSec(null)
      if (playbackStateRef.current.activeDecodeMode === 'sw-ffmpeg') {
        const finalSec = calcClientSeekTime(el, upEvent.clientX ?? latestClientX)
        if (finalSec !== null) {
          seekVideoTo(finalSec, !videoRef.current?.paused || isPlaying)
        }
      }
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }

  const updateHoverSeekFromElement = (
    el: HTMLElement | null,
    clientX: number,
    showThumb = false
  ) => {
    if (!el || !videoRef.current || videoError) return
    const dur = effectiveDuration || videoRef.current.duration || 0
    if (dur <= 0 || !Number.isFinite(dur)) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const barWidth = timelineRef.current?.clientWidth || rect.width
    setHoverSeekInfo({ ratio, time: ratio * dur, showThumb, barWidth })
  }

  if (!selectedFile) {
    return (
      <div className="flex flex-col items-center justify-center h-full bg-zinc-950 p-6 text-zinc-500 text-center select-none">
        <Film className="w-12 h-12 stroke-[1.2] text-zinc-700 mb-3" />
        <p className="text-sm font-medium text-zinc-400">선택된 미디어가 없습니다</p>
        <p className="text-xs text-zinc-600 mt-1 max-w-xs leading-relaxed">
          폴더 목록에서 사진이나 동영상을 선택하면 즉시 고화질 미리보기가 지원됩니다.
        </p>
        <div className="mt-6 flex flex-col gap-1.5 text-[11px] text-zinc-500 bg-zinc-900/60 p-3 rounded-lg border border-zinc-800/80 text-left">
          <div>
            <span className="text-blue-400 font-mono">1 ~ 9 / Shift+1~9</span> : 태그 토글 또는 파일 이동
          </div>
          <div>
            <span className="text-emerald-400 font-mono">Ctrl + 1 ~ 9</span> : 태그 추가 후 다음 / 파일 복사
          </div>
          <div>
            <span className="text-red-400 font-mono">V / B / N</span> : 새 북마크(V) / 시작(B) / 종료(N)
          </div>
          <div>
            <span className="text-sky-400 font-mono">← → / , .</span> : 영상 탐색(±5초) / 프레임 이동
          </div>
          <div>
            <span className="text-sky-400 font-mono">↑ / ↓</span> : 동영상 볼륨 조절 (±5%)
          </div>
          <div>
            <span className="text-zinc-300 font-mono">Ctrl + 방향키</span> : 탐색기 파일 이동
          </div>
          <div>
            <span className="text-amber-400 font-mono">T</span> : 현재 화면으로 동영상 썸네일 교체
          </div>
          <div>
            <span className="text-zinc-300 font-mono">Space</span> : 동영상 재생 / 일시정지
          </div>
        </div>
      </div>
    )
  }

  const mediaUrl =
    typeof window !== 'undefined' && window.electronAPI?.getMediaUrl
      ? window.electronAPI.getMediaUrl(selectedFile.path)
      : `media://local/${encodeURI(selectedFile.path.replace(/\\/g, '/'))}`

  let activeVideoSrc: string | undefined = mediaUrl
  if (selectedFile.type === 'video') {
    if (isProbing) {
      activeVideoSrc = undefined
    } else if (activeDecodeMode === 'sw-ffmpeg' && probeInfo?.streamUrl) {
      try {
        const u = new URL(probeInfo.streamUrl)
        if (swStreamOffsetSec > 0.05) {
          u.searchParams.set('start', swStreamOffsetSec.toFixed(3))
        } else {
          u.searchParams.delete('start')
        }
        if (swSeekVersion > 0) {
          u.searchParams.set('_v', String(swSeekVersion))
        }
        activeVideoSrc = u.toString()
      } catch {
        activeVideoSrc = probeInfo.streamUrl
      }
    }
  }

  return (
    <div className="flex flex-col h-full bg-zinc-950 text-zinc-200 select-none overflow-hidden relative">
      {/* Top Header info */}
      <div className="flex items-center justify-between px-3 py-2 bg-zinc-900/60 border-b border-zinc-800 text-xs">
        <div className="flex items-center gap-2 truncate">
          {selectedFile.type === 'image' ? (
            <ImageIcon className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : selectedFile.type === 'video' ? (
            <Film className="w-4 h-4 text-purple-400 shrink-0" />
          ) : (
            <Sparkles className="w-4 h-4 text-zinc-400 shrink-0" />
          )}
          <span className="font-medium text-zinc-200 truncate" title={selectedFile.name}>
            {selectedFile.name}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {selectedFile.type === 'video' && probeInfo && (
            <button
              type="button"
              onClick={() => {
                const nextMode: VideoDecodeMode =
                  activeDecodeMode === 'hw-direct' ? 'sw-ffmpeg' : 'hw-direct'
                if (nextMode === 'sw-ffmpeg' && !probeInfo.streamUrl) return
                setFallbackTriggered(false)
                setVideoError(null)
                pendingAutoPlayRef.current = isPlaying
                if (nextMode === 'sw-ffmpeg') {
                  setSwStreamOffsetSec(effectiveCurrentTime)
                  setCurrentTime(0)
                  setSwSeekVersion((s) => s + 1)
                }
                setActiveDecodeMode(nextMode)
                showHudBanner(
                  nextMode === 'sw-ffmpeg'
                    ? 'SW FFmpeg 디코딩 모드로 전환'
                    : 'HW GPU 직접 디코딩 모드로 전환',
                  1200
                )
              }}
              title={`${probeInfo.reason} (클릭하여 HW/SW 수동 전환)`}
              className={`focus-guard flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-mono transition ${
                activeDecodeMode === 'sw-ffmpeg'
                  ? 'bg-amber-950/60 border-amber-500/50 text-amber-200 hover:bg-amber-900/60'
                  : 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200 hover:bg-emerald-900/60'
              }`}
            >
              {activeDecodeMode === 'sw-ffmpeg' ? (
                <Cpu className="w-3 h-3 text-amber-400" />
              ) : (
                <Monitor className="w-3 h-3 text-emerald-400" />
              )}
              <span>
                {activeDecodeMode === 'sw-ffmpeg' ? 'SW' : 'HW'} ·{' '}
                {probeInfo.codecName.toUpperCase()}
                {probeInfo.needsColorCorrection
                  ? ` · ${probeInfo.targetColorStandard.toUpperCase()}`
                  : ''}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => window.electronAPI?.openPath(selectedFile.path)}
            title="Windows 기본 프로그램으로 열기 (팟플레이어, VLC 등)"
            className="focus-guard flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white text-[11px] transition border border-zinc-700/60"
          >
            <ExternalLink className="w-3 h-3 text-blue-400" />
            <span>외부 열기</span>
          </button>

          {selectedFile.type === 'image' && (
            <div className="flex items-center gap-1">
              <button
                onClick={() => setZoomLevel((z) => Math.min(4, z + 0.25))}
                title="확대 (Zoom In)"
                className="focus-guard p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setZoomLevel((z) => Math.max(0.5, z - 0.25))}
                title="축소 (Zoom Out)"
                className="focus-guard p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => {
                  setZoomLevel(1)
                  setRotation(0)
                }}
                title="원래 크기 맞춤"
                className="focus-guard p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setRotation((r) => (r + 90) % 360)}
                title="90도 회전"
                className="focus-guard p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Preview Center Canvas */}
      <div className="flex-1 relative flex items-center justify-center overflow-hidden bg-black/40">
        {selectedFile.type === 'image' ? (
          <div className="w-full h-full flex items-center justify-center p-2 overflow-auto">
            <img
              src={mediaUrl}
              alt={selectedFile.name}
              style={{
                transform: `scale(${zoomLevel}) rotate(${rotation}deg)`,
                transition: 'transform 0.15s ease-out'
              }}
              className="max-w-full max-h-full object-contain pointer-events-auto"
              onLoad={(e) => {
                const img = e.currentTarget
                setImgNaturalSize({ width: img.naturalWidth, height: img.naturalHeight })
              }}
            />
          </div>
        ) : selectedFile.type === 'video' ? (
          <div
            ref={videoViewportRef}
            onMouseDown={(e) => {
              if (!videoError) {
                startScrubFromElement(videoViewportRef.current, e)
              }
            }}
            onMouseMove={(e) => updateHoverSeekFromElement(videoViewportRef.current, e.clientX, true)}
            onMouseLeave={() => setHoverSeekInfo(null)}
            title="영상 위 아무 지점이나 클릭/드래그하여 해당 위치로 즉시 이동 (Space: 재생/일시정지)"
            className="focus-guard relative w-full h-full flex items-center justify-center bg-black cursor-ew-resize"
          >
            {videoError ? (
              <div className="flex flex-col items-center justify-center p-6 text-center gap-3 max-w-sm cursor-default">
                <AlertTriangle className="w-10 h-10 text-amber-400 animate-bounce" />
                <p className="text-xs text-zinc-300 font-medium">{videoError}</p>
                <p className="text-[11px] text-zinc-500">
                  HEVC/H.265 또는 특수 코덱 영상은 PC에 설치된 외부 전용 플레이어(팟플레이어, VLC 등)에서 최적 화질로 재생할 수 있습니다.
                </p>
                <button
                  type="button"
                  onClick={() => window.electronAPI?.openPath(selectedFile.path)}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold shadow-lg transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>기본 동영상 플레이어로 열기</span>
                </button>
              </div>
            ) : isProbing ? (
              <div className="flex flex-col items-center justify-center gap-2 text-zinc-400 text-xs">
                <Film className="w-8 h-8 text-purple-400 animate-pulse" />
                <span>코덱/색공간 분석 중...</span>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  src={activeVideoSrc}
                  crossOrigin="anonymous"
                  onError={() => {
                    const mediaErr = videoRef.current?.error
                    console.warn('[MediaPreview] Video element error:', {
                      mode: activeDecodeMode,
                      code: mediaErr?.code,
                      message: mediaErr?.message,
                      src: activeVideoSrc
                    })
                    if (
                      activeDecodeMode === 'hw-direct' &&
                      probeInfo?.streamUrl &&
                      !fallbackTriggered
                    ) {
                      setFallbackTriggered(true)
                      setActiveDecodeMode('sw-ffmpeg')
                      setSwStreamOffsetSec(effectiveCurrentTime)
                      setCurrentTime(0)
                      pendingAutoPlayRef.current = true
                      setSwSeekVersion((s) => s + 1)
                      showHudBanner('HW 디코딩 불가 → SW FFmpeg 자동 전환', 1600)
                      return
                    }
                    setVideoError(
                      '이 동영상 코덱(HEVC/MKV 등)은 브라우저 내장 플레이어 및 SW 스트림에서 재생할 수 없습니다.'
                    )
                  }}
                  onTimeUpdate={handleTimeUpdate}
                  onLoadedMetadata={handleLoadedMetadata}
                  onEnded={handleVideoEnded}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  className={`w-full h-full object-contain pointer-events-none ${
                    useShaderCanvas ? 'opacity-0' : ''
                  }`}
                />
                {activeDecodeMode === 'hw-direct' &&
                  !useShaderCanvas &&
                  !isProbing &&
                  !videoError && (
                    <video
                      ref={hoverVideoRef}
                      src={mediaUrl}
                      muted
                      playsInline
                      preload="metadata"
                      crossOrigin="anonymous"
                      aria-hidden="true"
                      className="fixed -left-[9999px] -top-[9999px] w-[160px] h-[90px] opacity-0 pointer-events-none"
                    />
                  )}
                {useShaderCanvas && (
                  <div className="absolute inset-0 pointer-events-none">
                    <VideoShaderCanvas
                      videoRef={videoRef}
                      colorStandard={probeInfo?.targetColorStandard || 'bt709'}
                      needsCorrection={Boolean(probeInfo?.needsColorCorrection)}
                      active={useShaderCanvas}
                      onFallback={handleShaderFallback}
                    />
                  </div>
                )}
              </>
            )}

            {/* Visual Seek / Bookmark Indicator Banner */}
            {seekBanner && (
              <div
                key={seekBanner.id}
                className="absolute top-8 px-4 py-2 rounded-xl bg-black/85 border border-white/20 text-white font-mono font-bold text-sm backdrop-blur-md shadow-2xl animate-in fade-in zoom-in-75 duration-100 flex items-center gap-2 pointer-events-none z-30"
              >
                <Clock className="w-4 h-4 text-blue-400" />
                <span>{seekBanner.text}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-zinc-500 gap-2">
            <Sparkles className="w-8 h-8 text-zinc-600" />
            <span className="text-xs">미리보기를 지원하지 않는 형식입니다</span>
          </div>
        )}
      </div>

      {/* Video Player Bottom Control Bar */}
      {selectedFile.type === 'video' && (
        <div className="relative z-30 bg-zinc-900/90 border-t border-zinc-800 px-2.5 pt-1 pb-2.5 flex flex-col gap-1.5">
          {/* Timeline Bar (Hover line + thumbnail preview tooltip + Slim Red Bookmark Markers) */}
          <div
            ref={timelineRef}
            onMouseDown={(e) => startScrubFromElement(timelineRef.current, e)}
            onMouseMove={(e) => updateHoverSeekFromElement(timelineRef.current, e.clientX, true)}
            onMouseLeave={() => setHoverSeekInfo(null)}
            className="focus-guard py-2 cursor-pointer group relative"
          >
            {/* Hover thumbnail + timestamp preview card strictly above playbar */}
            {hoverSeekInfo &&
              effectiveDuration > 0 &&
              (() => {
                const barW = hoverSeekInfo.barWidth || 0
                const cardHalf = 84
                const leftStyle =
                  barW > cardHalf * 2
                    ? `${Math.max(cardHalf, Math.min(barW - cardHalf, hoverSeekInfo.ratio * barW))}px`
                    : `${Math.max(18, Math.min(82, hoverSeekInfo.ratio * 100))}%`
                return (
                  <div
                    style={{ left: leftStyle }}
                    className="absolute bottom-full mb-1.5 -translate-x-1/2 pointer-events-none z-50 flex flex-col items-center"
                  >
                    {hoverSeekInfo.showThumb ? (
                      <>
                        <div className="w-40 rounded-lg overflow-hidden bg-zinc-950 border border-zinc-700/90 shadow-2xl">
                          <div className="w-full h-[90px] bg-black flex items-center justify-center overflow-hidden">
                            {hoverSprite ? (
                              (() => {
                                const idx = Math.max(
                                  0,
                                  Math.min(
                                    hoverSprite.count - 1,
                                    Math.floor(hoverSeekInfo.ratio * hoverSprite.count)
                                  )
                                )
                                const col = idx % hoverSprite.cols
                                const row = Math.floor(idx / hoverSprite.cols)
                                return (
                                  <div
                                    className="w-[160px] h-[90px] bg-black bg-no-repeat"
                                    style={{
                                      backgroundImage: `url("${hoverSprite.url}")`,
                                      backgroundSize: `${hoverSprite.cols * 160}px ${hoverSprite.rows * 90}px`,
                                      backgroundPosition: `-${col * 160}px -${row * 90}px`
                                    }}
                                  />
                                )
                              })()
                            ) : hoverThumbUrl ? (
                              <img
                                src={hoverThumbUrl}
                                alt="미리보기"
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <Film className="w-5 h-5 text-zinc-600 animate-pulse" />
                            )}
                          </div>
                          <div className="px-1.5 py-0.5 bg-black/90 text-center text-[10px] font-mono text-white border-t border-zinc-800">
                            {formatDuration(hoverSeekInfo.time)}
                          </div>
                        </div>
                        <div className="w-2 h-2 rotate-45 bg-zinc-950 border-r border-b border-zinc-700/90 -mt-1" />
                      </>
                    ) : (
                      <div className="px-1.5 py-0.5 rounded bg-black/90 border border-white/20 text-[10px] font-mono text-white shadow">
                        {formatDuration(hoverSeekInfo.time)}
                      </div>
                    )}
                  </div>
                )
              })()}

            <div className="relative h-2 bg-zinc-800 rounded-full group-hover:h-2.5 transition-all">
              {/* Progress filled bar */}
              <div
                className="absolute left-0 top-0 bottom-0 bg-blue-500/75 rounded-full pointer-events-none"
                style={{
                  width: `${effectiveDuration > 0 ? Math.max(0, Math.min(100, (effectiveCurrentTime / effectiveDuration) * 100)) : 0}%`
                }}
              />

              {/* Exact Red Bookmark Markers on Playbar */}
              {effectiveDuration > 0 &&
                fileBookmarks.map((bm) => {
                  const startPct = Math.max(
                    0,
                    Math.min(100, (bm.startTime / effectiveDuration) * 100)
                  )
                  const hasRange = bm.endTime !== undefined && bm.endTime > bm.startTime
                  const endPct = hasRange
                    ? Math.max(startPct, Math.min(100, (bm.endTime! / effectiveDuration) * 100))
                    : startPct
                  const isBmSelected =
                    selectedBookmark &&
                    selectedBookmark.bookmarkId === bm.id &&
                    normalizePathKey(selectedBookmark.filePath) ===
                      normalizePathKey(selectedFile.path)
                  const tip = hasRange
                    ? `${formatDuration(bm.startTime)} ~ ${formatDuration(bm.endTime!)}`
                    : formatDuration(bm.startTime)

                  return (
                    <React.Fragment key={bm.id}>
                      {hasRange && (
                        <div
                          onMouseDown={(e) => {
                            e.stopPropagation()
                            setSelectedBookmark({ filePath: selectedFile.path, bookmarkId: bm.id })
                            jumpToTime(bm.startTime)
                          }}
                          title={tip}
                          style={{
                            left: `${startPct}%`,
                            right: `${Math.max(0, 100 - endPct)}%`
                          }}
                          className={`absolute top-0 bottom-0 bg-red-500/65 hover:bg-red-400/75 z-10 cursor-pointer ${
                            isBmSelected ? 'ring-1 ring-white/80' : ''
                          }`}
                        />
                      )}
                      <div
                        onMouseDown={(e) => {
                          e.stopPropagation()
                          setSelectedBookmark({ filePath: selectedFile.path, bookmarkId: bm.id })
                          jumpToTime(bm.startTime)
                        }}
                        title={tip}
                        style={{ left: `${startPct}%` }}
                        className={`absolute top-0 bottom-0 -translate-x-1/2 w-[1.5px] bg-red-500 hover:bg-red-300 z-20 cursor-pointer ${
                          isBmSelected ? 'ring-1 ring-white/80' : ''
                        }`}
                      />
                      {hasRange && (
                        <div
                          onMouseDown={(e) => {
                            e.stopPropagation()
                            setSelectedBookmark({ filePath: selectedFile.path, bookmarkId: bm.id })
                            jumpToTime(bm.endTime!)
                          }}
                          title={tip}
                          style={{ left: `${endPct}%` }}
                          className="absolute top-0 bottom-0 -translate-x-1/2 w-[1.5px] bg-red-400 z-20 cursor-pointer"
                        />
                      )}
                    </React.Fragment>
                  )
                })}

              {/* Pending Range Preview */}
              {effectiveDuration > 0 && pendingRangeStart !== null && (
                <>
                  <div
                    style={{
                      left: `${(Math.min(pendingRangeStart, effectiveCurrentTime) / effectiveDuration) * 100}%`,
                      width: `${(Math.abs(effectiveCurrentTime - pendingRangeStart) / effectiveDuration) * 100}%`
                    }}
                    className="absolute top-0 bottom-0 bg-red-400/50 z-10 pointer-events-none"
                  />
                  <div
                    style={{ left: `${(pendingRangeStart / effectiveDuration) * 100}%` }}
                    className="absolute top-0 bottom-0 -translate-x-1/2 w-[2px] bg-red-300 animate-pulse z-20 pointer-events-none"
                  />
                </>
              )}

              {/* Hover vertical hairline strictly inside playbar */}
              {hoverSeekInfo && effectiveDuration > 0 && (
                <div
                  style={{ left: `${hoverSeekInfo.ratio * 100}%` }}
                  className="absolute top-0 bottom-0 -translate-x-1/2 w-[1.5px] bg-white/80 pointer-events-none z-25"
                />
              )}

              {/* Always-visible bright yellow vertical playhead line */}
              {effectiveDuration > 0 && (
                <div
                  style={{
                    left: `${Math.max(0, Math.min(100, (effectiveCurrentTime / effectiveDuration) * 100))}%`
                  }}
                  className="absolute -top-1 -bottom-1 -translate-x-1/2 w-[2.5px] rounded-full bg-yellow-400 shadow-[0_0_6px_rgba(250,204,21,0.95)] pointer-events-none z-30"
                />
              )}

              {/* Hover scrubber thumb */}
              <div
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-yellow-300 shadow-md border border-yellow-600 opacity-0 group-hover:opacity-100 transition-opacity z-30 pointer-events-none"
                style={{
                  left: `${effectiveDuration > 0 ? Math.max(0, Math.min(100, (effectiveCurrentTime / effectiveDuration) * 100)) : 0}%`
                }}
              />
            </div>
          </div>

          {/* Controls Row */}
          <div className="flex items-center justify-between gap-2 text-xs flex-wrap">
            {/* Play/Pause & Time */}
            <div className="flex items-center gap-2">
              <button
                onClick={togglePlay}
                className="focus-guard p-1.5 rounded-full bg-blue-600 hover:bg-blue-500 text-white transition shadow"
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5 ml-0.5" />
                )}
              </button>

              <span className="font-mono text-sm font-semibold text-zinc-100 tabular-nums tracking-tight">
                {formatDuration(effectiveCurrentTime)} / {formatDuration(effectiveDuration)}
              </span>
            </div>

            {/* Bookmark & Thumbnail Action Buttons */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={triggerBookmarkNew}
                title="현재 위치에 새 북마크 생성 후 선택 (V)"
                className="focus-guard flex items-center gap-1 px-2 py-0.5 rounded border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-[11px] text-red-300 transition"
              >
                <Star className="w-3 h-3 fill-red-400 text-red-400" />
                <span>새 북마크 (V)</span>
              </button>

              <button
                type="button"
                onClick={triggerBookmarkStart}
                title="선택된 북마크 시작 위치 변경 또는 새 북마크 시작 지정 (B)"
                className={`focus-guard flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] transition ${
                  pendingRangeStart !== null
                    ? 'bg-red-500/20 border-red-400 text-red-200 animate-pulse'
                    : 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-red-300'
                }`}
              >
                <Bookmark className="w-3 h-3" />
                <span>시작 (B)</span>
              </button>

              <button
                type="button"
                onClick={triggerBookmarkEnd}
                title="선택된 북마크 종료 위치 지정 (N)"
                className="focus-guard flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] text-zinc-200 transition"
              >
                <span>종료 (N)</span>
              </button>

              {pendingRangeStart !== null && (
                <button
                  type="button"
                  onClick={() => setPendingRange(null)}
                  title="구간 지정 취소 (Esc)"
                  className="focus-guard p-0.5 rounded text-zinc-400 hover:text-white hover:bg-zinc-800"
                >
                  <X className="w-3 h-3" />
                </button>
              )}

              <button
                type="button"
                onClick={triggerCaptureThumbnail}
                disabled={Boolean(videoError)}
                title="현재 재생 화면을 이 파일의 썸네일로 지정 (T)"
                className="focus-guard flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] text-amber-300 transition disabled:opacity-40"
              >
                <Camera className="w-3 h-3" />
                <span>썸네일 (T)</span>
              </button>
            </div>

            {/* Volume & Mute Controls (persisted) */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={toggleMute}
                className="focus-guard p-1 rounded text-zinc-400 hover:text-zinc-200 transition"
              >
                {settings.videoMuted || settings.videoVolume === 0 ? (
                  <VolumeX className="w-4 h-4 text-red-400" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>

              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={settings.videoMuted ? 0 : settings.videoVolume}
                onChange={(e) => setVideoVolume(parseFloat(e.target.value))}
                className="focus-guard w-16 accent-blue-500 h-1.5 bg-zinc-800 rounded-lg cursor-pointer"
              />
            </div>
          </div>

          {/* Bookmarks Strip (2-row wrapped layout with reserved height, no horizontal scroll) */}
          <div className="flex items-start justify-between gap-2 pt-1.5 border-t border-zinc-800/70">
            <div className="flex flex-wrap content-start items-start gap-1.5 min-h-[48px] max-h-[56px] overflow-y-auto overflow-x-hidden flex-1 min-w-0">
              {fileBookmarks.length === 0 ? (
                <span className="text-[10px] text-zinc-600 font-mono py-0.5">
                  북마크 없음 (V: 추가 · B: 시작 · N: 종료)
                </span>
              ) : (
                fileBookmarks.map((bm) => {
                  const hasRange = bm.endTime !== undefined && bm.endTime > bm.startTime
                  const isBmSelected =
                    selectedBookmark &&
                    selectedBookmark.bookmarkId === bm.id &&
                    normalizePathKey(selectedBookmark.filePath) ===
                      normalizePathKey(selectedFile.path)
                  const bmTags = (bm.tagIds || [])
                    .map((tid) => tagMap.get(tid))
                    .filter((t): t is NonNullable<typeof t> => Boolean(t))

                  return (
                    <div
                      key={bm.id}
                      draggable
                      onDragStart={(e) => {
                        e.stopPropagation()
                        e.dataTransfer.setData(
                          'application/x-fmo-bookmark',
                          JSON.stringify({ filePath: selectedFile.path, bookmarkId: bm.id })
                        )
                        e.dataTransfer.effectAllowed = 'copy'
                      }}
                      title="드래그하여 북마크 태그/슬롯에 적용 · 클릭하여 선택 및 이동 (선택 후 B/N: 구간 재설정, 숫자키: 태그)"
                      className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono shrink-0 transition cursor-grab active:cursor-grabbing ${
                        isBmSelected
                          ? 'bg-red-950/60 border-red-400 text-white ring-1 ring-red-400/50'
                          : 'bg-zinc-950 border-red-500/40 text-red-200 hover:border-red-400'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBookmark(
                            isBmSelected
                              ? null
                              : { filePath: selectedFile.path, bookmarkId: bm.id }
                          )
                          jumpToTime(bm.startTime)
                        }}
                        className="focus-guard flex items-center gap-1 hover:text-white transition"
                      >
                        <Star className="w-2.5 h-2.5 fill-red-500 text-red-500" />
                        <span>
                          {formatDuration(bm.startTime)}
                          {hasRange ? `~${formatDuration(bm.endTime!)}` : ''}
                        </span>
                      </button>

                      {bmTags.length > 0 && (
                        <div className="flex items-center gap-0.5 px-0.5">
                          {bmTags.slice(0, 3).map((t) => {
                            const c = t.color || typeMap.get(t.typeId)?.color || '#3b82f6'
                            return (
                              <span
                                key={t.id}
                                title={t.name}
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ backgroundColor: c }}
                              />
                            )
                          })}
                          {bmTags.length > 3 && (
                            <span className="text-[9px] text-zinc-400">+{bmTags.length - 3}</span>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => deleteBookmark(selectedFile.path, bm.id)}
                        title="북마크 삭제"
                        className="focus-guard text-zinc-500 hover:text-red-400 transition"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  )
                })
              )}
            </div>

            {fileBookmarks.length > 0 && (
              <button
                type="button"
                onClick={() => clearBookmarksForFile(selectedFile.path)}
                title="이 동영상의 모든 북마크 삭제"
                className="focus-guard flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-950 hover:bg-red-950/60 border border-zinc-800 hover:border-red-500/50 text-[10px] text-zinc-400 hover:text-red-300 transition shrink-0"
              >
                <Trash2 className="w-3 h-3" />
                <span>모두 삭제</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Footer Info Metadata (Resolution, Size) */}
      <div className="px-3 py-1 bg-zinc-950 border-t border-zinc-900 flex items-center justify-between text-[11px] text-zinc-500 font-mono">
        {selectedFile.type === 'image' && imgNaturalSize && (
          <span>
            {imgNaturalSize.width} × {imgNaturalSize.height} px ({Math.round(zoomLevel * 100)}%)
          </span>
        )}
        {selectedFile.type === 'video' && effectiveDuration > 0 && (
          <span>총 길이: {formatDuration(effectiveDuration)}</span>
        )}
        <span>{selectedFile.extension?.toUpperCase() || selectedFile.type}</span>
      </div>
    </div>
  )
}
