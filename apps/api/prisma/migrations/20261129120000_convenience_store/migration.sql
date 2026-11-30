-- Conveniência: loja com tele-entrega (produtos, estoque, pedidos, entregadores, áreas de entrega)
-- e ligações com pagamentos online, cupons e data de nascimento do cliente.

-- AlterTable
ALTER TABLE `coupons` ADD COLUMN `first_order_only` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `free_delivery` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `orders` ADD COLUMN `store_order_id` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `users` ADD COLUMN `birth_date` VARCHAR(10) NULL;

-- CreateTable
CREATE TABLE `store_settings` (
    `id` VARCHAR(191) NOT NULL,
    `store_name` VARCHAR(80) NOT NULL DEFAULT 'Conveniência Studio 85',
    `tagline` VARCHAR(160) NULL,
    `is_open` BOOLEAN NOT NULL DEFAULT true,
    `paused_until` DATETIME(3) NULL,
    `pause_reason` VARCHAR(120) NULL,
    `hours_json` TEXT NOT NULL,
    `delivery_enabled` BOOLEAN NOT NULL DEFAULT true,
    `pickup_enabled` BOOLEAN NOT NULL DEFAULT true,
    `min_order_cents` INTEGER NOT NULL DEFAULT 0,
    `free_delivery_above_cents` INTEGER NULL,
    `preparation_minutes` INTEGER NOT NULL DEFAULT 10,
    `accept_cash` BOOLEAN NOT NULL DEFAULT true,
    `accept_card_on_delivery` BOOLEAN NOT NULL DEFAULT true,
    `accept_pix_online` BOOLEAN NOT NULL DEFAULT true,
    `accept_card_online` BOOLEAN NOT NULL DEFAULT true,
    `legal_name` VARCHAR(150) NULL,
    `document` VARCHAR(20) NULL,
    `store_lat` DOUBLE NULL,
    `store_lng` DOUBLE NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_categories` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `slug` VARCHAR(60) NOT NULL,
    `icon` VARCHAR(30) NOT NULL DEFAULT 'package',
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `store_categories_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_products` (
    `id` VARCHAR(191) NOT NULL,
    `category_id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `description` VARCHAR(500) NULL,
    `unit_label` VARCHAR(40) NULL,
    `price_cents` INTEGER NOT NULL,
    `promo_price_cents` INTEGER NULL,
    `cost_cents` INTEGER NULL,
    `barcode` VARCHAR(20) NULL,
    `stock_qty` INTEGER NOT NULL DEFAULT 0,
    `min_stock` INTEGER NOT NULL DEFAULT 0,
    `track_stock` BOOLEAN NOT NULL DEFAULT true,
    `max_per_order` INTEGER NULL,
    `is_cold` BOOLEAN NOT NULL DEFAULT false,
    `is_age_restricted` BOOLEAN NOT NULL DEFAULT false,
    `is_featured` BOOLEAN NOT NULL DEFAULT false,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `tint` VARCHAR(20) NULL,
    `image_storage_key` VARCHAR(255) NULL,
    `image_mime_type` VARCHAR(60) NULL,
    `image_updated_at` DATETIME(3) NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `store_products_category_id_idx`(`category_id`),
    INDEX `store_products_is_active_idx`(`is_active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_stock_movements` (
    `id` VARCHAR(191) NOT NULL,
    `product_id` VARCHAR(191) NOT NULL,
    `type` ENUM('PURCHASE', 'SALE', 'CANCEL', 'ADJUSTMENT', 'LOSS') NOT NULL,
    `quantity` INTEGER NOT NULL,
    `balance_after` INTEGER NOT NULL,
    `unit_cost_cents` INTEGER NULL,
    `reason` VARCHAR(160) NULL,
    `order_id` VARCHAR(191) NULL,
    `user_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `store_stock_movements_product_id_created_at_idx`(`product_id`, `created_at`),
    INDEX `store_stock_movements_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_delivery_zones` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `neighborhoods_json` TEXT NOT NULL,
    `fee_cents` INTEGER NOT NULL,
    `eta_min_minutes` INTEGER NOT NULL,
    `eta_max_minutes` INTEGER NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_couriers` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `phone` VARCHAR(20) NULL,
    `vehicle` VARCHAR(60) NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `token_hash` VARCHAR(64) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `store_couriers_token_hash_key`(`token_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_orders` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `user_id` VARCHAR(191) NOT NULL,
    `status` ENUM('AWAITING_PAYMENT', 'PLACED', 'ACCEPTED', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED') NOT NULL DEFAULT 'PLACED',
    `fulfillment` ENUM('DELIVERY', 'PICKUP') NOT NULL,
    `payment_method` ENUM('PIX_ONLINE', 'CARD_ONLINE', 'CASH', 'CARD_ON_DELIVERY') NOT NULL,
    `paid_at` DATETIME(3) NULL,
    `change_for_cents` INTEGER NULL,
    `customer_name` VARCHAR(120) NOT NULL,
    `customer_phone` VARCHAR(20) NULL,
    `address_json` TEXT NULL,
    `neighborhood` VARCHAR(100) NULL,
    `zone_name` VARCHAR(60) NULL,
    `subtotal_cents` INTEGER NOT NULL,
    `discount_cents` INTEGER NOT NULL DEFAULT 0,
    `delivery_fee_cents` INTEGER NOT NULL DEFAULT 0,
    `total_cents` INTEGER NOT NULL,
    `cost_cents` INTEGER NOT NULL DEFAULT 0,
    `coupon_id` VARCHAR(191) NULL,
    `coupon_code` VARCHAR(40) NULL,
    `notes` VARCHAR(300) NULL,
    `has_age_restricted` BOOLEAN NOT NULL DEFAULT false,
    `age_confirmed_at` DATETIME(3) NULL,
    `document_checked_at` DATETIME(3) NULL,
    `delivery_code` VARCHAR(4) NOT NULL,
    `eta_min_minutes` INTEGER NOT NULL,
    `eta_max_minutes` INTEGER NOT NULL,
    `courier_id` VARCHAR(191) NULL,
    `courier_lat` DOUBLE NULL,
    `courier_lng` DOUBLE NULL,
    `courier_location_at` DATETIME(3) NULL,
    `placed_at` DATETIME(3) NULL,
    `accepted_at` DATETIME(3) NULL,
    `ready_at` DATETIME(3) NULL,
    `dispatched_at` DATETIME(3) NULL,
    `arrived_at` DATETIME(3) NULL,
    `delivered_at` DATETIME(3) NULL,
    `cancelled_at` DATETIME(3) NULL,
    `cancel_reason` VARCHAR(160) NULL,
    `cancelled_by` VARCHAR(20) NULL,
    `rating` INTEGER NULL,
    `rating_comment` VARCHAR(300) NULL,
    `rated_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `store_orders_code_key`(`code`),
    INDEX `store_orders_user_id_idx`(`user_id`),
    INDEX `store_orders_status_idx`(`status`),
    INDEX `store_orders_created_at_idx`(`created_at`),
    INDEX `store_orders_courier_id_idx`(`courier_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_order_items` (
    `id` VARCHAR(191) NOT NULL,
    `order_id` VARCHAR(191) NOT NULL,
    `product_id` VARCHAR(191) NULL,
    `name` VARCHAR(100) NOT NULL,
    `unit_label` VARCHAR(40) NULL,
    `unit_price_cents` INTEGER NOT NULL,
    `unit_cost_cents` INTEGER NULL,
    `quantity` INTEGER NOT NULL,
    `total_cents` INTEGER NOT NULL,
    `is_age_restricted` BOOLEAN NOT NULL DEFAULT false,

    INDEX `store_order_items_order_id_idx`(`order_id`),
    INDEX `store_order_items_product_id_idx`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_order_events` (
    `id` VARCHAR(191) NOT NULL,
    `order_id` VARCHAR(191) NOT NULL,
    `status` ENUM('AWAITING_PAYMENT', 'PLACED', 'ACCEPTED', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED') NULL,
    `message` VARCHAR(200) NOT NULL,
    `actor` VARCHAR(20) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `store_order_events_order_id_created_at_idx`(`order_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `orders_store_order_id_key` ON `orders`(`store_order_id`);

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_store_order_id_fkey` FOREIGN KEY (`store_order_id`) REFERENCES `store_orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_products` ADD CONSTRAINT `store_products_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `store_categories`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_stock_movements` ADD CONSTRAINT `store_stock_movements_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `store_products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_stock_movements` ADD CONSTRAINT `store_stock_movements_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `store_orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_orders` ADD CONSTRAINT `store_orders_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_orders` ADD CONSTRAINT `store_orders_courier_id_fkey` FOREIGN KEY (`courier_id`) REFERENCES `store_couriers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_orders` ADD CONSTRAINT `store_orders_coupon_id_fkey` FOREIGN KEY (`coupon_id`) REFERENCES `coupons`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_order_items` ADD CONSTRAINT `store_order_items_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `store_orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_order_items` ADD CONSTRAINT `store_order_items_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `store_products`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_order_events` ADD CONSTRAINT `store_order_events_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `store_orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
