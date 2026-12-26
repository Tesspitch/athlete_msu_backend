-- Dynamic per-distance age groups and configurable age calculation rule per event.
-- Age calc rules:
--   YEAR_DIFF  = competition year - birth year (common Thai road race rule)
--   EXACT_DATE = completed full years as of Event_Detail.start_at

CREATE TABLE `Event_Item_AgeGroup` (
    `age_group_id` INT NOT NULL AUTO_INCREMENT,
    `evt_item_id` INT NOT NULL,
    `gender_id` INT NULL DEFAULT NULL,
    `group_name` VARCHAR(100) NOT NULL,
    `min_age` INT NULL DEFAULT NULL,
    `max_age` INT NULL DEFAULT NULL,
    `sort_order` INT NOT NULL DEFAULT 0,
    PRIMARY KEY (`age_group_id`),
    KEY `idx_age_group_evt_item_id` (`evt_item_id`),
    KEY `idx_age_group_gender_id` (`gender_id`),
    CONSTRAINT `fk_age_group_evt_item_id`
        FOREIGN KEY (`evt_item_id`) REFERENCES `Event_Item` (`evt_item_id`)
        ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT `fk_age_group_gender_id`
        FOREIGN KEY (`gender_id`) REFERENCES `Gender` (`gender_id`)
        ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

ALTER TABLE `Event_Detail`
    ADD COLUMN `age_calc_rule` VARCHAR(16) NOT NULL DEFAULT 'YEAR_DIFF';

ALTER TABLE `Event_Regis`
    ADD COLUMN `age_group_id` INT NULL DEFAULT NULL;

ALTER TABLE `Event_Regis`
    ADD INDEX `idx_event_regis_age_group_id` (`age_group_id`);

ALTER TABLE `Event_Regis`
    ADD CONSTRAINT `fk_event_regis_age_group_id`
        FOREIGN KEY (`age_group_id`) REFERENCES `Event_Item_AgeGroup` (`age_group_id`)
        ON DELETE SET NULL ON UPDATE RESTRICT;
