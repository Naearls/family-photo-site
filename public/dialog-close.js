// Closes a dialog when someone clicks the dimmed area around it.
// Only when the click both started and ended on the dialog itself: a click that starts inside
// (picking a tag suggestion, dragging to select text) can end up reported on the dialog and must not close it.
export function closeOnBackdrop(dlg, onClose = () => dlg.close()) {
  let downOnDialog = false;
  dlg.addEventListener('pointerdown', (e) => { downOnDialog = e.target === dlg; });
  dlg.addEventListener('click', (e) => {
    const ok = downOnDialog && e.target === dlg;
    downOnDialog = false;
    if (ok) onClose();
  });
}
