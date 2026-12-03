import { BadRequestException, Controller, Get, Inject, Param, UseGuards } from '@nestjs/common';
import { CALL_REPOSITORY_TOKEN, ICallRepository, PresenceService } from 'nestjs-realtime-sdk';
import { APP_CONFIG, AppConfig, IceServer } from '../config';
import { AuthService } from '../auth/auth.service';
import { BearerAuthGuard } from '../auth/bearer-auth.guard';

export interface UserStatus {
  userId: string;
  online: boolean;
  inCall: boolean;
}

/**
 * Small REST surface the browser uses before calling someone.
 * Presence and call state come from the SDK (PresenceService + repository).
 */
@Controller()
@UseGuards(BearerAuthGuard)
export class UsersController {
  constructor(
    private readonly presenceService: PresenceService,
    @Inject(CALL_REPOSITORY_TOKEN) private readonly callRepository: ICallRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('users/:userId/status')
  async getStatus(@Param('userId') userId: string): Promise<UserStatus> {
    if (!AuthService.isValidUsername(userId)) {
      throw new BadRequestException('Invalid user id');
    }
    const activeCalls = await this.callRepository.findActiveCallsByUserId(userId);
    return { userId, online: this.presenceService.isOnline(userId), inCall: activeCalls.length > 0 };
  }

  /** STUN/TURN servers for RTCPeerConnection. Behind auth because TURN credentials may be included. */
  @Get('config/ice-servers')
  getIceServers(): { iceServers: IceServer[] } {
    return { iceServers: this.config.iceServers };
  }
}
