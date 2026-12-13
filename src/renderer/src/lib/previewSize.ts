/** Resize and redraw together before paint. Changing the canvas size clears its pixels. */
export function observePreviewWidth(canvas: HTMLCanvasElement, redraw: (width: number) => void) {
  const observer = new ResizeObserver(([entry]) => {
    const width = entry.devicePixelContentBoxSize[0]?.inlineSize ?? 0
    if (width > 0) redraw(width)
  })
  observer.observe(canvas, { box: 'device-pixel-content-box' })
  return () => observer.disconnect()
}
