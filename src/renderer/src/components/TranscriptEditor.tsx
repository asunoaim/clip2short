import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, Eye, EyeOff, Merge, Scissors } from 'lucide-react'
import type { CaptionDocument, CaptionWord, TrimRange } from '@shared/types'
import {
  defaultSplitCursor,
  findActiveWordId,
  previewCaptionSplit,
  sanitizeCaptionWordText
} from '@shared/captions'
import { formatTimecode } from '@shared/timecode'
import { cn } from '@renderer/lib/cn'
import type { PlaybackClock } from '@renderer/lib/playbackClock'

interface TranscriptEditorProps {
  doc: CaptionDocument
  trim: TrimRange
  playbackClock: PlaybackClock
  isPlaying: boolean
  onSeek: (sec: number) => void
  onPauseForEdit: () => void
  onEditWord: (wordId: string, nextText: string) => void
  onToggleDeleteWord: (wordId: string, deleted: boolean) => void
  onMergeWordWithNext: (wordId: string) => void
  onSplitWord: (wordId: string, splitInputText?: string, cursorIndex?: number) => string | null
}

type Preview = { words: CaptionWord[] } & (
  | { mode: 'merge'; first?: CaptionWord; second?: CaptionWord; warning?: string }
  | { mode: 'split'; first?: CaptionWord; text?: string; cursor?: number; warning?: string }
)

const TranscriptWordButton = memo(function TranscriptWordButton({
  word,
  picking,
  isActive,
  isSelected,
  isOutOfTrim,
  onRegisterRef,
  onSelectSeek,
  onStartEdit,
  onToggleDelete
}: {
  word: CaptionWord
  picking: boolean
  isActive: boolean
  isSelected: boolean
  isOutOfTrim: boolean
  onRegisterRef: (id: string, el: HTMLButtonElement | null) => void
  onSelectSeek: (word: CaptionWord) => void
  onStartEdit: (word: CaptionWord) => void
  onToggleDelete: (wordId: string, deleted: boolean) => void
}) {
  const isLowConf = !word.deleted && word.confidence < 0.65
  return (
    <button
      ref={(el) => onRegisterRef(word.id, el)}
      type="button"
      disabled={picking && word.deleted}
      aria-pressed={picking ? isSelected : undefined}
      title={
        picking
          ? undefined
          : word.deleted
            ? `${formatTimecode(word.startSec)} — Hidden from captions (still plays in the video). Click to seek, double-click to edit`
            : `${formatTimecode(word.startSec)} — Click to seek, double-click to edit`
      }
      onClick={() => onSelectSeek(word)}
      onDoubleClick={picking ? undefined : () => onStartEdit(word)}
      onKeyDown={(e) => {
        if (picking) return
        if (e.key === 'Enter') {
          e.preventDefault()
          onStartEdit(word)
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault()
          onToggleDelete(word.id, !word.deleted)
        }
      }}
      className={cn(
        'max-w-full rounded px-1 py-0.5 text-left text-[13px] [overflow-wrap:anywhere]',
        word.deleted
          ? 'text-[var(--text-muted)] line-through opacity-55 hover:opacity-90'
          : isActive || (picking && isSelected)
            ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] ring-1 ring-[var(--accent)] focus-visible:outline-offset-0'
            : isSelected
              ? 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
              : 'text-[var(--text-primary)] hover:bg-[var(--surface-raised)]',
        isOutOfTrim && !isSelected && !word.deleted && 'opacity-40',
        isLowConf && 'underline decoration-dotted decoration-[var(--warning)] underline-offset-2'
      )}
    >
      {word.text}
    </button>
  )
})

