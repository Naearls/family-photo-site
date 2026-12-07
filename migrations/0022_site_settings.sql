-- Settings for this copy of the site, set on the Getting started page (/setup) or learned by the site
-- itself: the site's name, the admin's name, its web address, its photo email address, and the
-- secret that signs login cookies (made automatically, so nobody has to invent one).
CREATE TABLE site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
