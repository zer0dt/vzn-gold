'use client'

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'

export interface GoldDripHandle {
  trigger: (sourceRect: DOMRect) => void
}

interface RimBead {
  left: number
  right: number
  y: number
  age: number
  duration: number
}

interface Tendril {
  x: number
  y0: number
  baseWidth: number
  length: number
  maxLength: number
  growSpeed: number
  delay: number
  age: number
  dropsRemaining: number
  retracting: boolean
  alpha: number
  wobblePhase: number
}

interface Droplet {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  gravity: number
  alpha: number
  isSplash: boolean
  trailTimer: number
  bypassObstacle?: boolean
}

interface CardObstacle {
  left: number
  right: number
  top: number
  bottom: number
  radius: number
}

interface CardTopPool {
  x: number
  width: number
  targetWidth: number
  height: number
  targetHeight: number
  age: number
  lastFedAge: number
  alpha: number
}

interface CardRunner {
  side: -1 | 1
  startX: number
  headDist: number
  tailDist: number
  totalDist: number
  detachAngle: number
  speed: number
  maxSpeed: number
  thickness: number
  dropRadius: number
  ribbonLength: number
  hangTime: number
  hangDuration: number
  hasDropped: boolean
  alpha: number
}

interface PoolLobe {
  x: number
  width: number
  targetWidth: number
  height: number
  targetHeight: number
  age: number
  lastFedAge: number
  alpha: number
  morphingIntoUfo: boolean
}

interface GoldUfo {
  x: number
  y: number
  startY: number
  hoverY: number
  startHalfW: number
  startCrownH: number
  vx: number
  vy: number
  ax: number
  ay: number
  scale: number
  morph: number // 0 = exact molten gold puddle, 1 = full Sport Model saucer
  phase: 'morph' | 'hover' | 'fly'
  phaseTime: number
  hoverDuration: number
  tilt: number
  targetTilt: number
  wobblePhase: number
  sparkTimer: number
  alpha: number
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  age: number
  lifetime: number
}

function drawTeardrop(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  stretch: number,
  alpha: number,
) {
  const tipHeight = radius * (1.55 + stretch)
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(x, y)

  ctx.beginPath()
  ctx.moveTo(0, -tipHeight)
  ctx.bezierCurveTo(
    radius * 0.55,
    -tipHeight * 0.35,
    radius * 1.05,
    -radius * 0.1,
    radius,
    radius * 0.25,
  )
  ctx.arc(0, radius * 0.25, radius, 0, Math.PI, false)
  ctx.bezierCurveTo(
    -radius * 1.05,
    -radius * 0.1,
    -radius * 0.55,
    -tipHeight * 0.35,
    0,
    -tipHeight,
  )
  ctx.closePath()

  // Rich 3D metallic molten gold radial gradient
  const grad = ctx.createRadialGradient(
    -radius * 0.32,
    -radius * 0.05,
    radius * 0.12,
    0,
    radius * 0.2,
    radius * 1.45,
  )
  grad.addColorStop(0, '#fffbeb')
  grad.addColorStop(0.22, '#fde68a')
  grad.addColorStop(0.55, '#f59e0b')
  grad.addColorStop(0.84, '#b45309')
  grad.addColorStop(1, '#78350f')

  ctx.shadowColor = 'rgba(245, 158, 11, 0.45)'
  ctx.shadowBlur = radius * 1.2
  ctx.fillStyle = grad
  ctx.fill()

  // Crisp specular highlight
  ctx.shadowBlur = 0
  ctx.beginPath()
  ctx.ellipse(
    -radius * 0.3,
    radius * 0.12,
    Math.max(1, radius * 0.24),
    Math.max(1.4, radius * 0.42),
    -0.25,
    0,
    Math.PI * 2,
  )
  ctx.fillStyle = 'rgba(255, 253, 240, 0.85)'
  ctx.fill()

  ctx.restore()
}

function drawTendril(ctx: CanvasRenderingContext2D, t: Tendril) {
  if (t.length <= 1 || t.alpha <= 0.01) return

  const wobble = Math.sin(t.age * 4.5 + t.wobblePhase) * Math.min(2.2, t.length * 0.025)
  const tipX = t.x + wobble
  const tipY = t.y0 + t.length
  const bulbR = Math.min(t.baseWidth * 0.52, 2.2 + t.length * 0.085)
  const neckW = Math.max(1.4, t.baseWidth * (0.28 - Math.min(0.14, t.length / 650)))

  ctx.save()
  ctx.globalAlpha = t.alpha

  ctx.beginPath()
  // Wide meniscus attached to bottom of logo
  ctx.moveTo(t.x - t.baseWidth, t.y0)
  // Left edge tapering into neck then swelling into bulb
  ctx.bezierCurveTo(
    t.x - t.baseWidth * 0.45,
    t.y0 + t.length * 0.2,
    tipX - neckW,
    t.y0 + t.length * 0.65,
    tipX - bulbR,
    tipY - bulbR * 0.2,
  )
  // Rounded bottom bulb
  ctx.arc(tipX, tipY - bulbR * 0.2, bulbR, Math.PI, 0, true)
  // Right edge back up to meniscus
  ctx.bezierCurveTo(
    tipX + neckW,
    t.y0 + t.length * 0.65,
    t.x + t.baseWidth * 0.45,
    t.y0 + t.length * 0.2,
    t.x + t.baseWidth,
    t.y0,
  )
  ctx.closePath()

  const grad = ctx.createLinearGradient(t.x - t.baseWidth, t.y0, t.x + t.baseWidth, tipY)
  grad.addColorStop(0, '#b45309')
  grad.addColorStop(0.28, '#fbbf24')
  grad.addColorStop(0.5, '#fef3c7')
  grad.addColorStop(0.75, '#d97706')
  grad.addColorStop(1, '#78350f')

  ctx.shadowColor = 'rgba(245, 158, 11, 0.35)'
  ctx.shadowBlur = 8
  ctx.fillStyle = grad
  ctx.fill()

  // Specular glint on the bulb
  if (bulbR > 2.5) {
    ctx.shadowBlur = 0
    ctx.beginPath()
    ctx.ellipse(
      tipX - bulbR * 0.32,
      tipY - bulbR * 0.28,
      bulbR * 0.22,
      bulbR * 0.4,
      -0.2,
      0,
      Math.PI * 2,
    )
    ctx.fillStyle = 'rgba(255, 253, 240, 0.8)'
    ctx.fill()
  }

  ctx.restore()
}

