/**
 * Dependency-free access error so authorization primitives can be imported
 * (and unit-tested) without pulling in the database or server-only modules.
 */
export class OrganizationAccessError extends Error {
  constructor(
    message: string,
    public readonly status: 401 | 403 | 503,
  ) {
    super(message);
    this.name = "OrganizationAccessError";
  }
}
