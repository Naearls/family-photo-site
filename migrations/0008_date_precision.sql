-- How exact a typed-in date is: NULL or 'day' = a real day, 'month' = only the month is known, 'year' = only the year.
ALTER TABLE photos ADD COLUMN date_precision TEXT;
CREATE INDEX photos_source ON photos(taken_at_source);
