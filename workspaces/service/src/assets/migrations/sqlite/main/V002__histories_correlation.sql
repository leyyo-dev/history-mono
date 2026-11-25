-- The entries of one request: the filter finds them by correlation_id (eq, in).
CREATE INDEX ix_histories_correlation ON histories (correlation_id);
