import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Server, Socket } from 'socket.io';
import { JwtPayloadUser } from '../common/decorators/current-user.decorator';

/**
 * Authenticated WebSocket gateway.
 *
 * Connection: Client must send the access token in the handshake auth object:
 *   socket = io('https://api.elderease.com', { auth: { token: '<access_token>' } })
 *
 * Rooms: Each authenticated user is automatically joined to `user:{userId}`.
 * Emitting to a room (via EventsGateway.emitToUser) targets ALL active devices.
 *
 * Events emitted by the server:
 *   - medication:missed   { medicationId, medicationName, scheduledFor, relationshipId }
 *   - check-in:response   { checkInId, parentResponse, respondedAt }
 *   - call:incoming       { callId, channelName, callerName }
 */
@WebSocketGateway({
  cors: { origin: '*', credentials: true },
  namespace: '/',
})
export class EventsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  private server: Server;

  private readonly logger = new Logger(EventsGateway.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string) ||
        (client.handshake.headers?.authorization as string)?.replace('Bearer ', '');

      if (!token) throw new UnauthorizedException('No token provided');

      const payload: JwtPayloadUser = this.jwtService.verify(token, {
        secret: this.configService.get<string>('jwt.accessSecret'),
      });

      // Tag the socket with the user id so we can retrieve it later
      (client as any).userId = payload.userId;

      // Join the personal room — server-side emits target this room
      await client.join(`user:${payload.userId}`);

      this.logger.log(`WS connected: user=${payload.userId} socket=${client.id}`);
    } catch {
      this.logger.warn(`WS connection rejected: ${client.id}`);
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`WS disconnected: socket=${client.id}`);
  }

  /**
   * Emit a named event to ALL active sockets for a given userId.
   * Used by BullMQ processors and service layer to push real-time alerts.
   */
  emitToUser(userId: string, event: string, payload: Record<string, unknown>): void {
    this.server.to(`user:${userId}`).emit(event, payload);
  }

  /**
   * Emit to a list of userIds (e.g. all Children when a medication is missed).
   */
  emitToUsers(userIds: string[], event: string, payload: Record<string, unknown>): void {
    for (const userId of userIds) {
      this.emitToUser(userId, event, payload);
    }
  }

  // ── Optional: client-to-server events ────────────────────────────────────

  /** Client can ping to verify the socket is alive */
  @SubscribeMessage('ping')
  handlePing(@ConnectedSocket() client: Socket, @MessageBody() _data: unknown) {
    client.emit('pong', { ts: new Date().toISOString() });
  }
}