export type ApiErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "GITHUB_PERMISSION_REQUIRED"
  | "REPOSITORY_NOT_FOUND"
  | "REPORT_NOT_FOUND"
  | "SUBSCRIPTION_INACTIVE"
  | "RERUN_IN_PROGRESS"
  | "RERUN_COOLDOWN_ACTIVE"
  | "RERUN_LIMIT_EXCEEDED"
  | "VALIDATION_ERROR"
  | "MALFORMED_JSON"
  | "CONFLICT"
  | "SERVICE_UNAVAILABLE"
  | "INTERNAL_SERVER_ERROR";

export interface ValidationDetail {
  field: string;
  message: string;
}

export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details?: ValidationDetail[];

  constructor(
    code: ApiErrorCode,
    status: number,
    message: string,
    details?: ValidationDetail[],
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const Errors = {
  unauthorized: (message = "Authentication required.") =>
    new AppError("UNAUTHORIZED", 401, message),
  forbidden: (message = "You do not have access to this resource.") =>
    new AppError("FORBIDDEN", 403, message),
  githubPermissionRequired: (
    message = "GitHub admin or maintainer permission is required for this repository.",
  ) => new AppError("GITHUB_PERMISSION_REQUIRED", 403, message),
  repositoryNotFound: (message = "Repository not found.") =>
    new AppError("REPOSITORY_NOT_FOUND", 404, message),
  reportNotFound: (message = "Report not found.") =>
    new AppError("REPORT_NOT_FOUND", 404, message),
  subscriptionInactive: (message = "Repository monitoring subscription is inactive.") =>
    new AppError("SUBSCRIPTION_INACTIVE", 403, message),
  rerunInProgress: (message = "An analysis run is already queued, analyzing, or delayed.") =>
    new AppError("RERUN_IN_PROGRESS", 409, message),
  rerunCooldownActive: (message = "Rerun cooldown window is still active.") =>
    new AppError("RERUN_COOLDOWN_ACTIVE", 409, message),
  rerunLimitExceeded: (message = "Rerun quota has been exceeded.") =>
    new AppError("RERUN_LIMIT_EXCEEDED", 429, message),
  conflict: (message = "Resource conflict.") => new AppError("CONFLICT", 409, message),
  malformedJson: (message = "Request body contains malformed JSON.") =>
    new AppError("MALFORMED_JSON", 400, message),
  validation: (details: ValidationDetail[], message = "Request validation failed.") =>
    new AppError("VALIDATION_ERROR", 422, message, details),
  serviceUnavailable: (
    message = "A required upstream service is temporarily unavailable.",
  ) => new AppError("SERVICE_UNAVAILABLE", 503, message),
};
