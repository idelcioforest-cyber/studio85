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

/** Clientes do app, para o dono: busca por nome, e-mail ou celular, 30 por página */
export const CUSTOMERS_PAGE_SIZE = 30;

export const CustomerListQuerySchema = z.object({
  q: z.string().trim().max(60, 'Busca muito longa').optional().default(''),
  page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
});

export type CustomerListQueryInput = z.infer<typeof CustomerListQuerySchema>;

/** Dono corrige os dados de um cliente: nome, e-mail de entrada e celular (CPF e senha não passam por aqui) */
export const UpdateCustomerSchema = z.object({
  name: RegisterSchema.shape.name,
  email: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), RegisterSchema.shape.email.nullable()),
  phone: optionalPhone,
});

export type UpdateCustomerInput = z.infer<typeof UpdateCustomerSchema>;
