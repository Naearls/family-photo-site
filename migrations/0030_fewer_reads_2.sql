-- More reads saved (see 0029). Cloudflare's free plan allows 5 million database rows read a day.

-- Photos by where they were taken. "See more photos from this location" counts the photos near each photo
-- opened in the viewer, and without this it read through every photo on the site each time.
CREATE INDEX photos_place ON photos(lat, lon) WHERE lat IS NOT NULL;
