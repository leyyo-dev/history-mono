-- Who wrote names the kind of the call and what it was (`createdBy` of @leyyo/entity 2.0.28):
-- `http` and `PUT /bikes/:id`, `cron` and its job, `event` and its topic.
ALTER TABLE histories ADD COLUMN by_kind TEXT;
ALTER TABLE histories ADD COLUMN by_source TEXT;
