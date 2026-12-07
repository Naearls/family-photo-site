-- The photo chosen to represent a person for one month, year or age on the growing-up page.
CREATE TABLE growing_picks (
  person_id INTEGER NOT NULL,
  period TEXT NOT NULL,      -- "2024", "2024-06" or "age-3"
  photo_id TEXT NOT NULL,
  PRIMARY KEY (person_id, period)
);
CREATE INDEX growing_picks_photo ON growing_picks(photo_id);
