import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface JwtPayloadUser {
  userId: string;
  phoneNumber: string;
  role: 'CHILD' | 'PARENT';
}

/**
 * Usage: method(@CurrentUser() user: JwtPayloadUser)
 * Pulls the decoded JWT payload that JwtStrategy.validate() attached to the request.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): JwtPayloadUser => {
    const request = ctx.switchToHttp().getRequest();
    return request.user;
  },
);