export const TranscriptEditor = memo(function TranscriptEditor({
  doc,
  trim,
  playbackClock,
  isPlaying,
  onSeek,
  onPauseForEdit,
  onEditWord,
  onToggleDeleteWord,
  onMergeWordWithNext,
  onSplitWord
}: TranscriptEditorProps) {
  const [editingWordId, setEditingWordId] = useState<string | null>(null)
  const [draftText, setDraftText] = useState('')
  const [draft, setDraft] = useState<Preview | null>(null)
  const preview = draft?.words === doc.words ? draft : null
  const splitting = preview?.mode === 'split' ? preview.first : undefined
  const [selectedWordId, setSelectedWordId] = useState<string | null>(null)
  const [showDeleted, setShowDeleted] = useState(false)
  const [isFollowing, setIsFollowing] = useState(true)

  const inputRef = useRef<HTMLInputElement | null>(null)
  const splitInputRef = useRef<HTMLInputElement | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const wordButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const programmaticScrollUntilRef = useRef(0)

  useEffect(() => {
    setIsFollowing(true)
    setEditingWordId(null)
    setDraft(null)
  }, [doc.clipId])

  // Reset auto-follow when playback pauses so a stale paused state never carries over to next Play
  useEffect(() => {
    if (!isPlaying) {
      setIsFollowing(true)
    }
  }, [isPlaying])

  useEffect(() => {
    if (editingWordId && inputRef.current) {
      inputRef.current.focus()
      inputRef.current.select()
    }
  }, [editingWordId])

  useEffect(() => {
    const input = splitInputRef.current
    if (!input || !splitting) return
    const cursor = defaultSplitCursor(splitting.text)
    input.focus()
    input.setSelectionRange(cursor, cursor)
  }, [splitting])

  useEffect(() => {
    setDraft(null)
  }, [doc.words])

  const deletedCount = useMemo(() => doc.words.filter((w) => w.deleted).length, [doc.words])

  const visibleWords = useMemo(
    () => (showDeleted ? doc.words : doc.words.filter((w) => !w.deleted)),
    [doc.words, showDeleted]
  )

  const [activeWordId, setActiveWordId] = useState<string | null>(() =>
    findActiveWordId(doc.words, playbackClock.get())
  )

  // Only re-render TranscriptEditor when the active spoken word actually changes
  useEffect(() => {
    const sync = (sec: number) => {
      const next = findActiveWordId(doc.words, sec)
      setActiveWordId((prev) => (prev === next ? prev : next))
    }
    sync(playbackClock.get())
    return playbackClock.subscribe(sync)
  }, [doc.words, playbackClock])

  const scrollWordIntoView = useCallback((wordId: string, forceCenter = false) => {
    const container = scrollContainerRef.current
    const el = wordButtonRefs.current.get(wordId)
    if (!container || !el) return

    const containerRect = container.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const relTop = elRect.top - containerRect.top + container.scrollTop
    const relBottom = relTop + elRect.height

    const topMargin = 20
    const bottomMargin = 24
    const needsScroll =
      forceCenter ||
      relTop < container.scrollTop + topMargin ||
      relBottom > container.scrollTop + container.clientHeight - bottomMargin

    if (!needsScroll) return

    const targetTop = Math.max(0, relTop - container.clientHeight * 0.35)
    programmaticScrollUntilRef.current = Date.now() + 120
    container.scrollTo({
      top: targetTop,
      behavior: 'auto'
    })
  }, [])

  // Auto-scroll active word during playback unless user manually scrolled away or is editing
  useEffect(() => {
    if (!isPlaying || !isFollowing || !activeWordId || editingWordId || preview) return
    scrollWordIntoView(activeWordId, false)
  }, [activeWordId, isPlaying, isFollowing, editingWordId, preview, scrollWordIntoView])

  const registerWordRef = useCallback((id: string, el: HTMLButtonElement | null) => {
    if (el) wordButtonRefs.current.set(id, el)
    else wordButtonRefs.current.delete(id)
  }, [])

  const handleSelectSeek = useCallback(
    (word: CaptionWord) => {
      if (!preview) {
        setSelectedWordId(word.id)
        setIsFollowing(true)
        onSeek(word.startSec)
        return
      }
      const words = preview.words
      if (preview.mode === 'split') {
        const cursor = defaultSplitCursor(word.text)
        setDraft(
          cursor === null || word.endSec <= word.startSec
            ? { mode: 'split', words, warning: 'Choose a longer word.' }
            : { mode: 'split', words, first: word, text: word.text, cursor }
        )
        return
      }
      if (!preview.first || preview.second || word === preview.first) {
        setDraft({ mode: 'merge', words, first: word })
        return
      }
      const a = words.indexOf(preview.first)
      const b = words.indexOf(word)
      if (Math.abs(a - b) !== 1) {
        const hidden = words.slice(Math.min(a, b) + 1, Math.max(a, b)).some((w) => w.deleted)
        setDraft({
          ...preview,
          warning: hidden ? 'Cannot merge across a hidden word.' : 'Choose a neighboring word.'
        })
        return
      }
      setDraft({
        mode: 'merge',
        words,
        first: words[Math.min(a, b)],
        second: words[Math.max(a, b)]
      })
    },
    [onSeek, preview]
  )

  const startEditing = useCallback(
    (word: CaptionWord) => {
      onPauseForEdit()
      setSelectedWordId(word.id)
      setEditingWordId(word.id)
      setDraftText(word.text)
    },
    [onPauseForEdit]
  )

  const commitEditing = (word: CaptionWord) => {
    const cleaned = sanitizeCaptionWordText(draftText)
    setEditingWordId(null)
    if (!cleaned) {
      onToggleDeleteWord(word.id, true)
      return
    }
    if (cleaned !== word.text) {
      onEditWord(word.id, cleaned)
    }
  }

  const cancelEditing = () => {
    setEditingWordId(null)
    setDraftText('')
  }

  const beginPreview = (mode: Preview['mode']) => {
    onPauseForEdit()
    setDraft({ mode, words: doc.words })
    const first = visibleWords.find((word) => !word.deleted)
    const target = first && wordButtonRefs.current.get(first.id)
    target?.focus({ preventScroll: true })
  }

  const parts =
    preview?.mode === 'split' && splitting && preview.cursor !== undefined
      ? previewCaptionSplit(preview.text ?? splitting.text, preview.cursor)
      : []
  const merged =
    preview?.mode === 'merge' && preview.first && preview.second
      ? sanitizeCaptionWordText(preview.first.text + preview.second.text)
      : ''
  const canApply = Boolean(merged || parts.length)

  const applyPreview = () => {
    if (!preview?.first || !canApply) return
    if (preview.mode === 'merge') {
      onMergeWordWithNext(preview.first.id)
      setSelectedWordId(preview.first.id)
    } else {
      setSelectedWordId(onSplitWord(preview.first.id, preview.text, preview.cursor))
    }
    setDraft(null)
  }

  if (doc.words.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-4 text-center">
        <p className="text-[12px] text-[var(--text-secondary)]">
          No speech detected in this track.
        </p>
        <p className="mt-1 text-[12px] text-[var(--text-muted)]">
          Try switching the Caption Source or Language above.
        </p>
      </div>
    )
  }

  const selectedWord = doc.words.find((w) => w.id === selectedWordId) ?? null
  const activeWordCount = doc.words.length - deletedCount
  const formattedWordCount = `${activeWordCount.toLocaleString()} ${activeWordCount === 1 ? 'word' : 'words'}`

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-2"
      onKeyDown={(e) => {
        if (preview && e.key === 'Escape') {
          e.preventDefault()
          setDraft(null)
        }
      }}
    >
      <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[12px]">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-[var(--text-secondary)]">Transcript</span>
          {isPlaying && !isFollowing && (
            <button
              type="button"
              onClick={() => {
                setIsFollowing(true)
                if (activeWordId) scrollWordIntoView(activeWordId, true)
              }}
              title="Resume auto-scroll to active word"
              className="pressable inline-flex h-5 items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--surface-raised)] px-1.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <ArrowDownToLine className="size-3" strokeWidth={1.5} />
              <span>Follow</span>
            </button>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {deletedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowDeleted((v) => !v)}
              title="Words hidden from captions (they still play in the video)"
              className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {showDeleted ? 'Collapse hidden' : `Hidden (${deletedCount.toLocaleString()})`}
            </button>
          )}
          <span className="tabular-nums text-[var(--text-muted)]">{formattedWordCount}</span>
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={() => {
          if (isPlaying && isFollowing && Date.now() > programmaticScrollUntilRef.current) {
            setIsFollowing(false)
          }
        }}
        onWheel={() => {
          if (isPlaying && isFollowing) setIsFollowing(false)
        }}
        onPointerDown={(e) => {
          if (isPlaying && isFollowing && e.target === e.currentTarget) {
            setIsFollowing(false)
          }
        }}
        className="min-h-0 flex-1 overflow-y-auto rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-2.5"
      >
        <div className="flex flex-wrap items-baseline gap-x-1 gap-y-1.5 leading-relaxed">
          {visibleWords.map((word) => {
            const isOutOfTrim =
              word.endSec <= trim.startSec + 0.01 || word.startSec >= trim.endSec - 0.01
            const isActive = !preview && word.id === activeWordId
            const isSelected = preview
              ? word === preview.first || (preview.mode === 'merge' && word === preview.second)
              : word.id === selectedWordId
            const isEditing = editingWordId === word.id
            const isSplitting = word === splitting

            if (isEditing) {
              return (
                <input
                  key={word.id}
                  ref={inputRef}
                  type="text"
                  value={draftText}
                  aria-label="Edit caption word"
                  onChange={(e) => setDraftText(e.target.value)}
                  onBlur={() => commitEditing(word)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitEditing(word)
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      cancelEditing()
                    }
                  }}
                  style={{ width: `${Math.max(4, Math.min(20, draftText.length + 2))}ch` }}
                  className="h-6 max-w-full rounded border border-[var(--accent)] bg-[var(--surface-raised)] px-1.5 text-[13px] text-[var(--text-primary)] outline-none"
                />
              )
            }

            if (isSplitting && preview?.mode === 'split') {
              return (
                <input
                  key={word.id}
                  ref={splitInputRef}
                  type="text"
                  value={preview.text}
                  onChange={({ currentTarget: input }) => {
                    setDraft({
                      ...preview,
                      text: input.value,
                      cursor: input.selectionStart ?? undefined
                    })
                  }}
                  aria-label="Place the cursor where the word should split"
                  onSelect={({ currentTarget: input }) => {
                    const cursor =
                      input.selectionStart === input.selectionEnd ? input.selectionStart : null
                    setDraft({ ...preview, text: input.value, cursor: cursor ?? undefined })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      applyPreview()
                    }
                  }}
                  style={{ width: `${Math.max(6, (preview.text ?? word.text).length + 3)}ch` }}
                  className="h-7 max-w-full rounded border border-[var(--accent)] bg-[var(--surface-raised)] px-1.5 text-[13px] text-[var(--text-primary)] caret-[var(--accent)] outline-none"
                />
              )
            }

            return (
              <TranscriptWordButton
                key={word.id}
                word={word}
                picking={Boolean(preview)}
                isActive={isActive}
                isSelected={isSelected}
                isOutOfTrim={isOutOfTrim}
                onRegisterRef={registerWordRef}
                onSelectSeek={handleSelectSeek}
                onStartEdit={startEditing}
                onToggleDelete={onToggleDeleteWord}
              />
            )
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1 text-[12px] text-[var(--text-secondary)]">
        {preview ? (
          <>
            <div
              role="status"
              className="flex max-h-14 min-w-0 flex-1 flex-wrap items-center gap-1 overflow-y-auto [overflow-wrap:anywhere]"
            >
              {merged ? (
                <strong className="font-semibold text-[var(--text-primary)]">{merged}</strong>
              ) : parts.length ? (
                <>
                  <span className="font-medium text-[var(--text-primary)]">{parts[0]}</span>
                  <span aria-hidden="true" className="h-4 w-px bg-[var(--text-muted)]" />
                  <span className="font-medium text-[var(--text-primary)]">{parts[1]}</span>
                </>
              ) : (
                (preview.warning ??
                (preview.mode === 'merge'
                  ? preview.first
                    ? 'Select a neighboring word.'
                    : 'Select two adjacent words.'
                  : splitting
                    ? 'Place the cursor inside the word.'
                    : 'Select a word to split.'))
              )}
            </div>
            <button
              type="button"
              disabled={!canApply}
              onClick={applyPreview}
              className="h-7 rounded bg-[var(--surface-raised)] px-2 font-medium text-[var(--text-primary)] enabled:hover:bg-[var(--surface-hover)] disabled:opacity-40"
            >
              OK
            </button>
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="h-7 rounded px-2 hover:bg-[var(--surface-raised)]"
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            {!selectedWord && <span>Double-click to edit</span>}
            {selectedWord && (
              <span className="tabular-nums text-[var(--text-muted)]">
                {formatTimecode(selectedWord.startSec)}
              </span>
            )}
            <div className="ml-auto flex flex-wrap items-center gap-0.5">
              {selectedWord && (
                <button
                  type="button"
                  onClick={() => startEditing(selectedWord)}
                  className="h-7 rounded px-1.5 hover:bg-[var(--surface-raised)]"
                >
                  Edit
                </button>
              )}
              <button
                type="button"
                onClick={() => beginPreview('split')}
                disabled={!activeWordCount}
                className="inline-flex h-7 items-center gap-1 rounded px-1.5 hover:bg-[var(--surface-raised)] disabled:opacity-40"
              >
                <Scissors aria-hidden="true" className="size-3" strokeWidth={1.5} />
                Split
              </button>
              <button
                type="button"
                onClick={() => beginPreview('merge')}
                disabled={activeWordCount < 2}
                className="inline-flex h-7 items-center gap-1 rounded px-1.5 hover:bg-[var(--surface-raised)] disabled:opacity-40"
              >
                <Merge aria-hidden="true" className="size-3" strokeWidth={1.5} />
                Merge
              </button>
              {selectedWord && (
                <button
                  type="button"
                  title={
                    selectedWord.deleted
                      ? 'Show this word in captions again'
                      : 'Hide from captions (the word still plays in the video)'
                  }
                  onClick={() => onToggleDeleteWord(selectedWord.id, !selectedWord.deleted)}
                  className="inline-flex h-7 items-center gap-1 rounded px-1.5 hover:bg-[var(--surface-raised)]"
                >
                  {selectedWord.deleted ? (
                    <Eye aria-hidden="true" className="size-3" />
                  ) : (
                    <EyeOff aria-hidden="true" className="size-3" />
                  )}
                  {selectedWord.deleted ? 'Show' : 'Hide'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
})
