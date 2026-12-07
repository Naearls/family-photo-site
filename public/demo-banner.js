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
  bar.append(again, leave);
  document.body.prepend(bar);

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
