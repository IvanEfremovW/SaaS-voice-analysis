-- The clients' phone numbers already saved, in the one format new calls get (app/modules/data/call/phone.ts):
-- "+<country code> XXX XXX XX-XX", e.g. "+7 900 123 45-67". The same rules: separators dropped, 11 digits
-- starting with 8 and no "+" are +7, 10 digits and no "+" get +7. Numbers it can't read stay as they are.
WITH written AS (
  SELECT id,
         btrim(client_phone) LIKE '+%' AS has_plus,
         regexp_replace(client_phone, '\D', '', 'g') AS digits
  FROM "call"
  WHERE btrim(client_phone) ~ '^\+?[0-9 ().-]+$'
), normalized AS (
  SELECT id,
         CASE
           WHEN NOT has_plus AND length(digits) = 11 AND left(digits, 1) = '8' THEN '7' || substr(digits, 2)
           WHEN NOT has_plus AND length(digits) = 10 THEN '7' || digits
           ELSE digits
         END AS digits
  FROM written
)
UPDATE "call" AS c
SET client_phone = '+' || left(n.digits, length(n.digits) - 10)
  || ' ' || substr(right(n.digits, 10), 1, 3)
  || ' ' || substr(right(n.digits, 10), 4, 3)
  || ' ' || substr(right(n.digits, 10), 7, 2)
  || '-' || substr(right(n.digits, 10), 9, 2)
FROM normalized AS n
WHERE c.id = n.id
  AND length(n.digits) BETWEEN 11 AND 13
  AND left(n.digits, 1) <> '0';
