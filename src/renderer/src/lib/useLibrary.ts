import { useCallback, useEffect, useRef, useState } from 'react'
import { EMPTY_LISTING, MAX_LISTED_CLIPS, type LibraryClip, type LibraryListing, type LibraryThumb } from '@shared/library'

const MAX_PARALLEL_THUMBS = 4
const FAST_READ_MS = 300

export interface LibraryController {
  listing: LibraryListing
  loading: boolean
  notice: string | null
  showExports: boolean
  thumbs: ReadonlyMap<string, LibraryThumb | null>
  setVisible: (visible: boolean) => void
  refresh: () => void
  /** Reads again if the library is on screen, after marks may have changed */
  refreshIfVisible: () => void
  openFolder: (subpath: string[]) => void
  goToPage: (page: number) => void
  toggleExports: () => void
  pickFolder: () => void
  /** Opens a clip, or says in the header why it can't be opened */
  openClip: (clip: LibraryClip) => void
  /** Tiles on screen ask for their picture; off screen they take the request back */
  wantThumb: (key: string, wanted: boolean) => void
}

/** Reads the library folder only when it is shown or the user asks. */
export function useLibrary(params: {
  /** An import, export or transcription is running: no pictures are made meanwhile */
  busy: boolean
  engineReady: boolean
  onOpen: (path: string) => void
}): LibraryController {
  const paramsRef = useRef(params)
  paramsRef.current = params
  const [listing, setListing] = useState<LibraryListing>(EMPTY_LISTING)
  const listingRef = useRef(listing)
  listingRef.current = listing
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [showExports, setShowExports] = useState(false)
  const showExportsRef = useRef(false)
  const visibleRef = useRef(false)
  const readIdRef = useRef(0)
  const lastReadMsRef = useRef(0)
  const [thumbs, setThumbs] = useState<ReadonlyMap<string, LibraryThumb | null>>(new Map())
  const thumbsRef = useRef(thumbs)
  const pendingRef = useRef(new Map<string, LibraryThumb | null>())
  const batchTimerRef = useRef<number | null>(null)
  useEffect(() => () => {
    if (batchTimerRef.current !== null) window.clearTimeout(batchTimerRef.current)
    batchTimerRef.current = null
    pendingRef.current.clear()
  }, [])
  const wantedRef = useRef(new Set<string>())
  const runningRef = useRef(new Map<string, string>())

  const readDoneRef = useRef(0)
  /** Pictures that can't be made yet; asked for again after the next read */
  const laterRef = useRef(new Set<string>())
  const pumpRef = useRef<() => void>(() => {})

  const read = useCallback(async (subpath: string[], onFocus = false,
    page = (listingRef.current.offset ?? 0) / MAX_LISTED_CLIPS) => {
    const id = ++readIdRef.current
    setNotice(null)
    if (!onFocus) setLoading(true)
    const started = performance.now()
    try {
      const next = await window.clip2short.listLibrary(subpath, showExportsRef.current, onFocus, page)
      if (id !== readIdRef.current) return
      setListing(next)
    } catch {
      if (id === readIdRef.current) setNotice('The folder could not be read')
    } finally {
      if (id === readIdRef.current) {
        readDoneRef.current = performance.now()
        lastReadMsRef.current = readDoneRef.current - started
        setLoading(false)
        laterRef.current.clear()
        pumpRef.current()
      }
    }
  }, [])

  const refresh = useCallback(() => void read(listingRef.current.subpath), [read])

  const pump = useCallback(() => {
    if (paramsRef.current.busy || !paramsRef.current.engineReady) return
    for (const key of wantedRef.current) {
      if (runningRef.current.size >= MAX_PARALLEL_THUMBS) return
      if (runningRef.current.has(key) || thumbsRef.current.has(key) ||
          pendingRef.current.has(key) || laterRef.current.has(key)) continue
      const jobId = crypto.randomUUID()
      runningRef.current.set(key, jobId)
      window.clip2short
        .getLibraryThumb(key, jobId)
        .catch(() => null)
        .then((thumb) => {
          const stopped = runningRef.current.get(key) !== jobId
          if (stopped) return
          runningRef.current.delete(key)
          if (thumb === 'later') {
            laterRef.current.add(key)
            pump()
            return
          }
          pendingRef.current.set(key, thumb)
          if (batchTimerRef.current === null) {
            batchTimerRef.current = window.setTimeout(() => {
              batchTimerRef.current = null
              const next = new Map(thumbsRef.current)
              for (const [id, picture] of pendingRef.current) next.set(id, picture)
              pendingRef.current.clear()
              thumbsRef.current = next
              setThumbs(next)
            }, 16)
          }
          pump()
        })
    }
  }, [])

  pumpRef.current = pump

  const stopThumb = useCallback((key: string) => {
    const jobId = runningRef.current.get(key)
    if (!jobId) return
    runningRef.current.delete(key)
    window.clip2short.cancelLibraryThumb(jobId).catch(() => {})
  }, [])

  const wantThumb = useCallback(
    (key: string, wanted: boolean) => {
      if (wanted) wantedRef.current.add(key)
      else {
        wantedRef.current.delete(key)
        stopThumb(key)
      }
      pump()
    },
    [pump, stopThumb]
  )

  useEffect(() => {
    if (params.busy) for (const key of [...runningRef.current.keys()]) stopThumb(key)
    else pump()
  }, [params.busy, params.engineReady, pump, stopThumb])

  const setVisible = useCallback(
    (visible: boolean) => {
      const was = visibleRef.current
      visibleRef.current = visible
      // The panel remounts when a folder appears: don't read the same folder twice in a row
      const justRead = performance.now() - readDoneRef.current < 500 && readDoneRef.current > 0
      if (visible && !was && !justRead && listingRef.current.folder !== null) refresh()
    },
    [refresh]
  )

  // The folder is known long before its list, which can take a while on a slow drive
  useEffect(() => {
    void window.clip2short
      .getLibraryFolder()
      .then((folder) => {
        if (folder === null || listingRef.current.folder !== null) return
        setLoading(true)
        listingRef.current = { ...EMPTY_LISTING, folder }
        setListing(listingRef.current)
        if (visibleRef.current) void read([])
      })
      .catch(() => {})
  }, [read])

  useEffect(() => {
    const onFocus = (): void => {
      // Skipped for slow folders (a network drive, a huge folder): there Refresh decides
      if (visibleRef.current && !paramsRef.current.busy && lastReadMsRef.current < FAST_READ_MS) {
        void read(listingRef.current.subpath, true)
      }
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [read])

  const clickRef = useRef(0)

  return {
    listing,
    loading,
    notice,
    showExports,
    thumbs,
    setVisible,
    refreshIfVisible: useCallback(() => {
      if (visibleRef.current && lastReadMsRef.current < FAST_READ_MS) refresh()
    }, [refresh]),
    refresh: useCallback(() => {
      // Pictures that failed before get another try
      const kept = new Map([...thumbsRef.current].filter(([, t]) => t !== null))
      thumbsRef.current = kept
      setThumbs(kept)
      refresh()
    }, [refresh]),
    openFolder: useCallback((subpath: string[]) => void read(subpath, false, 0), [read]),
    goToPage: useCallback((page: number) => void read(listingRef.current.subpath, false, page), [read]),
    toggleExports: useCallback(() => {
      showExportsRef.current = !showExportsRef.current
      setShowExports(showExportsRef.current)
      void read(listingRef.current.subpath, false, 0)
    }, [read]),
    pickFolder: useCallback(() => {
      void window.clip2short.pickLibraryFolder().then((picked) => {
        if (picked) void read([], false, 0)
      })
    }, [read]),
    openClip: useCallback(
      (clip: LibraryClip) => {
        const click = ++clickRef.current
        setNotice(null)
        stopThumb(clip.key)
        void window.clip2short.checkLibraryClip(clip.path).then((result) => {
          // A later click wins
          if (click !== clickRef.current) return
          if (result === 'ok') paramsRef.current.onOpen(clip.path)
          else if (result === 'recording') setNotice(`Still being recorded: ${clip.name}`)
          else if (result === 'missing') setNotice(`This file is gone: ${clip.name}`)
          else setNotice(`This file can't be read: ${clip.name}`)
        })
      },
      [stopThumb]
    ),
    wantThumb
  }
}
