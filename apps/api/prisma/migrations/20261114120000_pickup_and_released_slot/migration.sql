-- Retirada escolhida no agendamento (espera, busca num horário ou no fim do dia)
-- e horário liberado pelo dono (a lavagem passa para outro período do mesmo dia).
ALTER TABLE `appointments`
  ADD COLUMN `pickup_preference` ENUM('WAIT', 'LATER', 'END_OF_DAY') NULL,
  ADD COLUMN `pickup_at` DATETIME(3) NULL,
  ADD COLUMN `work_starts_at` DATETIME(3) NULL,
  ADD COLUMN `work_ends_at` DATETIME(3) NULL;

CREATE INDEX `appointments_work_starts_at_work_ends_at_idx` ON `appointments`(`work_starts_at`, `work_ends_at`);

-- Mensagem de agendamento confirmado: a retirada vai logo depois do aviso de chegada.
-- Se o dono já tiver colocado a variável, nada muda.
UPDATE `message_templates`
SET `body` = REPLACE(`body`, '{aviso_chegada}', '{aviso_chegada} {retirada}')
WHERE `key` = 'APPOINTMENT_CONFIRMED' AND `body` LIKE '%{aviso_chegada}%' AND `body` NOT LIKE '%{retirada}%';
