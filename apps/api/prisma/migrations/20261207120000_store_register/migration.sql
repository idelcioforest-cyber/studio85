-- Caixa da conveniência: venda no balcão (sem cliente do app), abertura, retiradas, reforços e fechamento
-- AlterTable
ALTER TABLE `store_orders` ADD COLUMN `sold_by_id` VARCHAR(191) NULL,
    MODIFY `user_id` VARCHAR(191) NULL,
    MODIFY `fulfillment` ENUM('DELIVERY', 'PICKUP', 'COUNTER') NOT NULL,
    MODIFY `payment_method` ENUM('PIX_ONLINE', 'CARD_ONLINE', 'CASH', 'CARD_ON_DELIVERY', 'PIX_COUNTER', 'DEBIT_COUNTER', 'CREDIT_COUNTER') NOT NULL;

-- CreateTable
CREATE TABLE `store_cash_sessions` (
    `id` VARCHAR(191) NOT NULL,
    `open_key` VARCHAR(10) NULL,
    `opening_cents` INTEGER NOT NULL,
    `opened_by_id` VARCHAR(191) NOT NULL,
    `opened_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `closed_by_id` VARCHAR(191) NULL,
    `closed_at` DATETIME(3) NULL,
    `expected_cents` INTEGER NULL,
    `counted_cents` INTEGER NULL,
    `close_note` VARCHAR(300) NULL,

    UNIQUE INDEX `store_cash_sessions_open_key_key`(`open_key`),
    INDEX `store_cash_sessions_opened_at_idx`(`opened_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `store_cash_movements` (
    `id` VARCHAR(191) NOT NULL,
    `session_id` VARCHAR(191) NOT NULL,
    `type` ENUM('SALE', 'APP_ORDER', 'REFUND', 'SUPPLY', 'WITHDRAWAL') NOT NULL,
    `method` ENUM('PIX_ONLINE', 'CARD_ONLINE', 'CASH', 'CARD_ON_DELIVERY', 'PIX_COUNTER', 'DEBIT_COUNTER', 'CREDIT_COUNTER') NOT NULL,
    `amount_cents` INTEGER NOT NULL,
    `order_id` VARCHAR(191) NULL,
    `user_id` VARCHAR(191) NULL,
    `reason` VARCHAR(160) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `store_cash_movements_session_id_created_at_idx`(`session_id`, `created_at`),
    INDEX `store_cash_movements_order_id_idx`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `store_cash_movements` ADD CONSTRAINT `store_cash_movements_session_id_fkey` FOREIGN KEY (`session_id`) REFERENCES `store_cash_sessions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `store_cash_movements` ADD CONSTRAINT `store_cash_movements_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `store_orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

