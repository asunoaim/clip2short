import { Activity, memo, useRef, useState, type ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { ChevronDown, Ellipsis, FileText, FolderOpen, Headphones, Mic, Volume2, VolumeX, X } from 'lucide-react'
import type {
  AudioMixEntry,
  ClipMetadata,
  EngineCapabilities,
  ExportSettings,
  LayoutConfig
} from '@shared/types'
import { exportFrameRates } from '@shared/types'
import { MIN_VIDEO_MBPS, estimateExportSize, qualityFor, qualityRange } from '@shared/quality'
import { exportAudioTracks, formatEncoderLabel } from '@shared/ffmpeg-args'
import { mixNeedsLimiter } from '@shared/audio-analysis'
import { formatFileSize, formatShortDuration } from '@shared/timecode'
import { MAX_HUD_CUTOUTS } from '@shared/hud'
import { layoutShowsCam } from '@shared/layout'
import { trackSubtitle } from '../lib/audioLabels'
import { framingHelp } from '../lib/layoutLabels'
import { navigateOptions } from '../lib/editorKeys'
import { cn } from '@renderer/lib/cn'
import { HairlineSlider, SliderInput } from './HairlineSlider'
import { useInlineHelp } from './useInlineHelp'
import { optionPill, panelTab, panelTabs, textLink } from './StatusPrimitives'

export type InspectorTab = 'layout' | 'captions' | 'export'
/** 'same': the search found the box that is already framed */
export type FacecamStatus = 'idle' | 'searching' | 'none' | 'suggested' | 'same'

interface InspectorProps {
  activeTab: InspectorTab
  onSelectTab: (tab: InspectorTab) => void
  captionsPanel: ReactNode
  captionTabStatus: { percent: number } | 'partial' | null
  layout: LayoutConfig
  metadata: ClipMetadata
  trackNames: Record<number, string>
  initialMix?: AudioMixEntry[]
  audioMix: AudioMixEntry[]
  soloTrack: number | null
  onSoloTrack?: (index: number | null) => void
  captionSourceIndex: number
  exportSettings: ExportSettings
  exportDurationSec: number
  capabilities: EngineCapabilities | null
  facecamStatus: FacecamStatus
  onFindFacecam: () => void
  onApplySuggestedCam: () => void
  onDismissSuggestedCam: () => void
  /** Where the current, still unchanged crop came from (null once the user changes it) */
  framingNote: 'restored' | 'facecam' | 'preset' | null
  onResetFraming: () => void
  selectedHudId: string | null
  onSelectHud: (id: string | null) => void
  onAddHud: () => void
  onRemoveHud: (id: string) => void
  onLayoutLiveChange: (next: LayoutConfig) => void
  onLayoutCommit: (next: LayoutConfig) => void
  onAudioMixLive: (next: AudioMixEntry[]) => void
  onAudioMixChange: (next: AudioMixEntry[]) => void
  onExportSettingsChange: (next: ExportSettings) => void
  onPickOutputFolder: () => void
  onClearOutputFolder: () => void
  onSelectCaptionSource: (audioIndex: number) => void
  preparing: boolean
}

function frameRateHint(sourceFps: number, canExport120: boolean): string {
  if (canExport120) {
    return Math.round(sourceFps) === 120
      ? '120 fps matches your recording.'
      : '120 fps keeps more motion detail than 60 fps.'
  }
  const tip = sourceFps > 30.5
    ? 'Choose 60 fps for smoother motion.'
    : 'Choose 30 fps for this recording. A higher frame rate cannot add motion detail.'
  return tip + ' To export at 120 fps, record at 120 fps or higher.'
}

function QualityControl({ metadata, audioMix, exportDurationSec, exportSettings, onExportSettingsChange }: Pick<
  InspectorProps, 'metadata' | 'audioMix' | 'exportDurationSec' | 'exportSettings' | 'onExportSettingsChange'
>) {
  const { fps, bitrateMbps, qualityRatio } = exportSettings
  const { recommended, warnBelow } = qualityRange(metadata, fps)
  const qualityHelp = useInlineHelp('Quality',
    'Move the slider left for a smaller file or right to keep more detail in fast motion. The final file size can vary.')
  const slider = useRef<HTMLInputElement>(null)
  // Older drafts can start above today's recommendation. Keep the scale still during a drag.
  const [maximum, setMaximum] = useState(Math.max(bitrateMbps, recommended))
  const hasAudio = exportAudioTracks(metadata.audioTracks.length, audioMix).length > 0
  const { bytes, savingsPercent } = estimateExportSize(exportDurationSec, bitrateMbps, recommended, hasAudio)
  const size = formatFileSize(bytes, { approximate: true })
  const warning = bitrateMbps < warnBelow ? 'Fast motion may look blocky.' : ''
  let hint: string
  if (bitrateMbps < recommended) {
    hint = `${savingsPercent}% smaller than the recommended ${recommended} Mbps.`
  } else if (bitrateMbps > recommended) {
    hint = `This draft exceeds the recommended ${recommended} Mbps.`
  } else if (qualityRatio !== 1) {
    hint = 'Matches the recommended rate.'
  } else {
    hint = metadata.videoBitrateBps ? 'Recommended for this recording.' : `Recommended for ${fps} fps.`
  }

  const reset = () => {
    setMaximum(recommended)
    onExportSettingsChange({ ...exportSettings, ...qualityFor(metadata, fps) })
    requestAnimationFrame(() => slider.current?.focus())
  }
  const setQuality = (value: number) => {
    const next = value > recommended
      ? { bitrateMbps: value, qualityRatio: undefined }
      : qualityFor(metadata, fps, value / recommended)
    onExportSettingsChange({ ...exportSettings, ...next })
  }

  return (
    <section className="border-t border-[var(--border-hairline)] pt-3 tabular-nums">
      <div className="flex h-6 items-center justify-between">
        <div className="flex items-center gap-1">
          <h2 className="font-medium text-[var(--text-primary)]">Quality</h2>
          {qualityHelp.button}
        </div>
        {qualityRatio !== 1 && (
          <button type="button" className="h-6 text-[var(--accent)] hover:underline" onClick={reset}>
            Use recommended
          </button>
        )}
      </div>
      {qualityHelp.description}
      <div className="flex items-baseline justify-between gap-2">
        <span>
          <span className="text-[var(--text-primary)]">Estimated {size}</span> for {formatShortDuration(exportDurationSec)}
        </span>
        <span className="shrink-0 text-[var(--text-primary)]" title="Target video data rate in megabits per second">
          {bitrateMbps} Mbps
        </span>
      </div>
      <SliderInput
        inputRef={slider}
        label="Quality"
        value={bitrateMbps}
        min={MIN_VIDEO_MBPS}
        max={maximum}
        step={1}
        warnBelow={warnBelow}
        defaultValue={recommended}
        display={[`${bitrateMbps} Mbps, estimated ${size}.`, hint, warning].filter(Boolean).join(' ')}
        onChange={setQuality}
        onCommit={(value) => { if (value <= recommended) setMaximum(recommended) }}
      />
      <div className="flex justify-between">
        <span>Smaller file</span>
        <span>{maximum > recommended ? 'Saved setting' : 'More detail'}</span>
      </div>
      <p className="mt-2 text-pretty">{hint}</p>
      {warning && <p className="text-[var(--warning)]">{warning}</p>}
    </section>
  )
}

const smallButton =
  'pressable inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded border border-[var(--border-strong)] px-2 text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'

const subtleButton =
  'pressable inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded border border-[var(--border-hairline)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-45'

const trackAction =
  'flex min-h-8 w-full items-center gap-2 rounded px-1 text-left enabled:hover:bg-[var(--surface-hover)] disabled:text-[var(--text-secondary)]'

const trackIconButton = (active: boolean) =>
  cn(
    'pressable inline-flex size-6 shrink-0 items-center justify-center rounded',
    active
      ? 'bg-[var(--surface-raised)] text-[var(--accent)]'
      : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
  )

function TrackOptions({ name, title, audioIndex, solo, onSoloTrack, isCaptionSource, onSelectCaptionSource }: {
  name: string
  title: string
  audioIndex: number
  solo: boolean
  onSoloTrack?: InspectorProps['onSoloTrack']
  isCaptionSource: boolean
  onSelectCaptionSource?: InspectorProps['onSelectCaptionSource']
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={name + ' options'}
        title="Track details and options"
        className={trackIconButton(solo)}
      >
        {solo ? <Headphones className="size-4" /> : <Ellipsis className="size-4" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
          <Popover.Popup
            data-track-options=""
            className="max-h-[var(--available-height)] w-64 overflow-y-auto rounded-md border border-[var(--border-strong)] bg-[var(--surface-base)] p-2 text-[12px] text-[var(--text-primary)] shadow-lg"
          >
            <div className="flex items-center justify-between">
              <Popover.Title className="px-1 font-medium">{name}</Popover.Title>
              <Popover.Close aria-label="Close track options" className={trackIconButton(false)}>
                <X className="size-4" />
              </Popover.Close>
            </div>
            <Popover.Description className="px-1 py-1 text-[var(--text-secondary)] [overflow-wrap:anywhere]">
              {title}
            </Popover.Description>
            {onSoloTrack && (
              <Popover.Close className={trackAction}
                onClick={() => onSoloTrack(solo ? null : audioIndex)}>
                <Headphones className="size-4" />
                {solo ? 'Hear full mix' : 'Solo in preview'}
              </Popover.Close>
            )}
            {onSelectCaptionSource && (
              <Popover.Close className={trackAction} disabled={isCaptionSource}
                onClick={() => onSelectCaptionSource(audioIndex)}>
                <Mic className="size-4" />
                {isCaptionSource ? 'Selected for captions and pauses' : 'Use for captions and pauses'}
              </Popover.Close>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export const Inspector = memo(function Inspector({
  activeTab, onSelectTab, captionsPanel, captionTabStatus,
  layout, metadata, trackNames, audioMix, initialMix, soloTrack, onSoloTrack,
  captionSourceIndex, exportSettings, exportDurationSec, capabilities,
  facecamStatus, onFindFacecam, onApplySuggestedCam, onDismissSuggestedCam, framingNote, onResetFraming,
  selectedHudId, onSelectHud, onAddHud, onRemoveHud,
  onLayoutLiveChange, onLayoutCommit, onAudioMixLive, onAudioMixChange,
  onExportSettingsChange, onPickOutputFolder, onClearOutputFolder, onSelectCaptionSource, preparing
}: InspectorProps) {
  const framing = useInlineHelp('Framing', framingHelp(layout))
  const cutouts = useInlineHelp('Screen cutouts',
    'Choose Add cutout. Drag Cutout 1 over a score or minimap on the original video. Then move Place 1 where you want it in the Short.')
  const [optionsOpen, setOptionsOpen] = useState(false)
  const hudCutouts = layout.hudCutouts ?? []
  const usesFacecam = layoutShowsCam(layout)
  const suggesting = facecamStatus === 'suggested'
  const showCaptionPartial = captionTabStatus === 'partial'

  const canResetMix = initialMix?.some((item) => {
    const current = audioMix.find((m) => m.audioIndex === item.audioIndex)
    return current?.enabled !== item.enabled || current?.gain !== item.gain
  })

  const toggleTrack = (audioIndex: number) =>
    onAudioMixChange(audioMix.map((entry) => (entry.audioIndex === audioIndex ? { ...entry, enabled: !entry.enabled } : entry)))

  const updateTrackGain = (audioIndex: number, gain: number, commit = false) =>
    (commit ? onAudioMixChange : onAudioMixLive)(
      audioMix.map((entry) => (entry.audioIndex === audioIndex ? { ...entry, gain } : entry))
    )

  const { fps: sourceFps, audioTracks } = metadata
  const audioHelp = useInlineHelp('Audio mix', [
    'Volume and mute affect the export.',
    mixNeedsLimiter(audioMix) && 'If this mix gets too loud, Clip2Short turns down the peaks so they don’t crackle.',
    initialMix?.some((m) => !m.enabled) ? 'The starting mix uses the combined track to avoid echo.'
      : initialMix?.some((m) => m.gain === 0.63) && 'Game starts at 63% so speech is easier to hear.'
  ].filter(Boolean).join(' '))
  const { qualityRatio } = exportSettings
  const frameRates = exportFrameRates(sourceFps)
  const frameRate = useInlineHelp('Frame rate', frameRateHint(sourceFps, frameRates.includes(120)) +
    ' This only changes the exported video. The preview inside the app may run at 30 fps to stay smooth.')
  const folder = useInlineHelp('Export folder',
    'Choose a folder for future exports. If a filename already exists, Clip2Short adds a number to keep both videos.')

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-[var(--border-hairline)] bg-[var(--surface-base)] p-3">
      <div
        role="tablist"
        aria-label="Inspector sections"
        onKeyDown={navigateOptions}
        className={cn(panelTabs, 'mb-3 grid-cols-3')}
      >
        {(
          [
            ['layout', 'Video & audio'],
            ['captions', 'Captions'],
            ['export', 'Export']
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            tabIndex={activeTab === id ? 0 : -1}
            aria-selected={activeTab === id}
            title={id === 'captions' && showCaptionPartial ? 'Trim extends past transcribed captions' : undefined}
            onClick={() => onSelectTab(id)}
            className={panelTab}
          >
            {id === 'captions' ? (
              <>
                <span>{label}</span>
                {captionTabStatus && typeof captionTabStatus === 'object' && (
                  <span className="tabular-nums text-[var(--text-primary)]">
                    {captionTabStatus.percent}%
                  </span>
                )}
                {showCaptionPartial && <span className="text-[var(--warning)]">Partial</span>}
              </>
            ) : (
              label
            )}
          </button>
        ))}
      </div>

      <Activity mode={activeTab === 'captions' ? 'visible' : 'hidden'}>{captionsPanel}</Activity>

      {activeTab === 'layout' && (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden -ml-1 px-1 pb-1 [scrollbar-width:thin]">
          <section>
            <div className="flex flex-wrap items-center gap-1">
              <div className="mr-auto flex items-center gap-1">
                <h2 className="text-[13px] font-semibold">Framing</h2>
                {framing.button}
              </div>
              {layout.mode !== 'blur' && (
                <button
                  type="button"
                  className={subtleButton}
                  aria-label="Reset framing"
                  title="Reset framing for this layout. Keep the cutouts, captions and sound."
                  onClick={onResetFraming}
                >
                  Reset
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={preparing || facecamStatus === 'searching'}
              onClick={onFindFacecam}
              className="pressable mt-2 flex h-8 w-full items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--surface-raised)] text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:pointer-events-none disabled:opacity-45"
            >
              {facecamStatus === 'searching' ? 'Searching…' : 'Find camera'}
            </button>
            <div
              role="status"
              className="mt-1 flex min-h-6 items-center justify-between gap-2 text-[12px] text-[var(--text-muted)] empty:hidden"
            >
              {suggesting ? (
                <>
                  <span className="text-[var(--text-secondary)]">Is this your camera?</span>
                  <span className="flex shrink-0 gap-1">
                    <button type="button" onClick={onApplySuggestedCam} className={smallButton}>
                      {usesFacecam ? 'Use camera' : 'Use in Split'}
                    </button>
                    <button type="button" onClick={onDismissSuggestedCam} className={smallButton}>
                      {usesFacecam ? 'Dismiss' : 'No camera'}
                    </button>
                  </span>
                </>
              ) : facecamStatus === 'none' ? (
                <span>No camera found in this recording</span>
              ) : facecamStatus === 'same' && usesFacecam ? (
                <span>Your camera is already framed</span>
              ) : framingNote ? (
                <span>
                  {framingNote === 'facecam' ? 'Camera found' : framingNote === 'preset' ? 'Preset applied'
                    : 'Reused framing from a recording of the same size'}
                </span>
              ) : null}
            </div>

            {framing.description}

            <div className="flex flex-col gap-1">
              {(layout.mode === 'pip' || layout.mode === 'wide-blur' || layout.mode === 'blur') && (
                <button
                  type="button"
                  className="layout-options-toggle mt-1 items-center gap-1 self-start rounded py-1 text-[12px] font-medium"
                  aria-expanded={optionsOpen}
                  onClick={() => setOptionsOpen((open) => !open)}
                >
                  <ChevronDown className={cn('size-4', !optionsOpen && '-rotate-90')} />
                  {layout.mode === 'pip' ? 'Camera corner' : layout.mode === 'blur' ? 'Background blur' : 'Wide blur settings'}
                </button>
              )}
              <div className="layout-settings" data-open={optionsOpen}>
                {layout.mode === 'pip' && (
                  <div className="mt-1">
                    <div className="mb-1.5 text-[12px] text-[var(--text-secondary)] [@media(height<800px)]:hidden">Corner</div>
                    <div className="grid grid-cols-2 gap-1">
                      {(['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const).map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          onClick={() => onLayoutCommit({ ...layout, pipPosition: pos, pipX: undefined, pipY: undefined })}
                          className={cn(
                            'pressable h-7 rounded border text-[12px] capitalize',
                            optionPill(layout.pipX === undefined && layout.pipPosition === pos, 'bg-transparent')
                          )}
                        >
                          {pos.replace('-', ' ')}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {layout.mode === 'wide-blur' && (
                  <HairlineSlider
                    label="Gameplay Height"
                    value={layout.blurGameplayHeight ?? 0.8}
                    min={0.45}
                    max={0.92}
                    step={0.01}
                    fineStep={0.005}
                    defaultValue={0.8}
                    display={`${Math.round((layout.blurGameplayHeight ?? 0.8) * 100)}%`}
                    onChange={(v) => onLayoutLiveChange({ ...layout, blurGameplayHeight: v })}
                    onCommit={(v) => onLayoutCommit({ ...layout, blurGameplayHeight: v })}
                  />
                )}

                {(layout.mode === 'wide-blur' || layout.mode === 'blur') && (
                  <HairlineSlider
                    label="Background Blur"
                    value={layout.blurStrength}
                    min={10}
                    max={42}
                    step={1}
                    defaultValue={24}
                    display={`${layout.blurStrength}px`}
                    onChange={(v) => onLayoutLiveChange({ ...layout, blurStrength: v })}
                    onCommit={(v) => onLayoutCommit({ ...layout, blurStrength: v })}
                  />
                )}

                {layout.mode === 'wide-blur' && (
                  <div className="mt-1 flex items-center justify-between py-0.5">
                    <span className="text-[12px] text-[var(--text-secondary)]">Show camera</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={layout.wideBlurShowCam !== false}
                      aria-label="Show camera"
                      onClick={() => onLayoutCommit({ ...layout, wideBlurShowCam: layout.wideBlurShowCam === false })}
                      className={cn(
                        'inline-flex h-4 w-7 items-center rounded-full border p-0.5 motion-safe:transition-colors',
                        layout.wideBlurShowCam !== false
                          ? 'border-[var(--accent)] bg-[var(--accent)]'
                          : 'border-[var(--border-strong)] bg-[var(--surface-raised)]'
                      )}
                    >
                      <span
                        className={cn(
                          'size-2.5 rounded-full motion-safe:transition-transform',
                          layout.wideBlurShowCam !== false ? 'translate-x-3 bg-[var(--accent-foreground)]' : 'translate-x-0 bg-[var(--text-primary)]'
                        )}
                      />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="border-t border-[var(--border-hairline)] pt-3">
            <div className="flex flex-wrap items-center gap-1">
              <h2 className="text-[13px] font-semibold">
                Screen cutouts
              </h2>
              {cutouts.button}
              <button
                type="button"
                disabled={hudCutouts.length >= MAX_HUD_CUTOUTS}
                title="Copy a piece of the game screen, like the killfeed or minimap, onto the Short"
                onClick={onAddHud}
                className={cn(subtleButton, 'ml-auto')}
              >
                Add cutout
              </button>
              <span className="ml-1 text-[12px] tabular-nums text-[var(--text-secondary)]" role="status">
                {hudCutouts.length} of {MAX_HUD_CUTOUTS}
              </span>
            </div>
            {cutouts.description}
            {hudCutouts.length >= MAX_HUD_CUTOUTS && (
              <p className="mt-1.5 text-[12px] text-[var(--text-secondary)]">Remove one to add another.</p>
            )}
            {hudCutouts.length > 0 && (
              <ul className="mt-1.5 flex flex-col gap-0.5">
                {hudCutouts.map((c, i) => (
                  <li
                    key={c.id}
                    className={cn(
                      'flex h-7 items-center justify-between rounded',
                      c.id === selectedHudId ? 'bg-[var(--surface-raised)]' : 'hover:bg-[var(--surface-raised)]'
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={c.id === selectedHudId}
                      onClick={() => onSelectHud(c.id === selectedHudId ? null : c.id)}
                      className="flex h-full min-w-0 flex-1 items-center gap-2 px-1.5 text-left text-[12px] text-[var(--text-primary)]"
                    >
                      <span className="size-2 shrink-0 rounded-[2px] bg-[var(--hud)]" />
                      Cutout {i + 1}
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove cutout ${i + 1}`}
                      onClick={() => onRemoveHud(c.id)}
                      className="inline-flex size-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="size-3.5" strokeWidth={1.5} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="border-t border-[var(--border-hairline)] pt-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1">
                <h2 className="text-[13px] font-semibold">Audio mix</h2>
                {audioTracks.length > 0 && audioHelp.button}
              </div>
              <span className="text-[12px] tabular-nums text-[var(--text-muted)]">
                {soloTrack !== null ? (
                  <button type="button" className={smallButton} onClick={() => onSoloTrack?.(null)}>
                    Hear full mix
                  </button>
                ) : (
                  audioTracks.length + (audioTracks.length === 1 ? ' track' : ' tracks')
                )}
              </span>
            </div>

            {audioTracks.length > 0 && audioHelp.description}
            {soloTrack !== null && (
              <p role="status" className="mt-1 text-[12px] text-[var(--text-secondary)]">
                {trackNames[soloTrack]} solo · Export uses the full mix.
              </p>
            )}
            <div className="mt-1 divide-y divide-[var(--border-hairline)]">
              {audioTracks.length === 0 ? (
                <p className="text-[12px] text-[var(--text-muted)]">This recording has no audio.</p>
              ) : (
                audioTracks.map((track) => {
                  const mix = audioMix.find((m) => m.audioIndex === track.audioIndex) ?? {
                    audioIndex: track.audioIndex,
                    enabled: true,
                    gain: 1
                  }
                  const name = trackNames[track.audioIndex]
                  const solo = soloTrack === track.audioIndex
                  const isCaptionSource = captionSourceIndex === track.audioIndex
                  const display = Math.round(mix.gain * 100) + '%'
                  return (
                    <div key={track.audioIndex} role="group" aria-label={name} className="py-1.5">
                      <div className="flex items-center gap-2">
                        <span className={cn('shrink-0 text-[13px] font-medium', !mix.enabled && 'text-[var(--text-muted)]')}>{name}</span>
                        <span title={track.title} className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-muted)]">
                          {trackSubtitle(name, track.title)}
                        </span>
                        <TrackOptions
                          name={name}
                          title={track.title}
                          audioIndex={track.audioIndex}
                          solo={solo}
                          onSoloTrack={onSoloTrack}
                          isCaptionSource={isCaptionSource}
                          onSelectCaptionSource={audioTracks.length > 1 ? onSelectCaptionSource : undefined}
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          aria-label={(mix.enabled ? 'Mute ' : 'Unmute ') + name}
                          title={mix.enabled ? 'Mute in mix and export' : 'Unmute in mix and export'}
                          onClick={() => toggleTrack(track.audioIndex)}
                          className={cn(trackIconButton(false), !mix.enabled && 'bg-[var(--surface-hover)] text-[var(--text-primary)]')}
                        >
                          {mix.enabled ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
                        </button>
                        <div className={cn('mx-1 flex-1', !mix.enabled && 'opacity-50 grayscale')}>
                          <SliderInput
                            label={name + ' volume'}
                            value={mix.gain}
                            min={0}
                            max={2}
                            step={0.05}
                            fineStep={0.01}
                            defaultValue={1}
                            display={display}
                            onChange={(v) => updateTrackGain(track.audioIndex, v)}
                            onCommit={(v) => updateTrackGain(track.audioIndex, v, true)}
                          />
                        </div>
                        <span className={cn('w-9 shrink-0 text-right text-[12px] tabular-nums', !mix.enabled && 'font-semibold')}>
                          {mix.enabled ? display : 'Muted'}
                        </span>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
            {initialMix && canResetMix && (
              <button type="button" className={smallButton + ' mt-1'} onClick={() => onAudioMixChange(initialMix)}>
                Restore starting mix
              </button>
            )}
          </section>
        </div>
      )}

      {activeTab === 'export' && (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto -ml-1 px-1 pb-1 text-[12px] text-[var(--text-secondary)] [scrollbar-width:thin]">
          <section>
            <div className="flex items-center gap-1">
              <h2 className="font-medium text-[var(--text-primary)]">Export folder</h2>
              {folder.button}
            </div>
            <p className="mt-1">{exportSettings.outputDir ? 'Used for all recordings until you reset it.' : 'Beside each recording.'}</p>
            {exportSettings.outputDir && (
              <p className="mt-1 max-h-20 select-text overflow-y-auto [overflow-wrap:anywhere]">{exportSettings.outputDir}</p>
            )}
            {folder.description}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className={cn(smallButton, 'h-7 gap-1.5')} onClick={onPickOutputFolder}>
                <FolderOpen className="size-3.5" strokeWidth={1.5} />
                Change folder
              </button>
              {exportSettings.outputDir && (
                <button type="button" onClick={onClearOutputFolder} className={cn(textLink, 'h-7')}>
                  Use recording folder
                </button>
              )}
            </div>
          </section>
          <section className="border-t border-[var(--border-hairline)] pt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <h2 className="font-medium text-[var(--text-primary)]">Frame rate</h2>
                {frameRate.button}
              </div>
              {sourceFps > 0 && <span className="tabular-nums">Source {Number(sourceFps.toFixed(2))} fps</span>}
            </div>
            <div className="my-1.5 grid auto-cols-fr grid-flow-col gap-1">
              {frameRates.map((fps) => (
                <button
                  type="button"
                  key={fps}
                  aria-pressed={exportSettings.fps === fps}
                  onClick={() => onExportSettingsChange({
                    ...exportSettings, fps,
                    ...(qualityRatio == null ? {} : qualityFor(metadata, fps, qualityRatio))
                  })}
                  className={cn(
                    'h-7 rounded border tabular-nums',
                    exportSettings.fps === fps
                      ? 'border-[var(--accent)] bg-[var(--surface-raised)] text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] hover:bg-[var(--surface-raised)]'
                  )}
                >
                  {fps} fps
                </button>
              ))}
            </div>
            {!Number.isFinite(sourceFps) || sourceFps <= 0 ? (
              <p>Could not read the recording’s frame rate. Try 30 fps or 60 fps.</p>
            ) : exportSettings.fps > Math.round(sourceFps) && (
              <p className="text-[var(--warning)]">{exportSettings.fps} fps will repeat frames.</p>
            )}
            {exportSettings.fps === 120 && <p>120 fps takes longer to export.</p>}
            {frameRate.description}
          </section>
          <QualityControl key={exportSettings.fps} metadata={metadata} audioMix={audioMix}
            exportDurationSec={exportDurationSec} exportSettings={exportSettings}
            onExportSettingsChange={onExportSettingsChange} />
          <details className="border-t border-[var(--border-hairline)] pt-2">
            <summary className="cursor-pointer py-1 font-medium text-[var(--text-primary)]">Diagnostics</summary>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 [overflow-wrap:anywhere]">
              <dt>Encoder</dt><dd>{formatEncoderLabel(capabilities?.selectedEncoder)}</dd>
              <dt>FFmpeg</dt>
              <dd>
                {capabilities?.lgplStatus === 'verified' ? 'LGPL build verified'
                  : capabilities?.lgplStatus === 'gpl' ? 'GPL build blocked' : 'Build unverified'}
              </dd>
              <dt>Speech</dt><dd>{capabilities?.whisperDeviceName ?? 'No device reported'}</dd>
            </dl>
            <button
              type="button"
              onClick={() => window.clip2short.openErrorLog().catch(() => {})}
              className={cn(textLink, 'mt-2 inline-flex h-7 items-center gap-1')}
            >
              <FileText className="size-3.5" strokeWidth={1.5} />
              Open log
            </button>
          </details>
        </div>
      )}
    </aside>
  )
})
