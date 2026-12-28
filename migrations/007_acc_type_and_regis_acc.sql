-- Allow unsized souvenirs/medals in Regis_Item_Acc (acc_size_id = NULL when no size is required)
ALTER TABLE `Regis_Item_Acc`
  MODIFY COLUMN `acc_size_id` INT NULL;

-- Seed default accessory types if not already present
INSERT INTO `Acc_Type` (`acc_type_name`)
SELECT 'เสื้อแข่งขัน' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `Acc_Type` WHERE `acc_type_name` = 'เสื้อแข่งขัน');

INSERT INTO `Acc_Type` (`acc_type_name`)
SELECT 'เสื้อ Finisher' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `Acc_Type` WHERE `acc_type_name` = 'เสื้อ Finisher');

INSERT INTO `Acc_Type` (`acc_type_name`)
SELECT 'เหรียญรางวัล' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `Acc_Type` WHERE `acc_type_name` = 'เหรียญรางวัล');

INSERT INTO `Acc_Type` (`acc_type_name`)
SELECT 'ของที่ระลึก' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `Acc_Type` WHERE `acc_type_name` = 'ของที่ระลึก');

-- Seed Freesize option in Size if not already present
INSERT INTO `Size` (`size_name`, `sort_order`)
SELECT 'Freesize', 8 FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `Size` WHERE `size_name` = 'Freesize');
