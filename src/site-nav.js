// Puts the site's menus into every page that asks for them (<header class="top" data-site-nav>), on the way out,
// so each page has the same header without carrying its own copy. What's in the menus: public/nav.js.
import { headerHtml, tabsHtml, footerHtml } from '../public/nav.js';

export const NAV_SCRIPT = '<script type="module" src="/site-nav.js"></script>';

/** The page with the header, section tabs, ☰ menu and phone bottom bar filled in (others unchanged). */
export function withSiteNav(res, url) {
  if (typeof HTMLRewriter === 'undefined') return res;
  const { pathname: path, search } = url;
  let wanted = false;
  return new HTMLRewriter()
    .on('header[data-site-nav]', {
      element(el) {
        wanted = true;
        el.removeAttribute('data-site-nav');
        el.setAttribute('class', `${el.getAttribute('class') || 'top'} site-top`);
        el.setInnerContent(headerHtml(path, search), { html: true });
        const tabs = tabsHtml(path, search);
        if (tabs) el.after(tabs, { html: true });
      },
    })
    .on('body', {
      element(el) {
        // The body tag comes before the header, so whether the page wants the menus is only known at its end.
        el.onEndTag((end) => { if (wanted) end.before(footerHtml(path, search) + NAV_SCRIPT, { html: true }); });
      },
    })
    .transform(res);
}
