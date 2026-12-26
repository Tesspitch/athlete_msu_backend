-- Allow registration before a BIB is assigned.
-- Keep existing BIB values and preserve leading zeros or letters.
ALTER TABLE `Event_Regis`
    MODIFY COLUMN `bib_number` VARCHAR(10) NULL DEFAULT NULL;
