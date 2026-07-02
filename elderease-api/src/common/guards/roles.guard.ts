import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { JwtPayloadUser } from '../decorators/current-user.decorator';

/**
 * Must run AFTER JwtAuthGuard (request.user must already be populated).
 * If a route has no @Roles() metadata, access is allowed for any authenticated user.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user: JwtPayloadUser = request.user;

    if (!user || !requiredRoles.includes(user.role as Role)) {
      throw new ForbiddenException(
        `This action requires role(s): ${requiredRoles.join(', ')}`,
      );
    }

    return true;
  }
}