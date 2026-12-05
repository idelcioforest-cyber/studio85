-- Tele por distância de rua (faixas, valor acima da última e distância máxima) e chave para liberar os pedidos pelo app
ALTER TABLE `store_settings`
  ADD COLUMN `delivery_bands_json` VARCHAR(500) NOT NULL DEFAULT '[{"upToKm":3,"feeCents":500}]',
  ADD COLUMN `delivery_beyond_fee_cents` INTEGER NOT NULL DEFAULT 900,
  ADD COLUMN `delivery_max_km` DOUBLE NULL,
  ADD COLUMN `orders_enabled` BOOLEAN NOT NULL DEFAULT false;

-- Posição do endereço no mapa (guardada para não consultar o mapa a cada pedido)
ALTER TABLE `addresses`
  ADD COLUMN `lat` DOUBLE NULL,
  ADD COLUMN `lng` DOUBLE NULL,
  ADD COLUMN `geo_key` VARCHAR(255) NULL;

-- Distância de rua de cada entrega
ALTER TABLE `store_orders` ADD COLUMN `delivery_distance_m` INTEGER NULL;
