import { SetMetadata } from '@nestjs/common';
import { Role } from '@prisma/client';

export const ROLES_KEY = 'roles';

/**
 * Usage: @Roles(Role.CHILD) above a controller method.
 * Combine with RolesGuard (and JwtAuthGuard) to enforce role-based access.
 * Omit the decorator entirely to allow either role (🔒 in the API contract).
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);