import { z } from 'zod';
import { EXTRA_TIME_KINDS } from '../../domain/extra-time.js';

export const rosterNameSchema = z.object({
  name: z.string().trim().min(1).max(60),
});

/**
 * Loose bounds only, against an oversized body: the name and the extra time are judged by the domain,
 * whose error code the screen translates (`invalid_student_name_error`, `invalid_extra_time_error`).
 */
export const studentSchema = z.object({
  firstName: z.string().max(64),
  lastName: z.string().max(64).nullable().optional(),
  extraTimeKind: z.enum(EXTRA_TIME_KINDS),
  extraTimePercent: z.number().int().nullable().optional(),
});
