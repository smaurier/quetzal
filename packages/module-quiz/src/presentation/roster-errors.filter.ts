import { Catch, HttpStatus, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { DomainError } from '@quetzal/core';
import {
  InvalidExtraTimeError,
  InvalidStudentNameError,
  RosterFullError,
  RosterInUseError,
  RosterNotFoundError,
  StudentNameTakenError,
  StudentNotFoundError,
} from '../domain/errors.js';
import { codeDe } from './session-errors.filter.js';

const NOT_FOUND = [RosterNotFoundError, StudentNotFoundError];
const CONFLICT = [StudentNameTakenError, RosterFullError, RosterInUseError];
const INVALID = [InvalidStudentNameError, InvalidExtraTimeError];

/** Same body as the global filter, which the screens translate; only the status is chosen here. */
@Catch(...NOT_FOUND, ...CONFLICT, ...INVALID)
export class RosterErrorsFilter implements ExceptionFilter {
  catch(exception: DomainError, host: ArgumentsHost): unknown {
    const response = host
      .switchToHttp()
      .getResponse<{ status: (code: number) => { json: (body: unknown) => unknown } }>();
    const status = NOT_FOUND.some((type) => exception instanceof type)
      ? HttpStatus.NOT_FOUND
      : CONFLICT.some((type) => exception instanceof type)
        ? HttpStatus.CONFLICT
        : HttpStatus.BAD_REQUEST;
    return response.status(status).json({ error: codeDe(exception.name), message: exception.message });
  }
}
