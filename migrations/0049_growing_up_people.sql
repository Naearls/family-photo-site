-- Who appears in Growing up on the timeline, ticked on Admin > People. While nobody is ticked, everyone
-- with photos is shown (as before), so the view doesn't go empty until the admin picks.
ALTER TABLE people ADD COLUMN growing_up INTEGER NOT NULL DEFAULT 0;
