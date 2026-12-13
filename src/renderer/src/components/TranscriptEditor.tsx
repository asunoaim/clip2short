import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, Eye, EyeOff, Merge, Scissors } from 'lucide-react'
import type { CaptionDocument, CaptionWord, TrimRange } from '@shared/types'
import { findActiveWordId, inspectAdjacentMerge, sanitizeCaptionWordText } from '@shared/captions'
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

const TranscriptWordButton = memo(function TranscriptWordButton({
  word,
  isActive,
  isSelected,
  isOutOfTrim,
  onRegisterRef,
  onSelectSeek,
  onStartEdit,
  onToggleDelete
}: {
  word: CaptionWord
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
      title={
        word.deleted
          ? `${formatTimecode(word.startSec)} — Hidden from captions (still plays in the video). Click to seek, double-click to edit`
          : `${formatTimecode(word.startSec)} — Click to seek, double-click to edit`
      }
      onClick={() => onSelectSeek(word)}
      onDoubleClick={() => onStartEdit(word)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          onStartEdit(word)
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault()
          onToggleDelete(word.id, !word.deleted)
        }
      }}
      className={cn(
        'max-w-full rounded px-1 py-0.5 text-left text-[13px] transition-colors [overflow-wrap:anywhere]',
        word.deleted
          ? 'text-[var(--text-muted)] line-through opacity-55 hover:opacity-90'
          : isActive
            ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] ring-1 ring-[var(--accent)]'
            : isSelected
              ? 'bg-[var(--surface-raised)] text-[var(--text-primary)]'
              : 'text-[var(--text-primary)] hover:bg-[var(--surface-raised)]',
        isOutOfTrim && !word.deleted && 'opacity-40',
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
  const [splittingWordId, setSplittingWordId] = useState<string | null>(null)
  const [splitDraft, setSplitDraft] = useState('')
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
    setSplittingWordId(null)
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
    if (splittingWordId && splitInputRef.current) {
      const el = splitInputRef.current
      el.focus()
      const mid = Math.ceil(el.value.length / 2)
      el.setSelectionRange(mid, mid)
    }
  }, [splittingWordId])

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
    if (!isPlaying || !isFollowing || !activeWordId || editingWordId || splittingWordId) return
    scrollWordIntoView(activeWordId, false)
  }, [activeWordId, isPlaying, isFollowing, editingWordId, splittingWordId, scrollWordIntoView])

  const registerWordRef = useCallback((id: string, el: HTMLButtonElement | null) => {
    if (el) wordButtonRefs.current.set(id, el)
    else wordButtonRefs.current.delete(id)
  }, [])

  const handleSelectSeek = useCallback(
    (word: CaptionWord) => {
      setSelectedWordId(word.id)
      setIsFollowing(true)
      onSeek(word.startSec)
    },
    [onSeek]
  )

  const startEditing = useCallback(
    (word: CaptionWord) => {
      onPauseForEdit()
      setSplittingWordId(null)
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

  const startSplitting = (word: CaptionWord) => {
    if (word.deleted) return
    // If word already contains whitespace (e.g. "no way"), split immediately in one click
    if (/\s+/.test(word.text.trim())) {
      const firstId = onSplitWord(word.id, word.text)
      if (firstId) setSelectedWordId(firstId)
      return
    }
    if (Array.from(word.text.trim()).length < 2) return
    onPauseForEdit()
    setEditingWordId(null)
    setSelectedWordId(word.id)
    setSplittingWordId(word.id)
    setSplitDraft(word.text)
  }

  const commitSplitting = (word: CaptionWord) => {
    const cursor = splitInputRef.current?.selectionStart ?? undefined
    const firstId = onSplitWord(word.id, splitDraft, cursor)
    setSplittingWordId(null)
    setSplitDraft('')
    if (firstId) {
      setSelectedWordId(firstId)
    }
  }

  const cancelSplitting = () => {
    setSplittingWordId(null)
    setSplitDraft('')
  }

  if (doc.words.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--surface-backdrop)] p-4 text-center">
        <p className="text-[12px] text-[var(--text-secondary)]">No speech detected in this track.</p>
        <p className="mt-1 text-[12px] text-[var(--text-muted)]">
          Try switching the Caption Source or Language above.
        </p>
      </div>
    )
  }

  const selectedWord = doc.words.find((w) => w.id === selectedWordId) ?? null
  const mergeCheck =
    selectedWord && !selectedWord.deleted ? inspectAdjacentMerge(doc.words, selectedWord.id) : null
  const nextAdjacentWord =
    mergeCheck && mergeCheck.nextIndex !== null ? doc.words[mergeCheck.nextIndex] : null
  const canSplitSelected =
    Boolean(selectedWord) &&
    !selectedWord!.deleted &&
    Array.from(selectedWord!.text.trim()).length >= 2

  const activeWordCount = doc.words.length - deletedCount
  const formattedWordCount = `${activeWordCount.toLocaleString()} ${activeWordCount === 1 ? 'word' : 'words'}`

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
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
            const isActive = word.id === activeWordId
            const isSelected = word.id === selectedWordId
            const isEditing = editingWordId === word.id
            const isSplitting = splittingWordId === word.id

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

            if (isSplitting) {
              return (
                <input
                  key={word.id}
                  ref={splitInputRef}
                  type="text"
                  value={splitDraft}
                  aria-label="Split caption word (insert space or place cursor and press Enter)"
                  onChange={(e) => setSplitDraft(e.target.value)}
                  onBlur={cancelSplitting}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitSplitting(word)
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      cancelSplitting()
                    }
                  }}
                  style={{ width: `${Math.max(6, Math.min(22, splitDraft.length + 3))}ch` }}
                  className="h-6 max-w-full rounded border border-[var(--accent)] bg-[var(--surface-raised)] px-1.5 text-[13px] text-[var(--text-primary)] outline-none"
                />
              )
            }

            return (
              <TranscriptWordButton
                key={word.id}
                word={word}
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

      <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-1.5 gap-y-1 text-[12px] text-[var(--text-muted)]">
        {splittingWordId && selectedWord ? (
          <>
            <span className="truncate text-[var(--text-secondary)]">
              Add space or place cursor
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => commitSplitting(selectedWord)}
                className="rounded bg-[var(--surface-raised)] px-1.5 py-0.5 font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                Split
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={cancelSplitting}
                className="rounded px-1.5 py-0.5 text-[var(--text-muted)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]"
              >
                Esc
              </button>
            </div>
          </>
        ) : selectedWord ? (
          <>
            <span className="shrink-0 tabular-nums">
              {formatTimecode(selectedWord.startSec)}
            </span>
            <div className="flex min-w-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => startEditing(selectedWord)}
                className="rounded px-1.5 py-0.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]"
              >
                Edit
              </button>
              {!selectedWord.deleted && (
                <>
                  <button
                    type="button"
                    disabled={!canSplitSelected}
                    title={
                      canSplitSelected
                        ? 'Split word into two timed words'
                        : 'Word is too short to split'
                    }
                    onClick={() => startSplitting(selectedWord)}
                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <Scissors className="size-3 shrink-0" strokeWidth={1.5} />
                    <span>Split</span>
                  </button>
                  <button
                    type="button"
                    disabled={!nextAdjacentWord}
                    title={
                      nextAdjacentWord
                        ? `Merge into "${selectedWord.text}${nextAdjacentWord.text}"`
                        : mergeCheck?.blockedByDeleted
                          ? 'Cannot merge across a hidden word'
                          : 'No next word to merge'
                    }
                    onClick={() => onMergeWordWithNext(selectedWord.id)}
                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <Merge className="size-3 shrink-0" strokeWidth={1.5} />
                    <span>Merge</span>
                  </button>
                </>
              )}
              <button
                type="button"
                aria-label={
                  selectedWord.deleted ? 'Show word in captions' : 'Hide word from captions'
                }
                title={
                  selectedWord.deleted
                    ? 'Show this word in captions again'
                    : 'Hide from captions (the word still plays in the video)'
                }
                onClick={() => onToggleDeleteWord(selectedWord.id, !selectedWord.deleted)}
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-raised)] hover:text-[var(--text-primary)]"
              >
                {selectedWord.deleted ? (
                  <>
                    <Eye className="size-3 shrink-0" strokeWidth={1.5} />
                    <span>Show</span>
                  </>
                ) : (
                  <>
                    <EyeOff className="size-3 shrink-0" strokeWidth={1.5} />
                    <span>Hide</span>
                  </>
                )}
              </button>
            </div>
          </>
        ) : (
          <span>Click a word to seek, double-click to edit</span>
        )}
      </div>
    </div>
  )
})
