-- Allow unassigned BIB on new registrations and NULL verify_by for pending/auto-verified payments.
ALTER TABLE `Event_Regis`
    MODIFY COLUMN `bib_number` VARCHAR(10) NULL DEFAULT NULL;

ALTER TABLE `Payment`
    MODIFY COLUMN `verify_by` INT NULL DEFAULT NULL;

-- Seed Payment_Status lookup rows idempotently.
INSERT INTO `Payment_Status` (`status`)
SELECT 'PENDING' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `Payment_Status` WHERE `status` = 'PENDING');

INSERT INTO `Payment_Status` (`status`)
SELECT 'UNDER_REVIEW' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `Payment_Status` WHERE `status` = 'UNDER_REVIEW');

INSERT INTO `Payment_Status` (`status`)
SELECT 'PAID' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `Payment_Status` WHERE `status` = 'PAID');

INSERT INTO `Payment_Status` (`status`)
SELECT 'REJECTED' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `Payment_Status` WHERE `status` = 'REJECTED');

INSERT INTO `Payment_Status` (`status`)
SELECT 'FREE' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `Payment_Status` WHERE `status` = 'FREE');
