import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException } from '@nestjs/common';
import * as crypto from 'crypto';
import { ScheduleService } from '../src/modules/schedule/schedule.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { resolvePickup } from '../src/modules/appointments/appointments.service';
import { addDays, dayOfWeekOf, minutesToTime, timeToMinutes, toZonedDateString, zonedTimeToUtc } from '../src/common/utils/timezone.util';

const TZ = 'America/Sao_Paulo';

describe('Retirada e horário liberado pelo dono', () => {
  let schedule: ScheduleService;
  let prisma: PrismaService;
  let date: string;
  let shift: { start: number; end: number; capacity: number; tolerance: number };
  const created: string[] = [];

  const at = (minutes: number) => zonedTimeToUtc(date, minutesToTime(minutes), TZ);
  const book = async (startMin: number, durationMin = 60) => {
    const a = await prisma.appointment.create({
      data: {
        readableCode: `T-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        customerName: 'TESTE RETIRADA',
        vehicleLabel: 'CARRO DE TESTE',
        vehicleSize: 'MEDIUM',
        startsAt: at(startMin),
        endsAt: at(startMin + durationMin),
        totalPriceCents: 0,
        priceSnapshotJson: '{}',
      },
    });
    created.push(a.id);
    return a;
  };
  const used = async (time: number) => {
    const day = await schedule.getStaffAvailability(date, 60);
    return day.slots.find((s) => s.time === minutesToTime(time))?.used;
  };
  const move = (a: { id: string; startsAt: Date; endsAt: Date }, finish: number) =>
    prisma.$transaction(async (tx) => {
      const work = await schedule.moveWork(tx, a, minutesToTime(finish));
      await tx.appointment.update({ where: { id: a.id }, data: work });
      return work;
    });

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({ providers: [ScheduleService, PrismaService] }).compile();
    schedule = module.get(ScheduleService);
    prisma = module.get(PrismaService);

    // Um dia da semana com turno de pelo menos 3 h, daqui a uns 45 dias, sem dia especial
    const week = await schedule.getWeek();
    const day = week.find((d) => d.isActive && d.shifts.some((s) => s.isActive && timeToMinutes(s.endTime) - timeToMinutes(s.startTime) >= 180));
    if (!day) throw new Error('Grade local sem turno de 3 h para o teste');
    const s = day.shifts.find((x) => x.isActive && timeToMinutes(x.endTime) - timeToMinutes(x.startTime) >= 180)!;
    shift = { start: timeToMinutes(s.startTime), end: timeToMinutes(s.endTime), capacity: s.simultaneousCapacity, tolerance: s.overbookTolerance };
    date = addDays(toZonedDateString(new Date(), TZ), 45);
    while (dayOfWeekOf(date) !== day.dayOfWeek) date = addDays(date, 1);
    expect(await prisma.scheduleException.count({ where: { date } })).toBe(0);
    expect(await prisma.appointment.count({ where: { startsAt: { gte: at(0), lt: at(24 * 60 - 1) } } })).toBe(0);
  });

  afterAll(async () => {
    await prisma.appointment.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it('1. Liberar o horário tira o carro da vaga marcada e o coloca no período da lavagem', async () => {
    const a = await book(shift.start);
    expect(await used(shift.start)).toBe(1);

    const work = await move(a, shift.end);
    expect(work.workEndsAt).toEqual(at(shift.end));
    expect(work.workStartsAt).toEqual(at(shift.end - 60));
    expect(await used(shift.start)).toBe(0);
    expect(await used(shift.end - 60)).toBe(1);

    // Término original: volta ao horário marcado
    const back = await move(a, shift.start + 60);
    expect(back).toEqual({ workStartsAt: null, workEndsAt: null });
    expect(await used(shift.start)).toBe(1);
    expect(await used(shift.end - 60)).toBe(0);
  });

  it('2. Não deixa o carro ficar pronto antes do serviço terminar nem fora do expediente', async () => {
    const a = await book(shift.start + 60);
    await expect(move(a, shift.start + 90)).rejects.toBeInstanceOf(BadRequestException);
    await expect(move(a, 23 * 60 + 30)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('3. Período da lavagem lotado (com a tolerância) recusa a mudança', async () => {
    for (let i = 0; i < shift.capacity + shift.tolerance; i++) await book(shift.end - 60);
    const a = await book(shift.start);
    await expect(move(a, shift.end)).rejects.toBeInstanceOf(ConflictException);
  });

  it('4. Retirada: "busco às" precisa ser depois do carro pronto e com a estética aberta', () => {
    const slot = { endsAt: at(shift.start + 60), timeZone: TZ, openPeriods: [{ start: shift.start, end: shift.end }] };
    const input = { date };
    expect(resolvePickup({ ...input, pickup: 'WAIT' }, slot)).toEqual({ pickupPreference: 'WAIT', pickupAt: null });
    expect(resolvePickup({ ...input, pickup: 'END_OF_DAY' }, slot)).toEqual({ pickupPreference: 'END_OF_DAY', pickupAt: null });
    expect(resolvePickup({ ...input, pickup: null }, slot)).toEqual({ pickupPreference: null, pickupAt: null });
    expect(resolvePickup({ ...input, pickup: 'LATER', pickupTime: minutesToTime(shift.end) }, slot)).toEqual({
      pickupPreference: 'LATER',
      pickupAt: at(shift.end),
    });
    expect(() => resolvePickup({ ...input, pickup: 'LATER' }, slot)).toThrow(BadRequestException);
    expect(() => resolvePickup({ ...input, pickup: 'LATER', pickupTime: minutesToTime(shift.start + 30) }, slot)).toThrow(BadRequestException);
    expect(() => resolvePickup({ ...input, pickup: 'LATER', pickupTime: minutesToTime(shift.end + 30) }, slot)).toThrow(BadRequestException);
  });
});
