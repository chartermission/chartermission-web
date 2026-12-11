import { Global, Module } from '@nestjs/common';
import { PointsService } from './points.service.js';
import { EarningEvents } from './earning.events.js';
import { HomeChapterService } from './home-chapter.service.js';
import { HomeChapterController } from './home-chapter.controller.js';
import { LeaderboardService } from './leaderboard.service.js';
import { CycleService } from './cycle.service.js';
import { StatusesService } from './statuses.service.js';
import { CompetitionController } from './competition.controller.js';
import { AdminCompetitionController } from './admin-competition.controller.js';
import { PointsHistoryService } from './history.service.js';

/**
 * Statuses and competition (CM-MP-002): the points ledger, leaderboards, the weekly and monthly
 * cycle, statuses, fair play and appeals. Global so any module can inject PointsService.
 *
 *  - points.service.ts        ledger: award / reverse / adjust / visits and streaks
 *  - earning.events.ts        domain events → awards and reversals
 *  - home-chapter.*           the one chapter a member ranks in
 *  - leaderboard.service.ts   live and locked standings, eligibility, ties
 *  - cycle.service.ts         weekly reset, monthly lock, review, publish (scheduled jobs)
 *  - statuses.service.ts      Top Voice, tier badges, gold frame / ring, honours on MemberRef
 *  - history.service.ts       points history and appeals against reversals
 *  - competition.controller   member API (/competition/*)
 *  - admin-competition.controller  console API (/admin/competition/*)
 */
@Global()
@Module({
  controllers: [CompetitionController, HomeChapterController, AdminCompetitionController],
  providers: [PointsService, EarningEvents, HomeChapterService, LeaderboardService, CycleService, StatusesService, PointsHistoryService],
  exports: [PointsService, EarningEvents, HomeChapterService, LeaderboardService, StatusesService],
})
export class CompetitionModule {}
