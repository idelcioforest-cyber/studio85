import { z } from 'zod';
import { RegisterSchema, ResetPasswordSchema } from './auth';

const optionalPhone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[^\d+]/g, ''))
  .refine((v) => v === '' || /^\+?[1-9]\d{9,14}$/.test(v), 'Celular com DDD (ex.: 51999998888)')
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

/** Dono cadastra um funcionário: o acesso entra com senha provisória, trocada no primeiro login */
export const CreateStaffSchema = z.object({
  name: RegisterSchema.shape.name,
  email: RegisterSchema.shape.email,
  phone: optionalPhone,
});

export type CreateStaffInput = z.infer<typeof CreateStaffSchema>;

export const UpdateStaffSchema = z.object({
  name: RegisterSchema.shape.name,
  phone: optionalPhone,
});

export type UpdateStaffInput = z.infer<typeof UpdateStaffSchema>;

export const StaffStatusSchema = z.object({
  active: z.boolean(),
});

export type StaffStatusInput = z.infer<typeof StaffStatusSchema>;

/** Primeiro acesso do funcionário: só cria a senha própria (não pede CPF) */
export const FirstPasswordSchema = z.object({
  newPassword: ResetPasswordSchema.shape.newPassword,
});

export type FirstPasswordInput = z.infer<typeof FirstPasswordSchema>;
