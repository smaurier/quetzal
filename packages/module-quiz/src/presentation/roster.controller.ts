import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  UseFilters,
} from '@nestjs/common';
import { getCurrentTenant } from '@quetzal/core';
import { ManageRosterUseCase } from '../application/manage-roster.use-case.js';
import { rosterNameSchema, studentSchema } from './dto/roster.dto.js';
import { RosterErrorsFilter } from './roster-errors.filter.js';

function parseStudent(body: unknown) {
  const parsed = studentSchema.safeParse(body);
  if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
  return {
    firstName: parsed.data.firstName,
    lastName: parsed.data.lastName ?? null,
    extraTimeKind: parsed.data.extraTimeKind,
    extraTimePercent: parsed.data.extraTimePercent ?? null,
  };
}

function parseName(body: unknown): string {
  const parsed = rosterNameSchema.safeParse(body);
  if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
  return parsed.data.name;
}

@Controller('api/modules/quiz/rosters')
@UseFilters(RosterErrorsFilter)
export class RosterController {
  // Explicit tokens: Vitest's esbuild transform emits no type metadata for Nest to guess them from.
  constructor(@Inject(ManageRosterUseCase) private readonly rosters: ManageRosterUseCase) {}

  @Get()
  async list() {
    return { rosters: await this.rosters.list() };
  }

  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.rosters.get({ rosterId: id });
  }

  @Post()
  async create(@Body() body: unknown) {
    const name = parseName(body);
    const { userId } = getCurrentTenant();
    if (userId === undefined || userId === null) throw new BadRequestException('Utilisateur requis');
    return this.rosters.create({ name, createdBy: userId });
  }

  @Patch(':id')
  async rename(@Param('id') id: string, @Body() body: unknown) {
    await this.rosters.rename({ rosterId: id, name: parseName(body) });
    return { ok: true };
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.rosters.delete({ rosterId: id });
    return { ok: true };
  }

  @Post(':id/students')
  async addStudent(@Param('id') id: string, @Body() body: unknown) {
    return this.rosters.addStudent({ rosterId: id, ...parseStudent(body) });
  }

  @Patch(':id/students/:studentId')
  async updateStudent(@Param('id') id: string, @Param('studentId') studentId: string, @Body() body: unknown) {
    await this.rosters.updateStudent({ rosterId: id, studentId, ...parseStudent(body) });
    return { ok: true };
  }

  @Delete(':id/students/:studentId')
  async removeStudent(@Param('id') id: string, @Param('studentId') studentId: string) {
    await this.rosters.removeStudent({ rosterId: id, studentId });
    return { ok: true };
  }
}
