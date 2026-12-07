-- Family members who have passed away (set by the admin on Admin > People), for the "In loving memory" albums.
ALTER TABLE people ADD COLUMN deceased INTEGER NOT NULL DEFAULT 0;
ALTER TABLE people ADD COLUMN passed_on TEXT; -- "YYYY-MM-DD", optional
