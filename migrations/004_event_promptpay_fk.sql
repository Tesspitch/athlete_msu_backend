-- Add nullable FK from Event to PromptPay_Recipient so each event explicitly
-- references the recipient account used to generate its registration PromptPay QR.
-- Existing and free events can leave promptpay_recipient_id as NULL.

ALTER TABLE `Event`
    ADD COLUMN `promptpay_recipient_id` INT NULL DEFAULT NULL;

ALTER TABLE `Event`
    ADD INDEX `idx_event_promptpay_recipient_id` (`promptpay_recipient_id`);

ALTER TABLE `Event`
    ADD CONSTRAINT `fk_event_promptpay_recipient_id`
        FOREIGN KEY (`promptpay_recipient_id`)
        REFERENCES `PromptPay_Recipient` (`promptpay_recipient_id`)
        ON DELETE RESTRICT ON UPDATE RESTRICT;
