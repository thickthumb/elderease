import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { FcmService } from './fcm.service';
import { EventsGateway } from './events.gateway';

@Global()
@Module({
  imports: [JwtModule.register({})],
  providers: [FcmService, EventsGateway],
  exports: [FcmService, EventsGateway],
})
export class NotificationsModule {}