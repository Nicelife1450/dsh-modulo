type View = Pick<HTMLElement, 'clientWidth' | 'clientHeight' | 'scrollLeft' | 'scrollTop'>;
type Size = { width: number; height: number };
export const minZoom = 0.45;
export const maxZoom = 1.6;

// The plane starts half a viewport from each edge of the scroll area.
// At rest, center small diagrams and align larger ones to the top left.
export function graphOrigin(size: Size, scale: number, view: View) {
  return {
    x: Math.round(Math.min(view.clientWidth, Math.ceil(size.width * scale)) / 2),
    y: Math.round(Math.min(view.clientHeight, Math.ceil(size.height * scale)) / 2),
  };
}

export function wheelZoom(scale: number, delta: number, mode: number) {
  const pixels = delta * (mode === 1 ? 32 : mode === 2 ? 300 : 1);
  const factor = Math.exp(Math.max(-0.3, Math.min(0.3, -pixels * 0.0015)));
  // Fit can start below the manual minimum. Zooming out must never enlarge it.
  return Math.min(maxZoom, Math.max(Math.min(scale, minZoom), scale * factor));
}

export function zoomAt(view: View, scale: number, next: number, mouse: { x: number; y: number }) {
  const x = mouse.x - view.clientWidth / 2;
  const y = mouse.y - view.clientHeight / 2;
  const ratio = next / scale;
  const left = (view.scrollLeft + x) * ratio;
  const top = (view.scrollTop + y) * ratio;
  // The viewport itself can grow when zooming in on a short graph.
  return (resized: View) => ({
    left: left + resized.clientWidth / 2 - mouse.x,
    top: top + resized.clientHeight / 2 - mouse.y,
  });
}

/** Capture on the pressed child so an ordinary click still reaches its button. */
export function bindGraphPan(view: HTMLElement, onPan: () => void) {
  let press: { id: number; x: number; y: number; time: number } | undefined;
  let dragged = false;

  function down(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary) return;
    dragged = false;
    if (event.pointerType !== 'mouse') return;
    (event.target as Element).setPointerCapture(event.pointerId);
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
  }

  function move(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    const dx = event.clientX - press.x, dy = event.clientY - press.y;
    if (!dragged) {
      // A held press allows fine adjustments. Ignore small jitters during clicks.
      if (Math.hypot(dx, dy) < (event.timeStamp - press.time >= 180 ? 2 : 5)) return;
      dragged = true;
      view.dataset.panning = 'true';
      onPan();
    }
    // Carry fractional movement forward instead of losing it to scroll rounding.
    const stepX = Math.round(dx), stepY = Math.round(dy);
    view.scrollLeft -= stepX;
    view.scrollTop -= stepY;
    press.x += stepX;
    press.y += stepY;
  }

  function finish(event: PointerEvent) {
    if (press?.id !== event.pointerId) return;
    press = undefined;
    delete view.dataset.panning;
  }

  function blockDragClick(event: MouseEvent) {
    if (!dragged || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
  }

  const controller = new AbortController();
  const { signal } = controller;
  view.addEventListener('pointerdown', down, { signal });
  view.addEventListener('pointermove', move, { signal });
  view.addEventListener('pointerup', finish, { signal });
  view.addEventListener('pointercancel', finish, { signal });
  view.addEventListener('lostpointercapture', finish, { signal });
  view.addEventListener('click', blockDragClick, { signal, capture: true });
  view.addEventListener('dblclick', blockDragClick, { signal, capture: true });
  return () => {
    controller.abort();
    delete view.dataset.panning;
  };
}
