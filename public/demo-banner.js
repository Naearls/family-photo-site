// Added to every page of the demo site (src/demo.js): a banner saying it's the demo, buttons to
// start it over or leave, and the "getting the demo ready" progress the first time it opens.
const css = `
.demo-bar { position: sticky; top: 0; z-index: 1000; display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center;
  justify-content: center; padding: 8px 12px; background: #7c3aed; color: #fff; font: 14px/1.3 system-ui, sans-serif; }
.demo-bar b { font-weight: 700; }
.demo-bar button, .demo-bar a { font: inherit; color: #fff; background: rgba(255,255,255,.18); border: 1px solid rgba(255,255,255,.5);
  border-radius: 999px; padding: 4px 12px; cursor: pointer; text-decoration: none; }
.demo-bar button:hover, .demo-bar a:hover { background: rgba(255,255,255,.3); }
.demo-setup { position: fixed; inset: 0; z-index: 1001; display: grid; place-items: center; background: rgba(20,10,40,.72); }
.demo-setup div { background: #fff; color: #222; border-radius: 14px; padding: 24px 28px; max-width: 360px; text-align: center;
  font: 16px/1.4 system-ui, sans-serif; box-shadow: 0 10px 40px rgba(0,0,0,.3); }
.demo-setup progress { width: 100%; height: 12px; margin-top: 12px; }
.demo-tips { background: #f5f0ff; color: #222; border-bottom: 2px solid #7c3aed;
  padding: 12px 16px 14px; font: 15px/1.45 system-ui, sans-serif; max-height: 70vh; overflow: auto; }
.demo-tips h2 { font-size: 16px; margin: 0 0 6px; }
.demo-tips ul { margin: 0; padding-left: 20px; columns: 2 340px; column-gap: 28px; }
.demo-tips li { margin: 0 0 6px; break-inside: avoid; }
.demo-tips a { color: #5b21b6; }
`;

const post = (path) => fetch(path, { method: 'POST', credentials: 'same-origin' }).then(async (r) => {
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Something went wrong');
  return data;
});

function overlay() {
  const box = document.createElement('div');
  box.className = 'demo-setup';
  box.innerHTML = '<div><b>Getting the demo ready…</b><p class="msg">Loading the Harper family’s photos.</p><progress max="1" value="0"></progress></div>';
  document.body.append(box);
  return {
    show: (s) => {
      box.querySelector('progress').max = s.total || 1;
      box.querySelector('progress').value = s.done || 0;
      box.querySelector('.msg').textContent = `${s.done || 0} of ${s.total} photos`;
    },
    fail: (msg) => { box.querySelector('.msg').textContent = `That didn’t work: ${msg}. Reload the page to try again.`; },
  };
}

/** Runs setup steps until every stock photo is in, then reloads the page. */
async function fill(status) {
  const ui = overlay();
  ui.show(status);
  try {
    let tries = 0;
    while (!status.ready) {
      const before = status.done;
      status = await post('/api/demo/step');
      ui.show(status);
      tries = status.done === before ? tries + 1 : 0;
      if (tries > 3) throw new Error('the photos aren’t downloading');
    }
    location.reload();
  } catch (err) {
    ui.fail(err.message);
  }
}

// "What to try": a short tour of what the site can do, with links into the demo.
const TIPS = [
  ['Timeline', '/', 'scroll the Harpers’ photos, tap one to open it, then ⛶ Full screen (pinch or double-tap to zoom). Use Show for only photos, videos or PDFs.'],
  ['Search', '/', 'one box for everything: “Lily beach”, “Owen age 3”, “June to August”, a place like “Outer Banks” or “Colorado”, or what’s in the picture. Similar words count unless you tick Exact match only.'],
  ['On this day and Growing up', '/', 'tabs under Photos and the Growing up section. Growing up shows a photo of each child near every birthday, and ticking two or more names puts the kids side by side at the same age (say 4 months) as a collage you can save.'],
  ['Favorites and albums', '/albums', 'tap ☆ Favorite on any photo for the family’s Favorites album, or Add to album to make your own. Trips, holidays and birthdays get albums by themselves.'],
  ['Map and Calendar', '/map', 'every photo where it was taken, and a month at a time. On a photo, See more photos from this location finds others taken nearby.'],
  ['Upload', '/upload', 'add your own photos or videos, or paste an iCloud Shared Album link and the site brings them all in by itself. The date and place come from each photo.'],
  ['Review', '/review', 'where new photos are checked: who’s in them (the site suggests faces, pets and people in videos), tags (your last few are one tap away), dates and approve. Sort by taken or uploaded, group by upload or place, and pick several at once.'],
  ['Hearts, comments and stories', '/comments', 'tap ♥ or Comment on a photo, or Record a story to keep someone telling it in their own voice.'],
  ['Slideshow and photo book', '/slideshow', 'for a TV or spare tablet, and a book you can print.'],
  ['Phone app', '/phone', 'put the site on a phone’s home screen with its own icon; on Android it shows up in the Share menu. No app store.'],
  ['Admin', '/admin', 'teach faces and pets (draw a box around one the site missed), rename or merge tags and names everywhere, set your family’s priorities for search to look for (the lake house, a red tractor), Trash, and who can email photos in.'],
];

function tips(bar) {
  const panel = document.createElement('div');
  panel.className = 'demo-tips';
  panel.hidden = true;
  panel.id = 'demo-tips';
  const h = Object.assign(document.createElement('h2'), { textContent: 'Things to try' });
  const ul = document.createElement('ul');
  for (const [name, href, text] of TIPS) {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('a'), { href, textContent: name }), `: ${text}`);
    ul.append(li);
  }
  panel.append(h, ul);
  bar.after(panel);
  const button = Object.assign(document.createElement('button'), { type: 'button', textContent: 'What to try' });
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', 'demo-tips');
  button.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
  });
  return button;
}

async function start() {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);

  const bar = document.createElement('div');
  bar.className = 'demo-bar';
  bar.setAttribute('role', 'note');
  bar.innerHTML = '<span><b>Demo site.</b> A made-up family with stock photos. Try anything: it all starts over every night.</span>';
  const again = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Start the demo over' });
  let armed = false;
  again.addEventListener('click', async () => {
    if (!armed) { armed = true; again.textContent = 'Tap again to undo all changes'; setTimeout(() => { armed = false; again.textContent = 'Start the demo over'; }, 4000); return; }
    again.disabled = true;
    try { await fill(await post('/api/demo/reset')); } catch (err) { again.textContent = err.message; }
  });
  const leave = Object.assign(document.createElement('a'), { href: '/logout', textContent: 'Leave the demo' });
  document.body.prepend(bar);
  bar.append(tips(bar), again, leave);

  const status = await fetch('/api/demo/status', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => null);
  // Where to set up a site like this for your own family (the public copy's setup guide).
  if (status?.getYourOwnUrl) {
    bar.insertBefore(Object.assign(document.createElement('a'), {
      href: status.getYourOwnUrl, target: '_blank', rel: 'noopener', textContent: 'Get your own site',
    }), again);
  }
  if (status && !status.ready) fill(status);
}

start();
