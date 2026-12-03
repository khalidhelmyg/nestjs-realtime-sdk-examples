import { BadRequestException, Body, Controller, HttpCode, Logger, Post } from '@nestjs/common';
import { AuthService, IssuedToken } from './auth.service';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(200)
  login(@Body() body: { username?: unknown } | undefined): IssuedToken {
    const username = body?.username;
    if (!AuthService.isValidUsername(username)) {
      throw new BadRequestException('username must be 2-32 characters: letters, digits, "_" or "-"');
    }
    this.logger.log(`Login: ${username}`);
    return this.authService.login(username);
  }
}
