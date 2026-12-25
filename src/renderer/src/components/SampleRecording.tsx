import { cn } from '@renderer/lib/cn'

const GAME = { x: 195, y: 0, w: 304, h: 360 }
const CAM = { x: 20, y: 240, w: 165, h: 96 }

/** The same corner shape as the crop frames in the editor. */
function Frame({ rect, color, label }: { rect: typeof GAME; color: string; label: string }) {
  const { x, y, w, h } = rect
  const l = x - 3
  const t = y - 3
  const r = x + w + 3
  const b = y + h + 3
  const corners = `M${l} ${t + 18}V${t + 5}Q${l} ${t} ${l + 5} ${t}H${l + 18}M${r - 18} ${t}H${r - 5}Q${r} ${t} ${r} ${t + 5}V${t + 18}` +
    `M${r} ${b - 18}V${b - 5}Q${r} ${b} ${r - 5} ${b}H${r - 18}M${l + 18} ${b}H${l + 5}Q${l} ${b} ${l} ${b - 5}V${b - 18}`
  return (
    <g fill="none">
      <rect {...{ x, y }} width={w} height={h} stroke={color} strokeOpacity=".6" />
      <path d={corners} stroke="#05080c" strokeOpacity=".5" strokeWidth="6" />
      <path d={corners} stroke={color} strokeWidth="4" />
      <rect x={x + 8} y={y + 8} width={label.length * 7 + 14} height="18" rx="3" fill={color} />
      <text x={x + 14} y={y + 21} fill="var(--accent-foreground)" fontSize="12" fontWeight="600">{label}</text>
    </g>
  )
}

function Play() {
  return (
    <>
      <path fill="#b7cfd5" d="M0 0H640V360H0Z" />
      <path fill="#79919e" d="M0 130 90 54 180 134 270 72 355 135 500 40 640 167V360H0Z" />
      <path fill="#3c4b5c" d="M0 93 220 156H420L640 80V360H0Z" />
      <path fill="#647584" d="M0 369 220 210H420L640 369Z" />
      <path fill="none" stroke="#98a5b0" strokeWidth="2" d="M220 210 0 369M260 210 157 360M380 210 483 360M420 210 640 369M0 315H640M0 250H640" />
      <circle cx="337" cy="145" r="13" fill="#ec565a" />
      <rect x="320" y="160" width="34" height="58" rx="16" fill="#ec565a" />
      <path stroke="#fff" strokeWidth="3" d="M326 180H348M337 169V191" />
      <path fill="#1e2430" d="M364 380 355 280 386 260 446 286 536 380Z" />
      <path fill="#8893a3" d="M355 280 386 260 446 286 390 305Z" />
      <rect x="532" y="14" width="94" height="62" fill="#10161f" fillOpacity=".9" />
      <path fill="none" stroke="#5b6b7d" strokeWidth="4" d="M540 60 566 38 590 50 616 24" />
      <circle cx="566" cy="38" r="4" fill="#fff" />
    </>
  )
}

function Camera() {
  return (
    <>
      <path fill="#443953" d="M20 240H185V336H20Z" />
      <path fill="#9678bf" d="M20 240H65L30 336H20Z" />
      <g transform="translate(20 240) scale(1.03 .96)">
        <ellipse cx="80" cy="102" rx="54" ry="38" fill="#161c2b" />
        <ellipse cx="80" cy="47" rx="25" ry="32" fill="#db9977" />
        <path fill="#241f30" d="M53 52Q40 0 87 10 116 12 105 36L74 28Z" />
        <path fill="none" stroke="#8095b9" strokeWidth="8" d="M50 57V38A30 30 0 0 1 110 38V57" />
      </g>
    </>
  )
}

/** A drawn recording that shows what Clip2Short frames: the play and the camera. */
export function SampleRecording({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 640 360" aria-hidden="true" className={cn('block overflow-visible', className)}>
      <defs>
        <clipPath id="sample-screen"><rect width="640" height="360" rx="6" /></clipPath>
        <clipPath id="sample-cam"><rect {...CAM} width={CAM.w} height={CAM.h} /></clipPath>
      </defs>
      <g clipPath="url(#sample-screen)">
        <Play />
        <path fill="#0a0e14" fillOpacity=".5" fillRule="evenodd"
          d={`M0 0H640V360H0ZM${GAME.x} 0V360H${GAME.x + GAME.w}V0Z`} />
        <g clipPath="url(#sample-cam)"><Camera /></g>
      </g>
      <Frame rect={GAME} color="var(--accent)" label="Gameplay" />
      <Frame rect={CAM} color="var(--facecam)" label="Cam" />
    </svg>
  )
}

const box = ({ x, y, w, h }: typeof GAME) => `${x} ${y} ${w} ${h}`

/** The Short made from the frames above, in the Split layout. */
export function SampleShort({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 202.5 360" aria-hidden="true" className={cn('block', className)}>
      <svg width="202.5" height="120" viewBox={box(CAM)} preserveAspectRatio="xMidYMid slice"><Camera /></svg>
      <svg y="120" width="202.5" height="240" viewBox={box(GAME)} preserveAspectRatio="xMidYMid slice"><Play /></svg>
    </svg>
  )
}
