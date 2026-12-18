import { Controller, Get, Inject, Param, UseFilters } from '@nestjs/common';
import { EvaluationProgressUseCase } from '../application/evaluation-progress.use-case.js';
import { SessionErrorsFilter } from './session-errors.filter.js';

/** The teacher's side of an evaluation (spec of step 2, E6); the live view of step 3a comes here. */
@Controller('api/modules/quiz/sessions')
@UseFilters(SessionErrorsFilter)
export class EvaluationController {
  constructor(@Inject(EvaluationProgressUseCase) private readonly progress: EvaluationProgressUseCase) {}

  @Get(':id/composing')
  async composing(@Param('id') id: string) {
    return { composing: await this.progress.composing({ sessionId: id }) };
  }
}
