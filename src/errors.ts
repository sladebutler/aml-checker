import { ErrorResponse } from './types';

export const ERROR_CODES = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  INVALID_INPUT: 'INVALID_INPUT',
  UNSUPPORTED_DOCUMENT_TYPE: 'UNSUPPORTED_DOCUMENT_TYPE',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  INSUFFICIENT_DOCUMENTS: 'INSUFFICIENT_DOCUMENTS',
  ANALYSIS_FAILED: 'ANALYSIS_FAILED',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export function errorResponse(
  code: ErrorCode,
  message: string,
  submissionId?: string
): ErrorResponse {
  const response: ErrorResponse = {
    error: ERROR_CODES[code],
    message,
  };
  if (submissionId !== undefined) {
    response.submission_id = submissionId;
  }
  return response;
}
