-- Origem da foto do produto quando não é do dono (crédito exigido pela licença)
ALTER TABLE `store_products` ADD COLUMN `image_source` VARCHAR(60) NULL;
