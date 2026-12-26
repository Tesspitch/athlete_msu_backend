-- Apply after the baseline migration in the target database.
-- Record a new recipient row when the PromptPay ID changes so existing
-- payments keep the recipient originally selected for them.

CREATE TABLE `PromptPay_Recipient` (
    `promptpay_recipient_id` INT NOT NULL AUTO_INCREMENT,
    `display_name` VARCHAR(150) NOT NULL,
    `promptpay_id` VARCHAR(15) NOT NULL,
    `created_by` INT NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `is_active` TINYINT(1) NOT NULL DEFAULT 1,
    PRIMARY KEY (`promptpay_recipient_id`),
    KEY `idx_promptpay_recipient_created_by` (`created_by`),
    CONSTRAINT `fk_promptpay_recipient_created_by`
        FOREIGN KEY (`created_by`) REFERENCES `Member` (`mem_id`)
        ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Existing payments and free registrations can leave the recipient unset.
ALTER TABLE `Payment`
    ADD COLUMN `promptpay_recipient_id` INT NULL DEFAULT NULL;

ALTER TABLE `Payment`
    ADD INDEX `idx_payment_promptpay_recipient_id` (`promptpay_recipient_id`);

ALTER TABLE `Payment`
    ADD CONSTRAINT `fk_payment_promptpay_recipient_id`
        FOREIGN KEY (`promptpay_recipient_id`)
        REFERENCES `PromptPay_Recipient` (`promptpay_recipient_id`)
        ON DELETE RESTRICT ON UPDATE RESTRICT;
