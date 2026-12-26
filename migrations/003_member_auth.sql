-- Review existing usernames and UUIDs for duplicates before applying.
-- Requires the Member table from the baseline schema.
ALTER TABLE `Member` ADD UNIQUE KEY `uq_member_username` (`username`);
ALTER TABLE `Member` ADD UNIQUE KEY `uq_member_uuid` (`mem_uuid`);

CREATE TABLE `Member_Session` (
    `token_hash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    `mem_id` INT NOT NULL,
    `expires_at` DATETIME NOT NULL,
    PRIMARY KEY (`token_hash`),
    KEY `idx_session_expiry` (`expires_at`),
    KEY `idx_session_member` (`mem_id`),
    CONSTRAINT `fk_session_member` FOREIGN KEY (`mem_id`) REFERENCES `Member` (`mem_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE `Auth_RateLimit` (
    `bucket_key` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    `window_at` BIGINT UNSIGNED NOT NULL,
    `attempts` INT UNSIGNED NOT NULL,
    PRIMARY KEY (`bucket_key`, `window_at`),
    KEY `idx_auth_rate_window` (`window_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
