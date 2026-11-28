/** Domain failures interpreted by the tool and Remote adapters. */
export class ProjectValidationError extends Error {
  constructor(readonly issues: string[]) {
    super(issues.join('\n'));
    this.name = 'ProjectValidationError';
  }
}

export class ProjectAccessError extends Error {
  constructor() {
    super('The requested session is unavailable to this browser.');
    this.name = 'ProjectAccessError';
  }
}
