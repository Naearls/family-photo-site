// Shows each tag in a tags box as a button with an ×, so anyone can take a tag off with one tap
// instead of editing the comma-separated text. The text box stays the place to type new tags.

/** The tags in a box: "beach, Birthday #cake" → ["beach", "Birthday", "cake"]. */
export function tagsIn(text) {
  return String(text || '').split(/[,;#]/).map((t) => t.trim()).filter(Boolean);
}

/** The box's text with one tag taken off (matched ignoring case and a leading #). */
export function withoutTag(text, tag) {
  const norm = (t) => t.toLowerCase().replace(/\s+/g, ' ');
  return tagsIn(text).filter((t) => norm(t) !== norm(tag)).join(', ');
}

/** Puts the tag buttons under a tags input. They redraw whenever the input fires 'input'. */
export function attachTagChips(input) {
  if (input.dataset.tagChips) return;
  input.dataset.tagChips = '1';
  const row = document.createElement('div');
  row.className = 'chips-row tag-chips';
  row.hidden = true;
  (input.closest('label') || input).after(row);
  const draw = () => {
    const tags = [...new Map(tagsIn(input.value).map((t) => [t.toLowerCase(), t])).values()];
    row.replaceChildren(...tags.map((tag) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle tag-chip', title: 'Take this tag off' });
      b.append(`#${tag} `, Object.assign(document.createElement('span'), { className: 'x', textContent: '×' }));
      b.setAttribute('aria-label', `Take off #${tag}`);
      b.addEventListener('click', () => {
        input.value = withoutTag(input.value, tag);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      return b;
    }));
    row.hidden = !tags.length;
  };
  input.addEventListener('input', draw);
  draw();
}