function drawRimBead(ctx: CanvasRenderingContext2D, rim: RimBead) {
  const progress = Math.min(1, rim.age / rim.duration)
  // Ease in quickly, then fade out gently
  const alpha = progress < 0.12 ? progress / 0.12 : Math.max(0, 1 - (progress - 0.12) / 0.88)
  if (alpha <= 0.01) return

  const width = rim.right - rim.left
  const cx = (rim.left + rim.right) / 2
  const thickness = 3.5 * (1 - progress * 0.45)

  ctx.save()
  ctx.globalAlpha = alpha * 0.9
  const grad = ctx.createLinearGradient(rim.left, rim.y, rim.right, rim.y)
  grad.addColorStop(0, 'rgba(217, 119, 6, 0)')
  grad.addColorStop(0.15, '#d97706')
  grad.addColorStop(0.42, '#fef3c7')
  grad.addColorStop(0.6, '#fbbf24')
  grad.addColorStop(0.85, '#b45309')
  grad.addColorStop(1, 'rgba(180, 83, 9, 0)')

  ctx.shadowColor = 'rgba(251, 191, 36, 0.55)'
  ctx.shadowBlur = 10
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.ellipse(cx, rim.y, width * 0.5, thickness, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/**
 * Shared path generator that is mathematically identical to the molten gold puddle
 * at m = 0 (exact de Casteljau split of the puddle bell curve) and smoothly sculpts
 * into the seamless S-4 "Sport Model" saucer silhouette at m = 1.
 */
function tracePuddleToSaucerPath(
  ctx: CanvasRenderingContext2D,
  w: number,
  crownH: number,
  bellyH: number,
  m: number,
) {
  const c1x = lerp(0.825, 0.86, m) * w
  const c1y = -lerp(0.075, 0.28, m) * crownH
  const c2x = lerp(0.68, 0.614, m) * w
  const c2y = -lerp(0.325, 0.44, m) * crownH
  const mx = lerp(0.52625, 0.478, m) * w
  const my = -lerp(0.55625, 0.72, m) * crownH
  const c3x = lerp(0.3725, 0.374, m) * w
  const c3y = -lerp(0.7875, 0.96, m) * crownH
  const c4x = lerp(0.21, 0.3, m) * w
  const c4y = -crownH

  ctx.beginPath()
  ctx.moveTo(-w, 0)
  // Left upper profile
  ctx.bezierCurveTo(-c1x, c1y, -c2x, c2y, -mx, my)
  ctx.bezierCurveTo(-c3x, c3y, -c4x, c4y, 0, -crownH)
  // Right upper profile (symmetric)
  ctx.bezierCurveTo(c4x, c4y, c3x, c3y, mx, my)
  ctx.bezierCurveTo(c2x, c2y, c1x, c1y, w, 0)
  // Lower belly (flat at bellyH = 0 for the puddle, smoothly curving into weighted underbelly)
  ctx.bezierCurveTo(w * 0.82, bellyH * 0.62, w * 0.44, bellyH, 0, bellyH)
  ctx.bezierCurveTo(-w * 0.44, bellyH, -w * 0.82, bellyH * 0.62, -w, 0)
  ctx.closePath()
}

function drawPoolLobe(ctx: CanvasRenderingContext2D, pool: PoolLobe, viewportHeight: number) {
  if (pool.alpha <= 0.01 || pool.height <= 0.4) return

  const halfW = pool.width * 0.5
  const h = pool.height
  const baseY = viewportHeight + 2

  ctx.save()
  ctx.globalAlpha = pool.alpha
  ctx.translate(pool.x, baseY)

  tracePuddleToSaucerPath(ctx, halfW, h, 0, 0)

  const grad = ctx.createLinearGradient(0, -h, 0, 0)
  grad.addColorStop(0, '#fef3c7')
  grad.addColorStop(0.28, '#fbbf24')
  grad.addColorStop(0.68, '#d97706')
  grad.addColorStop(1, '#78350f')

  ctx.shadowColor = 'rgba(245, 158, 11, 0.5)'
  ctx.shadowBlur = 16
  ctx.fillStyle = grad
  ctx.fill()

  // Subtle specular ridge across top of puddle
  ctx.shadowBlur = 0
  ctx.beginPath()
  ctx.ellipse(
    -halfW * 0.08,
    -h * 0.68,
    Math.max(4, halfW * 0.34),
    Math.max(1.2, h * 0.16),
    0,
    0,
    Math.PI * 2,
  )
  ctx.fillStyle = 'rgba(255, 253, 240, 0.62)'
  ctx.fill()

  ctx.restore()
}

function getEffectiveCardRadius(card: CardObstacle): number {
  return Math.max(
    4,
    Math.min(card.radius, (card.right - card.left) * 0.45, (card.bottom - card.top) * 0.45),
  )
}

function getCardRunnerTotalDist(
  card: CardObstacle,
  side: -1 | 1,
  startX: number,
  detachAngle: number,
): number {
  const r = getEffectiveCardRadius(card)
  const clampedStart = Math.max(card.left + r, Math.min(card.right - r, startX))
  const cornerX = side < 0 ? card.left + r : card.right - r
  const l1 = Math.abs(cornerX - clampedStart)
  const l2 = Math.PI * 0.5 * r
  const l3 = Math.max(0, card.bottom - r - (card.top + r))
  const l4 = detachAngle * r
  return l1 + l2 + l3 + l4
}

interface PerimeterSample {
  x: number
  y: number
  nx: number
  ny: number
  slopeY: number
}

function sampleCardPerimeter(
  card: CardObstacle,
  side: -1 | 1,
  startX: number,
  dist: number,
): PerimeterSample {
  const r = getEffectiveCardRadius(card)
  const clampedStart = Math.max(card.left + r, Math.min(card.right - r, startX))
  const cornerX = side < 0 ? card.left + r : card.right - r
  const l1 = Math.abs(cornerX - clampedStart)
  const l2 = Math.PI * 0.5 * r
  const l3 = Math.max(0, card.bottom - r - (card.top + r))
  const d = Math.max(0, dist)

  if (d <= l1) {
    return {
      x: clampedStart + side * d,
      y: card.top,
      nx: 0,
      ny: -1,
      slopeY: 0,
    }
  }

  if (d <= l1 + l2) {
    const u = (d - l1) / r
    const a = side > 0 ? -Math.PI * 0.5 + u : -Math.PI * 0.5 - u
    return {
      x: cornerX + Math.cos(a) * r,
      y: card.top + r + Math.sin(a) * r,
      nx: Math.cos(a),
      ny: Math.sin(a),
      slopeY: Math.sin(u),
    }
  }

  if (d <= l1 + l2 + l3) {
    const v = d - l1 - l2
    return {
      x: side < 0 ? card.left : card.right,
      y: card.top + r + v,
      nx: side,
      ny: 0,
      slopeY: 1,
    }
  }

  const u = Math.min(Math.PI * 0.48, (d - l1 - l2 - l3) / r)
  const a = side > 0 ? u : Math.PI - u
  return {
    x: cornerX + Math.cos(a) * r,
    y: card.bottom - r + Math.sin(a) * r,
    nx: Math.cos(a),
    ny: Math.sin(a),
    slopeY: Math.cos(u),
  }
}

function drawCardTopPool(ctx: CanvasRenderingContext2D, pool: CardTopPool, card: CardObstacle) {
  if (pool.alpha <= 0.01 || pool.height <= 0.35) return

  const r = getEffectiveCardRadius(card)
  const minX = card.left + r * 0.35
  const maxX = card.right - r * 0.35
  const maxHalfW = Math.max(8, Math.min(pool.x - minX, maxX - pool.x))
  const halfW = Math.min(pool.width * 0.5, maxHalfW)
  const h = pool.height

  ctx.save()
  ctx.globalAlpha = pool.alpha
  ctx.translate(pool.x, card.top + 1)

  tracePuddleToSaucerPath(ctx, halfW, h, 0, 0)

  const grad = ctx.createLinearGradient(0, -h, 0, 0)
  grad.addColorStop(0, '#fef3c7')
  grad.addColorStop(0.28, '#fbbf24')
  grad.addColorStop(0.68, '#d97706')
  grad.addColorStop(1, '#78350f')

  ctx.shadowColor = 'rgba(245, 158, 11, 0.45)'
  ctx.shadowBlur = 10
  ctx.fillStyle = grad
  ctx.fill()

  // Subtle specular ridge across top of card puddle
  ctx.shadowBlur = 0
  ctx.beginPath()
  ctx.ellipse(
    -halfW * 0.08,
    -h * 0.66,
    Math.max(3, halfW * 0.34),
    Math.max(1, h * 0.16),
    0,
    0,
    Math.PI * 2,
  )
  ctx.fillStyle = 'rgba(255, 253, 240, 0.68)'
  ctx.fill()

  ctx.restore()
}

function drawCardRunner(ctx: CanvasRenderingContext2D, runner: CardRunner, card: CardObstacle) {
  if (runner.alpha <= 0.01) return

  const span = runner.headDist - runner.tailDist
  const head = sampleCardPerimeter(card, runner.side, runner.startX, runner.headDist)
  const outward = runner.thickness * 0.25

  ctx.save()
  ctx.globalAlpha = runner.alpha

  // Draw viscous molten gold ribbon hugging the card's rounded border
  if (span > 1.5) {
    const steps = Math.max(6, Math.min(36, Math.ceil(span / 8)))
    const tail = sampleCardPerimeter(card, runner.side, runner.startX, runner.tailDist)
    const pts: Array<{ x: number; y: number }> = []
    for (let s = 0; s <= steps; s++) {
      const dist = runner.tailDist + (span * s) / steps
      const p = sampleCardPerimeter(card, runner.side, runner.startX, dist)
      pts.push({ x: p.x + p.nx * outward, y: p.y + p.ny * outward })
    }

    const grad = ctx.createLinearGradient(
      tail.x + tail.nx * outward,
      tail.y + tail.ny * outward,
      head.x + head.nx * outward,
      head.y + head.ny * outward,
    )
    grad.addColorStop(0, 'rgba(180, 83, 9, 0.15)')
    grad.addColorStop(0.25, '#d97706')
    grad.addColorStop(0.68, '#fbbf24')
    grad.addColorStop(1, '#fef3c7')

    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let s = 1; s < pts.length; s++) {
      ctx.lineTo(pts[s].x, pts[s].y)
    }
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = runner.thickness
    ctx.strokeStyle = grad
    ctx.shadowColor = 'rgba(245, 158, 11, 0.4)'
    ctx.shadowBlur = 7
    ctx.stroke()

    // Glossy champagne-gold specular filament along the molten stream
    ctx.shadowBlur = 0
    ctx.beginPath()
    ctx.moveTo(pts[0].x - 0.7, pts[0].y - 0.7)
    for (let s = 1; s < pts.length; s++) {
      ctx.lineTo(pts[s].x - 0.7, pts[s].y - 0.7)
    }
    ctx.lineWidth = Math.max(1, runner.thickness * 0.34)
    ctx.strokeStyle = 'rgba(255, 251, 235, 0.65)'
    ctx.stroke()
  }

  // Leading glossy bead or swelling teardrop bulb right before detaching off the bottom corner
  if (!runner.hasDropped) {
    const hx = head.x + head.nx * outward
    const hy = head.y + head.ny * outward

    if (runner.hangTime > 0 && runner.hangDuration > 0) {
      const hangProgress = Math.min(1, runner.hangTime / runner.hangDuration)
      const bulbR = runner.dropRadius * (0.72 + hangProgress * 0.32)
      const hangDrop = bulbR * (0.4 + hangProgress * 1.45)

      // Short viscous neck connecting the bottom corner to the swelling drop
      ctx.beginPath()
      ctx.moveTo(hx - bulbR * 0.45, hy)
      ctx.quadraticCurveTo(hx, hy + hangDrop * 0.5, hx - bulbR * 0.28, hy + hangDrop)
      ctx.lineTo(hx + bulbR * 0.28, hy + hangDrop)
      ctx.quadraticCurveTo(hx, hy + hangDrop * 0.5, hx + bulbR * 0.45, hy)
      ctx.closePath()
      ctx.fillStyle = '#d97706'
      ctx.fill()

      drawTeardrop(ctx, hx, hy + hangDrop, bulbR, 0.25 + hangProgress * 0.55, runner.alpha)
    } else {
      const beadR = runner.thickness * 0.72
      const beadGrad = ctx.createRadialGradient(
        hx - beadR * 0.3,
        hy - beadR * 0.3,
        beadR * 0.1,
        hx,
        hy,
        beadR * 1.25,
      )
      beadGrad.addColorStop(0, '#fffbeb')
      beadGrad.addColorStop(0.32, '#fde68a')
      beadGrad.addColorStop(0.7, '#d97706')
      beadGrad.addColorStop(1, '#78350f')

      ctx.shadowColor = 'rgba(245, 158, 11, 0.45)'
      ctx.shadowBlur = 6
      ctx.fillStyle = beadGrad
      ctx.beginPath()
      ctx.arc(hx, hy, beadR, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  ctx.restore()
}

type Rgb = [number, number, number]

function lerpColor(from: Rgb, to: Rgb, t: number): string {
  const r = Math.round(from[0] + (to[0] - from[0]) * t)
  const g = Math.round(from[1] + (to[1] - from[1]) * t)
  const b = Math.round(from[2] + (to[2] - from[2]) * t)
  return `rgb(${r}, ${g}, ${b})`
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

function drawSportModelUfo(ctx: CanvasRenderingContext2D, ufo: GoldUfo, nowSec: number) {
  if (ufo.alpha <= 0.01) return

  const rawM = Math.min(1, Math.max(0, ufo.morph))
  // Silky S-curve morph from the exact molten gold puddle into the S-4 "Sport Model" saucer
  const m = easeInOutCubic(rawM)
  // Smoothly shift from molten gold puddle (0) to sculpted brushed 24k gold hull (1)
  const goldFinishMix = easeInOutCubic(Math.min(1, Math.max(0, (rawM - 0.18) / 0.76)))
  const s = ufo.scale

  // Target Sport Model ~3.25:1 proportions (52ft wide x 16ft tall)
  const targetW = 24 * s
  const targetCrownH = 9.7 * s
  const targetBellyH = 4.8 * s

  // Interpolate seamlessly from the puddle's exact width & dome height at m = 0
  const w = lerp(ufo.startHalfW, targetW, m)
  const crownH = lerp(ufo.startCrownH, targetCrownH, m)
  const bellyH = targetBellyH * easeInOutCubic(Math.min(1, Math.max(0, (rawM - 0.12) / 0.78)))
  const shoulderW = w * lerp(0.56, 0.52, m)
  const topFlatW = w * 0.24

  ctx.save()
  ctx.globalAlpha = ufo.alpha
  ctx.translate(ufo.x, ufo.y)
  ctx.rotate(ufo.tilt)

  // Warm radiant gold gravity corona beneath the underbelly
  const coronaStrength =
    ufo.phase === 'morph'
      ? easeInOutCubic(Math.min(1, Math.max(0, (rawM - 0.3) / 0.7))) * 0.62
      : ufo.phase === 'hover'
        ? 0.68 + Math.sin(nowSec * 5 + ufo.wobblePhase) * 0.1
        : Math.min(1, 0.75 + ufo.phaseTime * 0.8)

  if (coronaStrength > 0.02) {
    const coronaGrad = ctx.createRadialGradient(
      0,
      bellyH * 0.85,
      w * 0.06,
      0,
      bellyH * 1.2,
      w * 0.82,
    )
    coronaGrad.addColorStop(0, `rgba(255, 251, 235, ${0.55 * coronaStrength})`)
    coronaGrad.addColorStop(0.42, `rgba(251, 191, 36, ${0.28 * coronaStrength})`)
    coronaGrad.addColorStop(1, 'rgba(245, 158, 11, 0)')

    ctx.fillStyle = coronaGrad
    ctx.beginPath()
    ctx.ellipse(0, bellyH * 1.05, w * 0.82, Math.max(8, bellyH * 2.1), 0, 0, Math.PI * 2)
    ctx.fill()
  }

  // Seamless one-piece hull — at m = 0 this path, gradient, and shadow match drawPoolLobe 1:1
  ctx.save()
  ctx.shadowColor = `rgba(${Math.round(lerp(245, 251, goldFinishMix))}, ${Math.round(lerp(158, 191, goldFinishMix))}, ${Math.round(lerp(11, 36, goldFinishMix))}, ${lerp(0.5, 0.46, goldFinishMix)})`
  ctx.shadowBlur = lerp(16, 12 * s, m)

  tracePuddleToSaucerPath(ctx, w, crownH, bellyH, m)

  // Interpolate gradient direction from vertical puddle (0, -h -> 0, 0) to angled metallic gold saucer
  const gradX0 = lerp(0, -w * 0.65, goldFinishMix)
  const gradX1 = lerp(0, w * 0.55, goldFinishMix)
  const hullGrad = ctx.createLinearGradient(gradX0, -crownH, gradX1, bellyH)
  hullGrad.addColorStop(0, lerpColor([254, 243, 199], [255, 251, 235], goldFinishMix))
  hullGrad.addColorStop(0.28, lerpColor([251, 191, 36], [252, 211, 77], goldFinishMix))
  hullGrad.addColorStop(0.68, lerpColor([217, 119, 6], [180, 83, 9], goldFinishMix))
  hullGrad.addColorStop(1, lerpColor([120, 53, 15], [69, 26, 3], goldFinishMix))

  ctx.fillStyle = hullGrad
  ctx.fill()
  ctx.restore()

  // Puddle's top specular ridge fades out smoothly as the saucer forms (matches drawPoolLobe at m = 0)
  const puddleSpecAlpha = Math.max(0, 1 - rawM * 2.2) * 0.62
  if (puddleSpecAlpha > 0.01) {
    ctx.beginPath()
    ctx.ellipse(
      -w * 0.08,
      -crownH * 0.68,
      Math.max(4, w * 0.34),
      Math.max(1.2, crownH * 0.16),
      0,
      0,
      Math.PI * 2,
    )
    ctx.fillStyle = `rgba(255, 253, 240, ${puddleSpecAlpha})`
    ctx.fill()
  }

  // Subtle bronze-gold shading crease along the lower underbelly shadow (fades in smoothly)
  if (goldFinishMix > 0.02 && bellyH > 0.5) {
    ctx.beginPath()
    ctx.moveTo(-w * 0.96, bellyH * 0.04)
    ctx.quadraticCurveTo(0, bellyH * 0.56, w * 0.96, bellyH * 0.04)
    ctx.quadraticCurveTo(0, bellyH * 1.02, -w * 0.96, bellyH * 0.04)
    ctx.closePath()
    ctx.fillStyle = `rgba(69, 26, 3, ${0.34 * goldFinishMix})`
    ctx.fill()
  }

  // Soft brushed-gold specular sheen across the rim edge (fades in smoothly from 0)
  if (goldFinishMix > 0.02) {
    ctx.beginPath()
    ctx.moveTo(-w * 0.92, -crownH * 0.04)
    ctx.quadraticCurveTo(0, crownH * 0.14, w * 0.92, -crownH * 0.04)
    ctx.strokeStyle = `rgba(255, 251, 235, ${0.62 * goldFinishMix})`
    ctx.lineWidth = Math.max(0.8, 0.95 * s)
    ctx.stroke()

    // Top crown soft champagne-gold highlight
    ctx.beginPath()
    ctx.ellipse(-w * 0.12, -crownH * 0.82, topFlatW * 0.95, crownH * 0.11, -0.05, 0, Math.PI * 2)
    ctx.fillStyle = `rgba(255, 251, 235, ${0.5 * goldFinishMix})`
    ctx.fill()
  }

  // Iconic dark recessed viewing ports along the upper collar of the Sport Model
  if (m > 0.35) {
    const portAlpha = Math.min(1, (m - 0.35) / 0.45)
    const portOffsets = [-0.52, -0.27, 0, 0.27, 0.52]
    for (let i = 0; i < portOffsets.length; i++) {
      const norm = portOffsets[i]
      const px = norm * shoulderW * 1.15
      const py = -crownH * (0.64 - Math.abs(norm) * 0.1)
      const pw = (2.4 - Math.abs(norm) * 1.1) * s
      const ph = 1.35 * s

      ctx.save()
      ctx.globalAlpha = ufo.alpha * portAlpha * 0.84
      ctx.translate(px, py)
      ctx.rotate(norm * 0.18)
      ctx.fillStyle = '#1c1008'
      ctx.beginPath()
      ctx.roundRect(-pw * 0.5, -ph * 0.5, pw, ph, ph * 0.35)
      ctx.fill()

      // Faint warm golden reflection inside each recessed port
      ctx.fillStyle = 'rgba(254, 243, 199, 0.38)'
      ctx.fillRect(-pw * 0.32, -ph * 0.28, pw * 0.45, ph * 0.24)
      ctx.restore()
    }
  }

  // Three recessed Element-115 gravity amplifier emitters on the flat underbelly
  if (m > 0.4) {
    const emitterAlpha = Math.min(1, (m - 0.4) / 0.4) * coronaStrength
    const emitterX = [-w * 0.28, 0, w * 0.28]
    for (let i = 0; i < emitterX.length; i++) {
      const ex = emitterX[i]
      const ey = bellyH * (i === 1 ? 0.72 : 0.62)
      ctx.beginPath()
      ctx.ellipse(ex, ey, 2.2 * s, 0.9 * s, 0, 0, Math.PI * 2)
      ctx.fillStyle = `rgba(255, 251, 235, ${0.9 * emitterAlpha})`
      ctx.fill()
    }
  }

  ctx.restore()
}

function drawSpark(ctx: CanvasRenderingContext2D, spark: Spark) {
  const t = spark.age / spark.lifetime
  const alpha = Math.max(0, 1 - t)
  if (alpha <= 0.01) return

  ctx.save()
  ctx.globalAlpha = alpha * 0.9
  ctx.fillStyle = t < 0.35 ? '#fffbeb' : '#fbbf24'
  ctx.shadowColor = 'rgba(245, 158, 11, 0.75)'
  ctx.shadowBlur = 6
  ctx.beginPath()
  ctx.arc(spark.x, spark.y, spark.radius * (1 - t * 0.5), 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

export const GoldDripOverlay = forwardRef<GoldDripHandle>(function GoldDripOverlay(_, ref) {
  const [isActive, setIsActive] = useState(false)
  const [reducedGlowRect, setReducedGlowRect] = useState<{
    left: number
    top: number
    width: number
    height: number
    key: number
  } | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rafRef = useRef<number | null>(null)
  const lastTimeRef = useRef<number>(0)
  const reducedTimerRef = useRef<number | null>(null)

  const rimsRef = useRef<RimBead[]>([])
  const tendrilsRef = useRef<Tendril[]>([])
  const dropletsRef = useRef<Droplet[]>([])
  const poolsRef = useRef<PoolLobe[]>([])
  const cardTopPoolsRef = useRef<CardTopPool[]>([])
  const cardRunnersRef = useRef<CardRunner[]>([])
  const ufosRef = useRef<GoldUfo[]>([])
  const sparksRef = useRef<Spark[]>([])
  const poolAnchorXRef = useRef<number | null>(null)
  const obstacleElRef = useRef<HTMLElement | null>(null)
  const obstacleRectRef = useRef<CardObstacle | null>(null)
  const runnerSideToggleRef = useRef<number>(1)
  const isRunningRef = useRef<boolean>(false)

  const syncCanvasSize = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const width = window.innerWidth
    const height = window.innerHeight
    canvas.width = Math.floor(width * dpr)
    canvas.height = Math.floor(height * dpr)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
  }, [])

  const startLoop = useCallback(() => {
    if (rafRef.current !== null) return
    lastTimeRef.current = performance.now()

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTimeRef.current) / 1000))
      lastTimeRef.current = now

      const canvas = canvasRef.current
      if (!canvas) {
        rafRef.current = null
        return
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        rafRef.current = null
        return
      }

      const vw = window.innerWidth
      const vh = window.innerHeight
      ctx.clearRect(0, 0, vw, vh)

      // Keep obstacle card bounds synced in case of resize or layout shift
      let card = obstacleRectRef.current
      if (obstacleElRef.current) {
        const liveRect = obstacleElRef.current.getBoundingClientRect()
        if (liveRect.width > 16 && liveRect.height > 16) {
          card = {
            left: liveRect.left,
            right: liveRect.right,
            top: liveRect.top,
            bottom: liveRect.bottom,
            radius: card?.radius ?? 24,
          }
          obstacleRectRef.current = card
        }
      }

      // 1. Update & draw rim beads
      const rims = rimsRef.current
      for (let i = rims.length - 1; i >= 0; i--) {
        const rim = rims[i]
        rim.age += dt
        if (rim.age >= rim.duration) {
          rims.splice(i, 1)
        } else {
          drawRimBead(ctx, rim)
        }
      }

      // 2. Update & draw viscous tendrils
      const tendrils = tendrilsRef.current
      for (let i = tendrils.length - 1; i >= 0; i--) {
        const t = tendrils[i]
        t.age += dt
        if (t.age < t.delay) continue

        if (!t.retracting) {
          // Viscous stretch that accelerates slightly as gravity pulls the bulb
          const progress = t.length / t.maxLength
          const speedFactor = 0.65 + progress * 0.9
          t.length += t.growSpeed * speedFactor * dt

          if (t.length >= t.maxLength) {
            // Pinch off a falling gold teardrop
            const dropRadius = Math.max(3.6, Math.min(7.5, t.baseWidth * 0.56))
            dropletsRef.current.push({
              x: t.x + Math.sin(t.age * 4.5 + t.wobblePhase) * 1.5,
              y: t.y0 + t.length,
              vx: (Math.random() - 0.5) * 10,
              vy: 45 + Math.random() * 45,
              radius: dropRadius,
              gravity: 840 + Math.random() * 240,
              alpha: 1,
              isSplash: false,
              trailTimer: 0,
            })

            t.dropsRemaining -= 1
            if (t.dropsRemaining > 0) {
              // Snap back partially and build a second smaller drip
              t.length *= 0.38
              t.maxLength *= 0.78
              t.baseWidth *= 0.82
            } else {
              t.retracting = true
            }
          }
        } else {
          t.length = Math.max(0, t.length - 75 * dt)
          t.alpha = Math.max(0, t.alpha - 1.35 * dt)
          if (t.length <= 1 || t.alpha <= 0.01) {
            tendrils.splice(i, 1)
            continue
          }
        }

        drawTendril(ctx, t)
      }

      // 3. Update & draw falling droplets & splash beads
      const droplets = dropletsRef.current
      const pools = poolsRef.current
      const cardTopPools = cardTopPoolsRef.current
      const cardRunners = cardRunnersRef.current

      const spawnCardRunner = (
        obstacle: CardObstacle,
        impactX: number,
        side: -1 | 1,
        dropRadius: number,
      ) => {
        const r = getEffectiveCardRadius(obstacle)
        const startX = Math.max(obstacle.left + r, Math.min(obstacle.right - r, impactX))
        const detachAngle = 1.05 + Math.random() * 0.28
        const totalDist = getCardRunnerTotalDist(obstacle, side, startX, detachAngle)
        cardRunners.push({
          side,
          startX,
          headDist: 0,
          tailDist: 0,
          totalDist,
          detachAngle,
          speed: 115 + Math.random() * 45,
          maxSpeed: 310 + Math.random() * 130,
          thickness: Math.max(3.6, Math.min(6.4, dropRadius * 0.92)),
          dropRadius: Math.max(3.8, Math.min(7.2, dropRadius * (0.9 + Math.random() * 0.16))),
          ribbonLength: 58 + Math.random() * 52,
          hangTime: 0,
          hangDuration: 0.14 + Math.random() * 0.12,
          hasDropped: false,
          alpha: 0.96,
        })
      }

      for (let i = droplets.length - 1; i >= 0; i--) {
        const d = droplets[i]
        d.vy += d.gravity * dt
        d.x += d.vx * dt
        d.y += d.vy * dt

        // Main droplets shed occasional shimmering micro-beads
        if (!d.isSplash && d.radius > 4.2 && d.vy > 220) {
          d.trailTimer += dt
          if (d.trailTimer > 0.11 && Math.random() < 0.45) {
            d.trailTimer = 0
            droplets.push({
              x: d.x + (Math.random() - 0.5) * 2,
              y: d.y - d.radius * 1.6,
              vx: (Math.random() - 0.5) * 8,
              vy: d.vy * 0.35,
              radius: 1.6 + Math.random() * 1.2,
              gravity: 650,
              alpha: 0.85,
              isSplash: true,
              trailTimer: 0,
              bypassObstacle: d.bypassObstacle,
            })
          }
        }

        // Physical collision with the top of the profile card
        if (
          card &&
          !d.bypassObstacle &&
          d.vy > 0 &&
          d.y + d.radius >= card.top &&
          d.y - d.radius <= card.top + 28 &&
          d.x >= card.left - 2 &&
          d.x <= card.right + 2
        ) {
          if (!d.isSplash) {
            const cardR = getEffectiveCardRadius(card)
            const clampedX = Math.max(card.left + cardR, Math.min(card.right - cardR, d.x))

            // Tiny molten splash beads bouncing off the top glass edge
            const splashCount = 2 + Math.floor(Math.random() * 2)
            for (let s = 0; s < splashCount; s++) {
              const angle = -Math.PI * (0.18 + Math.random() * 0.64)
              const speed = 75 + Math.random() * 105
              droplets.push({
                x: d.x + (Math.random() - 0.5) * 4,
                y: card.top - 2,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                radius: 1.4 + Math.random() * 1.3,
                gravity: 880,
                alpha: 0.92,
                isSplash: true,
                trailTimer: 0,
              })
            }

            // Build molten gold puddle along the top edge of the card
            const existingTop = cardTopPools.find((p) => Math.abs(p.x - clampedX) < 58)
            if (existingTop) {
              existingTop.targetWidth = Math.min(
                (card.right - card.left) * 0.82,
                existingTop.targetWidth + d.radius * 4.2,
              )
              existingTop.targetHeight = Math.min(11, existingTop.targetHeight + d.radius * 0.45)
              existingTop.lastFedAge = existingTop.age
              existingTop.alpha = Math.min(0.96, existingTop.alpha + 0.18)
            } else {
              cardTopPools.push({
                x: clampedX,
                width: d.radius * 3.8,
                targetWidth: 34 + d.radius * 5,
                height: 2.8,
                targetHeight: 5 + d.radius * 0.55,
                age: 0,
                lastFedAge: 0,
                alpha: 0.94,
              })
            }

            // Flow outward toward the nearest edge (alternating near center for balanced sides)
            const cardCenter = (card.left + card.right) * 0.5
            let primarySide: -1 | 1
            if (Math.abs(d.x - cardCenter) < (card.right - card.left) * 0.14) {
              runnerSideToggleRef.current = -runnerSideToggleRef.current
              primarySide = runnerSideToggleRef.current < 0 ? -1 : 1
            } else {
              primarySide = d.x < cardCenter ? -1 : 1
            }
            spawnCardRunner(card, clampedX, primarySide, d.radius)

            // Heavier impacts split a smaller secondary stream toward the opposite side
            if (d.radius > 5.3 && Math.random() < 0.45) {
              spawnCardRunner(
                card,
                clampedX,
                (primarySide * -1) as -1 | 1,
                Math.max(3.8, d.radius * 0.78),
              )
            }
          }

          droplets.splice(i, 1)
          continue
        }

        // Hit the bottom of the viewport
        if (d.y + d.radius >= vh) {
          if (!d.isSplash) {
            // Spawn tiny molten splash beads
            const splashCount = 3 + Math.floor(Math.random() * 3)
            for (let s = 0; s < splashCount; s++) {
              const angle = -Math.PI * (0.2 + Math.random() * 0.6)
              const speed = 95 + Math.random() * 145
              droplets.push({
                x: d.x + (Math.random() - 0.5) * 6,
                y: vh - 4,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                radius: 1.7 + Math.random() * 1.7,
                gravity: 920,
                alpha: 0.95,
                isSplash: true,
                trailTimer: 0,
                bypassObstacle: true,
              })
            }

            // Merge all landed drops under the logo into one stationary molten gold puddle
            const anchorX = poolAnchorXRef.current ?? d.x
            const existing = pools.find((p) => !p.morphingIntoUfo && Math.abs(p.x - anchorX) < 260)
            if (existing) {
              existing.targetWidth = Math.min(280, existing.targetWidth + d.radius * 5.2)
              existing.targetHeight = Math.min(30, existing.targetHeight + d.radius * 0.65)
              existing.lastFedAge = existing.age
              existing.alpha = Math.min(0.98, existing.alpha + 0.2)
            } else {
              pools.push({
                x: anchorX,
                width: d.radius * 4.5,
                targetWidth: 72 + d.radius * 6,
                height: 4.5,
                targetHeight: 9 + d.radius * 0.9,
                age: 0,
                lastFedAge: 0,
                alpha: 0.95,
                morphingIntoUfo: false,
              })
            }
          }
          droplets.splice(i, 1)
          continue
        }

        const stretch = d.isSplash ? 0.1 : Math.min(1.6, d.vy / 650)
        drawTeardrop(ctx, d.x, d.y, d.radius, stretch, d.alpha)
      }

      // 3b. Update & draw molten gold pooling on top of the profile card and running around its sides
      const hasIncomingCardDrops =
        tendrils.some((t) => !t.retracting) ||
        droplets.some((d) => !d.isSplash && !d.bypassObstacle)

      if (card) {
        for (let i = cardTopPools.length - 1; i >= 0; i--) {
          const tp = cardTopPools[i]
          tp.age += dt
          tp.width += (tp.targetWidth - tp.width) * Math.min(1, dt * 5)

          const idleTime = tp.age - tp.lastFedAge
          if (!hasIncomingCardDrops && idleTime > 0.35) {
            tp.height = Math.max(0, tp.height - 5.2 * dt)
            tp.alpha = Math.max(0, tp.alpha - 0.72 * dt)
          } else {
            tp.height += (tp.targetHeight - tp.height) * Math.min(1, dt * 6)
          }

          if (tp.alpha <= 0.01 || tp.height <= 0.2) {
            cardTopPools.splice(i, 1)
          } else {
            drawCardTopPool(ctx, tp, card)
          }
        }

        for (let i = cardRunners.length - 1; i >= 0; i--) {
          const r = cardRunners[i]
          if (!r.hasDropped) {
            if (r.headDist < r.totalDist) {
              const sample = sampleCardPerimeter(card, r.side, r.startX, r.headDist)
              if (sample.slopeY > 0.08) {
                r.speed = Math.min(r.maxSpeed, r.speed + (260 + sample.slopeY * 540) * dt)
              } else {
                r.speed = Math.max(105, r.speed * (1 - 0.35 * dt))
              }
              r.headDist = Math.min(r.totalDist, r.headDist + r.speed * dt)
              r.tailDist = Math.max(r.tailDist, r.headDist - r.ribbonLength)
            } else {
              // Swell briefly into a hanging teardrop at the bottom corner, then pinch off
              r.hangTime += dt
              r.tailDist = Math.min(r.headDist, r.tailDist + 85 * dt)
              if (r.hangTime >= r.hangDuration) {
                const detachPt = sampleCardPerimeter(card, r.side, r.startX, r.totalDist)
                const outward = r.thickness * 0.25
                droplets.push({
                  x: detachPt.x + detachPt.nx * outward,
                  y: detachPt.y + detachPt.ny * outward + r.dropRadius * 1.4,
                  vx: -r.side * (8 + Math.random() * 14),
                  vy: 55 + Math.random() * 40,
                  radius: r.dropRadius,
                  gravity: 880 + Math.random() * 200,
                  alpha: 1,
                  isSplash: false,
                  trailTimer: 0,
                  bypassObstacle: true,
                })
                r.hasDropped = true
              }
            }
          } else {
            // Drain the trailing ribbon down the side and fade cleanly
            r.tailDist = Math.min(r.headDist, r.tailDist + 240 * dt)
            r.alpha = Math.max(0, r.alpha - 1.65 * dt)
            if (r.alpha <= 0.01 || r.headDist - r.tailDist <= 1) {
              cardRunners.splice(i, 1)
              continue
            }
          }

          drawCardRunner(ctx, r, card)
        }
      } else {
        cardTopPools.length = 0
        cardRunners.length = 0
      }

      // 4. Update & draw bottom gold pools; once drips finish, morph the pool into one big gold UFO
      const hasPendingMainDrips =
        tendrils.some((t) => !t.retracting) ||
        droplets.some((d) => !d.isSplash) ||
        cardRunners.some((r) => !r.hasDropped)

      for (let i = pools.length - 1; i >= 0; i--) {
        const pool = pools[i]
        pool.age += dt

        if (!pool.morphingIntoUfo) {
          pool.width += (pool.targetWidth - pool.width) * Math.min(1, dt * 4.5)
          pool.height += (pool.targetHeight - pool.height) * Math.min(1, dt * 5.5)

          const idleTime = pool.age - pool.lastFedAge
          if (!hasPendingMainDrips && idleTime > 1.1) {
            const flyDir = pool.x < vw * 0.5 ? 1 : -1
            const startY = vh + 2
            ufosRef.current.push({
              x: pool.x,
              y: startY,
              startY,
              hoverY: vh - 86,
              startHalfW: Math.max(36, pool.width * 0.5),
              startCrownH: Math.max(10, pool.height),
              vx: 0,
              vy: 0,
              ax: flyDir * 420,
              ay: -340,
              scale: 3.6,
              morph: 0,
              phase: 'morph',
              phaseTime: 0,
              hoverDuration: 0.45,
              tilt: 0,
              targetTilt: flyDir * 0.36,
              wobblePhase: Math.random() * Math.PI * 2,
              sparkTimer: 0,
              alpha: pool.alpha,
            })
            // Hand off seamlessly to the morphing UFO (zero overlap / pop)
            pools.splice(i, 1)
            continue
          }
        }

        if (pool.alpha <= 0.01) {
          pools.splice(i, 1)
        } else {
          drawPoolLobe(ctx, pool, vh)
        }
      }

      // 5. Update & draw UFO stardust sparks
      const sparks = sparksRef.current
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i]
        sp.age += dt
        sp.x += sp.vx * dt
        sp.y += sp.vy * dt
        sp.vx *= 0.96
        sp.vy *= 0.96
        if (sp.age >= sp.lifetime) {
          sparks.splice(i, 1)
        } else {
          drawSpark(ctx, sp)
        }
      }

      // 6. Update & draw the big gold UFO
      const ufos = ufosRef.current
      const nowSec = now / 1000
      for (let i = ufos.length - 1; i >= 0; i--) {
        const ufo = ufos[i]
        ufo.phaseTime += dt

        if (ufo.phase === 'morph') {
          const morphDuration = 1.45
          ufo.morph = Math.min(1, ufo.phaseTime / morphDuration)
          ufo.alpha = Math.min(1, ufo.alpha + dt * 0.3)
          // Smoothly lift off the bottom edge with an S-curve as the puddle reshapes into the saucer
          const liftProgress = easeInOutCubic(Math.min(1, Math.max(0, (ufo.morph - 0.12) / 0.88)))
          ufo.y = ufo.startY + (ufo.hoverY - ufo.startY) * liftProgress
          ufo.tilt = Math.sin(ufo.phaseTime * 4 + ufo.wobblePhase) * 0.035 * liftProgress
          if (ufo.phaseTime >= morphDuration) {
            ufo.phase = 'hover'
            ufo.phaseTime = 0
            ufo.vy = 0
          }
        } else if (ufo.phase === 'hover') {
          // Dramatic hover wobble with tractor beam glowing before takeoff
          ufo.x += Math.sin(nowSec * 6 + ufo.wobblePhase) * 22 * dt
          ufo.y += Math.cos(nowSec * 4.5 + ufo.wobblePhase) * 16 * dt
          ufo.tilt += (Math.sin(nowSec * 5 + ufo.wobblePhase) * 0.07 - ufo.tilt) * Math.min(1, dt * 7)
          if (ufo.phaseTime >= ufo.hoverDuration) {
            ufo.phase = 'fly'
            ufo.phaseTime = 0
            ufo.vx = Math.sign(ufo.ax) * 65
            ufo.vy = -60
          }
        } else {
          // Rapidly increasing velocity (exponential gravity-drive thrust)
          const thrustBoost = 1 + Math.pow(ufo.phaseTime * 2.4, 2.2)
          ufo.vx += ufo.ax * thrustBoost * dt
          ufo.vy += ufo.ay * thrustBoost * dt
          ufo.x += ufo.vx * dt
          ufo.y += ufo.vy * dt
          ufo.tilt += (ufo.targetTilt - ufo.tilt) * Math.min(1, dt * 6.5)

          // Emit radiant gold corona sparks as velocity climbs
          ufo.sparkTimer += dt
          if (ufo.sparkTimer > 0.018) {
            ufo.sparkTimer = 0
            sparks.push({
              x: ufo.x - Math.sign(ufo.vx) * 10 * ufo.scale + (Math.random() - 0.5) * 16,
              y: ufo.y + 4 * ufo.scale + (Math.random() - 0.5) * 8,
              vx: -ufo.vx * 0.1 + (Math.random() - 0.5) * 28,
              vy: -ufo.vy * 0.08 + 14 + Math.random() * 20,
              radius: (1.4 + Math.random() * 1.6) * Math.min(1.8, ufo.scale * 0.55),
              age: 0,
              lifetime: 0.42 + Math.random() * 0.22,
            })
          }

          // Remove once cleanly past the viewport edges
          const margin = 220
          if (ufo.y < -margin || ufo.x < -margin || ufo.x > vw + margin) {
            ufos.splice(i, 1)
            continue
          }
        }

        drawSportModelUfo(ctx, ufo, nowSec)
      }

      // Stop loop and unmount canvas once all particles are finished
      if (
        rims.length === 0 &&
        tendrils.length === 0 &&
        droplets.length === 0 &&
        pools.length === 0 &&
        cardTopPools.length === 0 &&
        cardRunners.length === 0 &&
        ufos.length === 0 &&
        sparks.length === 0
      ) {
        rafRef.current = null
        isRunningRef.current = false
        obstacleElRef.current = null
        obstacleRectRef.current = null
        setIsActive(false)
        return
      }

      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
  }, [])

  useEffect(() => {
    if (!isActive) return
    syncCanvasSize()
    startLoop()
    window.addEventListener('resize', syncCanvasSize)
    return () => {
      window.removeEventListener('resize', syncCanvasSize)
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [isActive, syncCanvasSize, startLoop])

  useEffect(() => {
    return () => {
      if (reducedTimerRef.current !== null) {
        window.clearTimeout(reducedTimerRef.current)
      }
    }
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      trigger(sourceRect: DOMRect) {
        if (typeof window === 'undefined') return
        if (isRunningRef.current) return
        isRunningRef.current = true

        // Respect prefers-reduced-motion with a gentle static golden aura pulse
        const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        if (prefersReduced) {
          if (reducedTimerRef.current !== null) {
            window.clearTimeout(reducedTimerRef.current)
          }
          setReducedGlowRect({
            left: sourceRect.left,
            top: sourceRect.top,
            width: sourceRect.width,
            height: sourceRect.height,
            key: Date.now(),
          })
          reducedTimerRef.current = window.setTimeout(() => {
            setReducedGlowRect(null)
            reducedTimerRef.current = null
            isRunningRef.current = false
          }, 900)
          return
        }

        const padX = sourceRect.width * 0.08
        const left = sourceRect.left + padX
        const right = sourceRect.right - padX
        const span = Math.max(24, right - left)
        const originY = sourceRect.bottom - sourceRect.height * 0.16
        poolAnchorXRef.current = (sourceRect.left + sourceRect.right) / 2

        // Locate the profile card directly below the logo so drips physically land & flow around it
        obstacleElRef.current = null
        obstacleRectRef.current = null
        cardTopPoolsRef.current = []
        cardRunnersRef.current = []
        const obstacleEl = document.querySelector<HTMLElement>('[data-gold-drip-obstacle]')
        if (obstacleEl) {
          const rect = obstacleEl.getBoundingClientRect()
          if (
            rect.width > 16 &&
            rect.height > 16 &&
            rect.top > originY + 4 &&
            rect.bottom < window.innerHeight - 16 &&
            rect.left < right &&
            rect.right > left
          ) {
            const parsedRadius = parseFloat(window.getComputedStyle(obstacleEl).borderTopLeftRadius)
            obstacleElRef.current = obstacleEl
            obstacleRectRef.current = {
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
              radius: Number.isFinite(parsedRadius) && parsedRadius > 0 ? parsedRadius : 24,
            }
          }
        }

        const obstacleTop = obstacleRectRef.current?.top ?? null

        rimsRef.current.push({
          left,
          right,
          y: originY,
          age: 0,
          duration: 1.9,
        })

        // Spawn 8 staggered viscous tendrils across the bottom edge of the logo
        const count = 8
        for (let i = 0; i < count; i++) {
          const frac = (i + 0.5) / count
          const jitter = (Math.random() - 0.5) * (span / count) * 0.55
          const x = left + span * frac + jitter
          const isHeavy = i % 3 === 1
          const rawMaxLength = (isHeavy ? 62 : 36) + Math.random() * 58
          const maxLength =
            obstacleTop !== null
              ? Math.max(12, Math.min(rawMaxLength, obstacleTop - originY - 8))
              : rawMaxLength
          tendrilsRef.current.push({
            x,
            y0: originY,
            baseWidth: isHeavy ? 9 + Math.random() * 4 : 6 + Math.random() * 3.5,
            length: 2,
            maxLength,
            growSpeed: 58 + Math.random() * 55,
            delay: Math.random() * 0.42,
            age: 0,
            dropsRemaining: isHeavy ? 2 : 1,
            retracting: false,
            alpha: 0.98,
            wobblePhase: Math.random() * Math.PI * 2,
          })
        }

        if (!isActive) {
          setIsActive(true)
        } else {
          startLoop()
        }
      },
    }),
    [isActive, startLoop],
  )

  return (
    <>
      {isActive && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-50"
        />
      )}
      {reducedGlowRect && (
        <div
          key={reducedGlowRect.key}
          aria-hidden="true"
          className="pointer-events-none fixed z-50 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(251,191,36,0.55)_0%,rgba(245,158,11,0.22)_50%,transparent_75%)] blur-md transition-opacity duration-700"
          style={{
            left: reducedGlowRect.left - 12,
            top: reducedGlowRect.top - 6,
            width: reducedGlowRect.width + 24,
            height: reducedGlowRect.height + 12,
          }}
        />
      )}
    </>
  )
})
