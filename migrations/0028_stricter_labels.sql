-- Stricter spotted-label rules (public/labels.js LABELS_VERSION 2): drop saved labels the new rules
-- wouldn't keep, using the score saved with each one, so nobody has to scan every photo again.
-- Food and animals need 0.85 (bright bibs and puzzles were called pizza or cake, a toddler in grass a dog);
-- other things 0.6, scenes such as beach (saved from 0.4) keep theirs; in videos everything needs 0.85,
-- since one odd frame out of many used to be enough.
DELETE FROM photo_labels
WHERE hidden = 0 AND kind = 'thing' AND (
  (label IN ('pizza', 'cake', 'sandwich', 'hot dog', 'donut', 'ice cream', 'burrito', 'cheeseburger', 'bagel', 'pretzel',
    'bread', 'trifle', 'potpie', 'meat loaf', 'carbonara', 'guacamole', 'dog', 'cat', 'bird', 'horse', 'sheep', 'cow', 'bear', 'teddy bear')
    AND COALESCE(score, 0) < 0.85)
  OR (label NOT IN ('beach', 'lake', 'swimming', 'boating', 'snow', 'skiing', 'mountains', 'camping', 'halloween', 'christmas',
    'balloons', 'amusement park', 'graduation', 'wedding', 'music', 'baby', 'soccer', 'basketball', 'baseball', 'football',
    'golf', 'hockey', 'volleyball', 'playground', 'farm', 'zoo', 'aquarium', 'snorkeling', 'bike ride')
    AND COALESCE(score, 0) < 0.6)
  OR (photo_id IN (SELECT id FROM photos WHERE content_type LIKE 'video/%') AND COALESCE(score, 0) < 0.85)
);
-- Everything already looked at counts as done under the new rules (only new photos are scanned).
UPDATE photos SET labels_version = 2 WHERE labels_version = 1;
