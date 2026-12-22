import { describe, it, expect } from 'vitest';
import { currentNav, headerHtml, tabsHtml, footerHtml, SECTIONS } from '../public/nav.js';

const where = (path, search = '') => {
  const { section, tab } = currentNav(path, search);
  return section ? `${section.label} › ${tab.label}` : null;
};

describe('site navigation (public/nav.js)', () => {
  it('knows which section and tab each page is', () => {
    expect(where('/')).toBe('Photos › Timeline');
    expect(where('/', '?q=Lily+beach')).toBe('Photos › Timeline');
    expect(where('/', '?q=on+this+day')).toBe('Photos › On this day');
    expect(where('/calendar')).toBe('Photos › Calendar');
    expect(where('/map')).toBe('Photos › Map');
    expect(where('/albums')).toBe('Albums › All albums');
    expect(where('/albums', '?album=trip:2025-07-12_2025-07-16')).toBe('Albums › All albums');
    expect(where('/albums', '?album=favorites')).toBe('Albums › Favorites');
    expect(where('/', '?grow=1')).toBe('Growing up › Growing up');
    expect(where('/', '?grow=1&person=3&by=month')).toBe('Growing up › Growing up');
    expect(where('/', '?grow=1&by=side&people=3,4')).toBe('Growing up › Growing up');
    expect(where('/quotes')).toBe('Quotes & stories › Quotes & stories');
    expect(where('/slideshow')).toBe('Watch & make › Slideshow');
    expect(where('/recaps')).toBe('Watch & make › Recaps');
    expect(where('/book')).toBe('Watch & make › Photo book');
    expect(where('/review')).toBe(null);
    expect(where('/admin/people')).toBe(null);
  });

  it('marks the current section and tab, and only shows tabs for sections that have several', () => {
    const header = headerHtml('/map');
    expect(header).toMatch(/data-section="photos" aria-current="page"/);
    expect(header).not.toMatch(/data-section="albums" aria-current/);
    expect(tabsHtml('/map')).toMatch(/<a href="\/map" aria-current="page">Map<\/a>/);
    expect(tabsHtml('/quotes')).toBe('');
    expect(tabsHtml('/review')).toBe('');
    expect(headerHtml('/review')).toMatch(/class="nav-pill nav-review" aria-current="page"/);
  });

  it('has every section in the phone bar and the admin link only for the admin', () => {
    const footer = footerHtml('/');
    for (const s of SECTIONS) expect(footer).toContain(`data-section="${s.key}"`);
    expect(footer).toMatch(/<a href="\/admin" class="admin-only" hidden>/);
  });
});
