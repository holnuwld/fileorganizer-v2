import React, { useEffect, useRef } from 'react'
import { ColorStandard } from '../types'

interface VideoShaderCanvasProps {
  videoRef: React.RefObject<HTMLVideoElement | null>
  colorStandard: ColorStandard
  needsCorrection: boolean
  active: boolean
  onFallback?: () => void
}

const VERTEX_SHADER_SOURCE = `#version 300 es
in vec2 a_position;
in vec2 a_texCoord;
out vec2 v_texCoord;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_texCoord = a_texCoord;
}
`

const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision mediump float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
uniform int u_colorMode; // 0: passthrough, 1: bt709->srgb, 2: bt601->srgb
uniform float u_aspectScaleX;
uniform float u_aspectScaleY;
out vec4 outColor;

vec3 linearizeRec709(vec3 v) {
  vec3 low = v / 4.5;
  vec3 high = pow(max((v + 0.099) / 1.099, 0.0), vec3(1.0 / 0.45));
  return mix(low, high, step(0.081, v));
}

vec3 encodeSrgb(vec3 lin) {
  vec3 low = lin * 12.92;
  vec3 high = 1.055 * pow(max(lin, 0.0), vec3(1.0 / 2.4)) - 0.055;
  return mix(low, high, step(0.0031308, lin));
}

void main() {
  // Fit video inside canvas preserving aspect ratio (object-contain)
  vec2 centered = v_texCoord - vec2(0.5);
  vec2 fitted = centered * vec2(u_aspectScaleX, u_aspectScaleY) + vec2(0.5);
  if (fitted.x < 0.0 || fitted.x > 1.0 || fitted.y < 0.0 || fitted.y > 1.0) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec4 texel = texture(u_texture, fitted);
  vec3 rgb = texel.rgb;

  if (u_colorMode == 1) {
    // Normalize BT.709 transfer/gamut cleanly to display sRGB
    vec3 lin = linearizeRec709(clamp(rgb, 0.0, 1.0));
    rgb = encodeSrgb(lin);
  } else if (u_colorMode == 2) {
    // Apply BT.601 -> BT.709/sRGB primary adaptation matrix in linear space
    vec3 lin = linearizeRec709(clamp(rgb, 0.0, 1.0));
    mat3 m601To709 = mat3(
      1.0440, -0.0440,  0.0000,
     -0.0119,  1.0119,  0.0000,
     -0.0030, -0.0116,  1.0146
    );
    rgb = encodeSrgb(clamp(m601To709 * lin, 0.0, 1.0));
  }

  outColor = vec4(clamp(rgb, 0.0, 1.0), texel.a);
}
`

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[VideoShaderCanvas] Shader compile error:', gl.getShaderInfoLog(shader))
    gl.deleteShader(shader)
    return null
  }
  return shader
}

/**
 * WebGL2 GPU shader canvas for hardware texture upload and BT.709 / BT.601 / sRGB
 * color gamut normalization synchronized via requestVideoFrameCallback.
 */
export const VideoShaderCanvas: React.FC<VideoShaderCanvasProps> = ({
  videoRef,
  colorStandard,
  needsCorrection,
  active,
  onFallback
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const colorModeRef = useRef<number>(0)

  useEffect(() => {
    if (!needsCorrection) {
      colorModeRef.current = 0
    } else if (colorStandard === 'bt601') {
      colorModeRef.current = 2
    } else {
      colorModeRef.current = 1
    }
  }, [colorStandard, needsCorrection])

  useEffect(() => {
    if (!active) return
    const canvas = canvasRef.current
    const video = videoRef.current
    if (!canvas || !video) return

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      desynchronized: true,
      powerPreference: 'high-performance'
    })
    if (!gl) {
      onFallback?.()
      return
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE)
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE)
    if (!vs || !fs) {
      onFallback?.()
      return
    }

    const program = gl.createProgram()
    if (!program) {
      onFallback?.()
      return
    }
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      onFallback?.()
      return
    }

    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)

    const quadBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer)
    // Interleaved x, y, u, v (flip Y so texture right-side-up)
    const vertices = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0
    ])
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)

    const posLoc = gl.getAttribLocation(program, 'a_position')
    const texLoc = gl.getAttribLocation(program, 'a_texCoord')
    gl.enableVertexAttribArray(posLoc)
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0)
    gl.enableVertexAttribArray(texLoc)
    gl.vertexAttribPointer(texLoc, 2, gl.FLOAT, false, 16, 8)

    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    const uTextureLoc = gl.getUniformLocation(program, 'u_texture')
    const uColorModeLoc = gl.getUniformLocation(program, 'u_colorMode')
    const uAspectXLoc = gl.getUniformLocation(program, 'u_aspectScaleX')
    const uAspectYLoc = gl.getUniformLocation(program, 'u_aspectScaleY')

    let disposed = false
    let rafId: number | null = null
    let vfcId: number | null = null

    const videoWithVfc = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number
      cancelVideoFrameCallback?: (id: number) => void
    }

    const drawFrame = () => {
      if (disposed) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = canvas.getBoundingClientRect()
      const targetW = Math.max(1, Math.floor(rect.width * dpr))
      const targetH = Math.max(1, Math.floor(rect.height * dpr))
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }

      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)

      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        gl.useProgram(program)
        gl.bindVertexArray(vao)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video)
        } catch {
          onFallback?.()
          return
        }

        const canvasAspect = canvas.width / Math.max(1, canvas.height)
        const videoAspect = video.videoWidth / Math.max(1, video.videoHeight)
        const scaleX = canvasAspect > videoAspect ? canvasAspect / videoAspect : 1.0
        const scaleY = canvasAspect < videoAspect ? videoAspect / canvasAspect : 1.0

        gl.uniform1i(uTextureLoc, 0)
        gl.uniform1i(uColorModeLoc, colorModeRef.current)
        gl.uniform1f(uAspectXLoc, scaleX)
        gl.uniform1f(uAspectYLoc, scaleY)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
    }

    const scheduleNext = () => {
      if (disposed) return
      if (typeof videoWithVfc.requestVideoFrameCallback === 'function') {
        vfcId = videoWithVfc.requestVideoFrameCallback(() => {
          drawFrame()
          scheduleNext()
        })
      } else {
        rafId = requestAnimationFrame(() => {
          drawFrame()
          scheduleNext()
        })
      }
    }

    const handleContextLost = (e: Event) => {
      e.preventDefault()
      onFallback?.()
    }
    const handleSeeked = () => drawFrame()

    canvas.addEventListener('webglcontextlost', handleContextLost)
    video.addEventListener('seeked', handleSeeked)
    video.addEventListener('loadeddata', handleSeeked)
    drawFrame()
    scheduleNext()

    return () => {
      disposed = true
      if (rafId !== null) cancelAnimationFrame(rafId)
      if (vfcId !== null && typeof videoWithVfc.cancelVideoFrameCallback === 'function') {
        videoWithVfc.cancelVideoFrameCallback(vfcId)
      }
      canvas.removeEventListener('webglcontextlost', handleContextLost)
      video.removeEventListener('seeked', handleSeeked)
      video.removeEventListener('loadeddata', handleSeeked)
      gl.deleteTexture(texture)
      gl.deleteBuffer(quadBuffer)
      gl.deleteVertexArray(vao)
      gl.deleteProgram(program)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
    }
  }, [active, videoRef, onFallback])

  if (!active) return null

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-full block pointer-events-none"
    />
  )
}
