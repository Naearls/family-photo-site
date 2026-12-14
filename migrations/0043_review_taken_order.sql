-- Review's "Sort by: Date taken" (src/review-order.js): the photos waiting for review, in the order they were
-- taken, read straight from a small index (only photos still waiting are in it) instead of sorting the pile.
CREATE INDEX photos_review_taken ON photos(taken_at, id) WHERE faces_processed = 0;
