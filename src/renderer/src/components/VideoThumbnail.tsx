import React, { useState, useRef, useEffect } from 'react'
import { Video as VideoIcon } from 'lucide-react'
import { useTagStore, normalizePathKey } from '../store/useTagStore'

// Simple in-memory thumbnail cache to prevent re-extracting frames
const thumbnailCache = new Map<string, string>()

// Bounded async queue so thumbnail extraction never freezes UI or starves IPC
const MAX_CONCURRENT = 3
let activeLoads = 0
const pendingQueue: Array<() => void> = []

function scheduleThumbnailLoad(task: () => Promise<void>): void {
  const run = async () => {
    activeLoads++
    try {
      await task()
    } finally {
      activeLoads--
      const next = pendingQueue.shift()
      if (next) {
        setTimeout(next, 16)
      }
    }
  }

  if (activeLoads < MAX_CONCURRENT) {
    void run()
  } else {
    pendingQueue.push(() => {
      void run()
    })
  }
}

interface VideoThumbnailProps {
  filePath: string
  mediaSrc: string
  alt: string
}

export const VideoThumbnail: React.FC<VideoThumbnailProps> = ({ filePath, mediaSrc, alt }) => {
  const customThumbEntry = useTagStore(
    (state) => state.customThumbnails[normalizePathKey(filePath)]
  )

  const containerRef = useRef<HTMLDivElement | null>(null)
  const [isVisible, setIsVisible] = useState<boolean>(false)
  const [thumbUrl, setThumbUrl] = useState<string | null>(thumbnailCache.get(filePath) || null)
  const [loadFailed, setLoadFailed] = useState<boolean>(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    if (customThumbEntry) return
    const el = containerRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true)
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '250px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [filePath, customThumbEntry])

  useEffect(() => {
    if (customThumbEntry) return

    const cached = thumbnailCache.get(filePath)
    if (cached) {
      setThumbUrl(cached)
      return
    }

    if (!isVisible) return

    setThumbUrl(null)
    setLoadFailed(false)

    let isCancelled = false

    const startHtml5Capture = (): Promise<void> =>
      new Promise((resolve) => {
        if (isCancelled) {
          resolve()
          return
        }
        let hasSeeked = false
        let settled = false
        const finish = () => {
          if (!settled) {
            settled = true
            resolve()
          }
        }

        const video = document.createElement('video')
        videoRef.current = video
        video.src = mediaSrc
        video.crossOrigin = 'anonymous'
        video.muted = true
        video.preload = 'metadata'
        video.playsInline = true

        const cleanupVideo = () => {
          clearTimeout(timeoutId)
          video.removeEventListener('loadedmetadata', handleLoadedMetadata)
          video.removeEventListener('loadeddata', handleLoadedData)
          video.removeEventListener('seeked', handleSeeked)
          video.removeEventListener('error', handleError)
          video.removeAttribute('src')
          video.load()
          if (videoRef.current === video) {
            videoRef.current = null
          }
        }

        const timeoutId = setTimeout(() => {
          if (!isCancelled && !hasSeeked) {
            setLoadFailed(true)
            cleanupVideo()
          }
          finish()
        }, 2500)

        const triggerSeek = () => {
          if (isCancelled || hasSeeked) return
          try {
            const dur = video.duration
            const seekTime =
              dur && !isNaN(dur) && dur > 0 ? Math.min(1.0, dur > 2 ? 1.0 : dur * 0.2) : 0.1
            video.currentTime = seekTime
          } catch {
            video.currentTime = 0.1
          }
        }

        const handleLoadedMetadata = () => triggerSeek()
        const handleLoadedData = () => triggerSeek()

        const handleSeeked = () => {
          if (isCancelled) {
            cleanupVideo()
            finish()
            return
          }
          hasSeeked = true
          clearTimeout(timeoutId)
          try {
            const canvas = document.createElement('canvas')
            const width = video.videoWidth || 320
            const height = video.videoHeight || 180
            const scale = Math.min(1, 320 / width)
            canvas.width = Math.max(1, Math.floor(width * scale))
            canvas.height = Math.max(1, Math.floor(height * scale))

            const ctx = canvas.getContext('2d')
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
              const dataUrl = canvas.toDataURL('image/jpeg', 0.75)
              thumbnailCache.set(filePath, dataUrl)
              setThumbUrl(dataUrl)
            }
          } catch (err) {
            console.warn('Failed to extract video thumbnail frame:', err)
            setLoadFailed(true)
          } finally {
            cleanupVideo()
            finish()
          }
        }

        const handleError = () => {
          if (!isCancelled) {
            setLoadFailed(true)
          }
          cleanupVideo()
          finish()
        }

        video.addEventListener('loadedmetadata', handleLoadedMetadata)
        video.addEventListener('loadeddata', handleLoadedData)
        video.addEventListener('seeked', handleSeeked)
        video.addEventListener('error', handleError)
      })

    scheduleThumbnailLoad(async () => {
      if (isCancelled) return
      if (typeof window !== 'undefined' && window.electronAPI?.getFileThumbnail) {
        try {
          const nativeThumb = await window.electronAPI.getFileThumbnail(filePath, {
            width: 320,
            height: 240
          })
          if (isCancelled) return
          if (nativeThumb) {
            thumbnailCache.set(filePath, nativeThumb)
            setThumbUrl(nativeThumb)
            return
          }
        } catch {
          // Fall through to HTML5 capture
        }
      }
      await startHtml5Capture()
    })

    return () => {
      isCancelled = true
      if (videoRef.current) {
        videoRef.current.removeAttribute('src')
        videoRef.current.load()
        videoRef.current = null
      }
    }
  }, [filePath, mediaSrc, isVisible, customThumbEntry])

  if (customThumbEntry) {
    const baseUrl =
      typeof window !== 'undefined' && window.electronAPI?.getMediaUrl
        ? window.electronAPI.getMediaUrl(customThumbEntry.path)
        : `media://local/${encodeURI(customThumbEntry.path.replace(/\\/g, '/'))}`
    const customSrc = `${baseUrl}?v=${customThumbEntry.updatedAt}`

    return (
      <div
        ref={containerRef}
        className="relative w-full h-full flex items-center justify-center bg-black overflow-hidden group"
      >
        <img
          src={customSrc}
          alt={alt}
          loading="lazy"
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
        />
        <div className="absolute inset-0 bg-black/20 flex items-center justify-center pointer-events-none">
          <div className="w-7 h-7 rounded-full bg-black/60 border border-white/20 flex items-center justify-center shadow-lg backdrop-blur-xs">
            <div className="w-0 h-0 border-y-4 border-y-transparent border-l-6 border-l-white ml-0.5" />
          </div>
        </div>
      </div>
    )
  }

  if (thumbUrl && !loadFailed) {
    return (
      <div
        ref={containerRef}
        className="relative w-full h-full flex items-center justify-center bg-black overflow-hidden group"
      >
        <img
          src={thumbUrl}
          alt={alt}
          loading="lazy"
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
        />
        <div className="absolute inset-0 bg-black/20 flex items-center justify-center pointer-events-none">
          <div className="w-7 h-7 rounded-full bg-black/60 border border-white/20 flex items-center justify-center shadow-lg backdrop-blur-xs">
            <div className="w-0 h-0 border-y-4 border-y-transparent border-l-6 border-l-white ml-0.5" />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full flex items-center justify-center bg-zinc-900 overflow-hidden"
    >
      <VideoIcon className="w-8 h-8 text-purple-400/80 animate-pulse" />
      <div className="absolute inset-0 bg-black/20 flex items-center justify-center">
        <div className="w-7 h-7 rounded-full bg-black/60 border border-white/20 flex items-center justify-center">
          <div className="w-0 h-0 border-y-4 border-y-transparent border-l-6 border-l-white ml-0.5" />
        </div>
      </div>
    </div>
  )
}
