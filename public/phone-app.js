// On every page: makes the site installable as a phone app (registers public/sw.js) and remembers
// Android's "install" offer so the Phone app page can show an Install button.
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => console.warn('App helper not started', err));
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.fpInstallPrompt = e;
  window.dispatchEvent(new Event('fp-installable'));
});

// Inside the app the "Phone app" link has nothing left to offer.
if (isStandalone()) document.documentElement.classList.add('in-app');
