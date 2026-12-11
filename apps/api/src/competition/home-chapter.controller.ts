import { Controller, Get, Put, Req } from '@nestjs/common';
import { HomeChapterInput, type MyHomeChapter } from '@chartermission/contracts';
import { Access, Auth } from '../core/guards.js';
import { clientIp, type AppRequest, type AuthContext } from '../core/auth-context.js';
import { ZBody } from '../common/validation.js';
import { UuidParam } from '../media/uuid-param.js';
import { HomeChapterService } from './home-chapter.service.js';

/** The member's home chapter (competition), and the console override. */
@Controller()
export class HomeChapterController {
  constructor(private readonly homeChapters: HomeChapterService) {}

  @Get('me/home-chapter')
  @Access('member')
  mine(@Auth() ctx: AuthContext): Promise<MyHomeChapter> {
    return this.homeChapters.get(ctx.user.id);
  }

  @Put('me/home-chapter')
  @Access('member')
  choose(@Auth() ctx: AuthContext, @ZBody(HomeChapterInput) input: HomeChapterInput): Promise<MyHomeChapter> {
    return this.homeChapters.choose(ctx.user.id, input.chapterId);
  }

  @Put('admin/competition/members/:userId/home-chapter')
  @Access('admin', 'competition.manage')
  override(
    @Auth() ctx: AuthContext,
    @UuidParam('userId') userId: string,
    @ZBody(HomeChapterInput) input: HomeChapterInput,
    @Req() req: AppRequest,
  ): Promise<MyHomeChapter> {
    return this.homeChapters.override(ctx.user.id, userId, input.chapterId, clientIp(req));
  }
}
