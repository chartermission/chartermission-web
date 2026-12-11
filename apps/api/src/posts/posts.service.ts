import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  ARTICLE_MAX_CHARS,
  ARTICLE_MIN_CHARS,
  POST_MAX_CHARS,
  POST_MAX_IMAGES,
  parseVideoEmbed,
  type CreatePostInput,
  type LinkPreview,
  type HelpOfferView,
  type PostView,
  type UpdatePostInput,
} from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import {
  chapters,
  comments,
  files,
  groups,
  mentions,
  opportunities,
  pollOptions,
  pollVotes,
  polls,
  postAttachments,
  postHashtags,
  postHelpOffers,
  posts,
  users,
} from '../db/schema.js';
import { Errors } from '../common/errors.js';
import type { AuthUser, AuthVia } from '../core/auth-context.js';
import { can, isActiveUntil } from '../core/policy.js';
import { MembersService } from '../core/members.service.js';
import { ChapterRules } from '../core/chapter-rules.service.js';
import { PageRefsService } from '../core/page-refs.service.js';
import { RelationsService } from '../core/relations.service.js';
import { RateLimitService } from '../infra/rate-limit.service.js';
import { EventsService } from '../infra/events.service.js';
import { QueueService } from '../infra/queue.service.js';
import { AnalyticsService } from '../infra/analytics.service.js';
import { AuditService } from '../infra/audit.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { MediaService, type FileRow } from '../media/media.service.js';
import { EventAccess, type EventRow } from '../events/event-access.js';
import { isPublicStatus } from '../events/event-util.js';
import { InitiativeAccess } from '../initiatives/initiative-access.service.js';
import { PostSerializer } from './post-serializer.js';
import { LinkPreviewService, embedPreview } from './link-preview.js';
import { attachHashtags, recountHashtags, syncHashtags } from './hashtags.js';
import { replaceMentions, resolveMentions } from './mentions.js';
import { firstHttpsUrl, parseHashtags } from './text-parse.js';
import { canViewPost, isInteractive, recountReposts, type PostRow } from './visibility.js';
import { groupAccess, groupPostLevel, roleAtLeast, syncGroupPostStats, type GroupPostLevel, type GroupRow } from '../groups/group-access.js';

/** Spec 8.2 (proposed): posts per member per day. */
export const POSTS_PER_DAY = 20;

/** Help offers per member per day (spec 8.2 style limit for abuse-prone actions). */
export const HELP_OFFERS_PER_DAY = 30;

/** Type-specific details stored in posts.details. */
function detailsFor(input: Pick<CreatePostInput, 'type' | 'celebration' | 'request' | 'article'>): Record<string, unknown> | null {
  if (input.type === 'celebration') return input.celebration ?? null;
  if (input.type === 'request') return input.request ?? null;
  if (input.type === 'article') return input.article ?? null;
  return null;
}

/** Body length rules by type, for edits (creation runs contracts compositionIssues). */
function checkBody(type: string, body: string) {
  const max = type === 'article' ? ARTICLE_MAX_CHARS : POST_MAX_CHARS;
  if (body.length > max) throw Errors.validation({ body: `Posts can be up to ${max.toLocaleString('en')} characters` });
  if (type === 'article' && body.length < ARTICLE_MIN_CHARS) {
    throw Errors.validation({ body: `Articles need at least ${ARTICLE_MIN_CHARS} characters` });
  }
  if (type === 'question' && body.length < 10) throw Errors.validation({ body: 'Write your question (at least 10 characters)' });
}

/**
 * Where a new post comes from. `via` is set for requests Claude makes (OAuth); `source` overrides it
 * (a post published from a draft takes the draft's source). `approved` carries a reviewer's approval
 * from a scheduled post, so it doesn't wait for approval a second time.
 */
export type PostOrigin = {
  via?: AuthVia;
  source?: 'web' | 'claude';
  approved?: { by: string | null; at: Date | null; note: string | null };
  /**
   * A trusted share made by the platform itself (a new opportunity shared to the feed by
   * OpportunityFeedService): it doesn't count towards the member's daily posts, and it may be posted
   * as the listing's page by staff who don't manage that page (the page must still be live).
   */
  internal?: boolean;
};

/** Posters whose listings can't be shown (as in OpportunitiesService). */
const HIDDEN_LISTING_POSTER = ['deleted', 'deletion_pending', 'deactivated', 'suspended'];

/** Posting, commenting and reacting are blocked while a time-boxed restriction runs (CM-ADM-04). */
export function assertNotRestricted(user: AuthUser) {
  if (isActiveUntil(user.restrictedPostingUntil)) throw Errors.restricted('posting', user.restrictedPostingUntil);
}

/**
 * Posts (CM-FED-01, -03, -06): create with attachments, poll, link preview,
 * hashtags and mentions; repost; author edit and delete; poll votes.
 */
@Injectable()
export class PostsService implements OnModuleInit {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly serializer: PostSerializer,
    private readonly members: MembersService,
    private readonly relations: RelationsService,
    private readonly limits: RateLimitService,
    private readonly events: EventsService,
    private readonly queue: QueueService,
    private readonly analytics: AnalyticsService,
    private readonly audit: AuditService,
    private readonly media: MediaService,
    private readonly previews: LinkPreviewService,
    private readonly pageRefs: PageRefsService,
    private readonly chapterRules: ChapterRules,
    private readonly eventAccess: EventAccess,
    private readonly initiativeAccess: InitiativeAccess,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit() {
    this.media.onSettled((file) => this.onFileSettled(file));
    this.queue.process('media', async (name, data: { postId: string }) => {
      if (name === 'link-preview') await this.refreshLinkPreview(data.postId);
    });
  }

  async find(id: string): Promise<PostRow | undefined> {
    const [row] = await this.db.select().from(posts).where(eq(posts.id, id)).limit(1);
    return row;
  }

  /**
   * Loads a post the viewer may see, or 404 (blocked, hidden, pending and deleted look the same).
   * `thread`: the caller shows or changes the post's conversation (comments, replies, who reacted, who
   * commented or reposted) — closed to an author who left the post's private group. `interactive`: the
   * caller takes part (comment, react, vote, repost, offer help) — also closed to people banned from
   * the group, to staff looking in from the member site, and in archived groups.
   */
  async findVisible(viewer: AuthUser | undefined, id: string, opts: { interactive?: boolean; thread?: boolean } = {}): Promise<PostRow> {
    return (await this.loadVisible(viewer, id, opts)).post;
  }

  /** findVisible, with how far the viewer may go in the post's group ('full' outside groups). */
  async loadVisible(viewer: AuthUser | undefined, id: string, opts: { interactive?: boolean; thread?: boolean } = {}): Promise<{ post: PostRow; level: GroupPostLevel }> {
    const post = await this.find(id);
    if (!post) throw Errors.notFound('Post');
    const blocked = viewer ? await this.relations.blockedSet(viewer.id) : new Set<string>();
    const states = await this.serializer.authorStates([post.authorId]);
    // A page post is visible while its page is live, and always to the people who manage the page.
    let pageIsLive = true;
    if (post.pageId) {
      pageIsLive = (await this.pageRefs.refs([post.pageId])).get(post.pageId)?.status === 'active';
      if (!pageIsLive && (await this.pageRefs.role(viewer?.id, post.pageId))) pageIsLive = true;
    }
    // A group's post: only for those who may see the group's posts (private groups: its members).
    const level = post.groupId ? await groupPostLevel(this.db, post, viewer) : 'full';
    if (!canViewPost(post, states.get(post.authorId), viewer, blocked, pageIsLive, level !== 'none')) throw Errors.notFound('Post');
    if (opts.interactive && !isInteractive(post)) throw Errors.notFound('Post');
    if (post.groupId && (opts.interactive || opts.thread)) {
      if (level === 'own') throw Errors.forbidden('You’re no longer in this group. You can still read or delete your post, but not its conversation.');
      if (opts.interactive && level === 'banned') throw Errors.forbidden('You’re banned from this group, so you can’t take part in its conversations.');
      if (opts.interactive && level === 'staff') throw Errors.forbidden('You can read this group’s posts as Charter Mission staff. Act on them from the admin console.');
    }
    // Archived groups are read-only: no new comments, reactions, votes or reposts on their posts.
    if (opts.interactive && post.groupId) {
      const [group] = await this.db.select({ status: groups.status }).from(groups).where(eq(groups.id, post.groupId)).limit(1);
      if (group?.status === 'archived') throw Errors.conflict('This group is archived. Its posts can be read but not answered or reacted to.');
    }
    return { post, level };
  }

  async get(viewer: AuthUser | undefined, id: string): Promise<PostView> {
    const { level } = await this.loadVisible(viewer, id);
    const view = await this.serializer.one(id, viewer);
    // An author who left the post's private group sees the post alone: no sign of the conversation.
    if (level === 'own') {
      view.counts = { reactions: 0, comments: 0, reposts: 0 };
      view.reactionBreakdown = { like: 0, insightful: 0, support: 0 };
    }
    return view;
  }

  /** Posts written with Claude wait for the team's approval while the content calendar asks for it. */
  async claudeApprovalRequired(): Promise<boolean> {
    return (await this.settings.get('claude_content')).approval === 'before';
  }

  async create(user: AuthUser, input: CreatePostInput, origin: PostOrigin = {}): Promise<PostView> {
    assertNotRestricted(user);
    if (!can(user, 'post.create')) throw Errors.forbidden();
    if (input.kind === 'announcement' && !can(user, 'post.announce')) {
      throw Errors.forbidden('Only the platform team can publish announcements');
    }
    if (input.pageId) await this.assertCanPostAs(user, input, !!origin.internal);
    const inGroup = input.groupId ? await this.groupForPost(user, input) : null;
    if (!origin.internal) await this.limits.consume(`posts:${user.id}`, POSTS_PER_DAY, 24 * 3600);

    const attachments = await this.validateAttachments(user.id, input.attachmentIds);
    if (input.type === 'article' && attachments.some((f) => f.purpose !== 'post_image')) {
      throw Errors.validation({ attachmentIds: 'An article’s cover must be an image' });
    }
    if (input.poll && attachments.some((f) => f.purpose === 'post_video')) {
      throw Errors.validation({ poll: 'A post can have a video or a poll, not both' });
    }
    const original = input.repostOfId ? await this.repostTarget(user, input.repostOfId) : null;
    const sharedEvent = input.eventId ? await this.shareableEvent(user, input.eventId) : null;
    const sharedOpportunity = input.opportunityId ? await this.shareableOpportunity(user, input.opportunityId) : null;
    // An update on an initiative: only its organisers can post one.
    const initiative = input.initiativeId ? await this.initiativeAccess.forUpdate(user, input.initiativeId) : null;
    if (typeof initiative === 'string') throw Errors.validation({ initiativeId: initiative });
    if (input.chapterId) {
      const [chapter] = await this.db.select({ id: chapters.id }).from(chapters).where(eq(chapters.id, input.chapterId)).limit(1);
      if (!chapter) throw Errors.validation({ chapterId: 'Choose an existing chapter' });
    }
    // Chapter rules: barred members can't post here, and posts may wait for the chapter team's approval.
    const review = input.chapterId && input.kind !== 'announcement' ? (await this.chapterRules.posting(user, input.chapterId)).review : false;
    const tags = parseHashtags(input.body);
    const mentionIds = await resolveMentions(this.members, this.relations, user.id, input.body);
    // A shared event's or opportunity's card takes the place of a link preview.
    const linkUrl = sharedEvent || sharedOpportunity ? null : (input.linkUrl ?? firstHttpsUrl(input.body));
    const source = origin.source ?? (origin.via?.kind === 'oauth' ? 'claude' : 'web');
    // Content calendar: in "approve before publishing" mode a post written with Claude waits for the team.
    const awaitingApproval = source === 'claude' && !origin.approved && (await this.claudeApprovalRequired());
    // CM-FED rule: a post is visible only after its attachments pass scanning.
    // A group whose admins approve posts: a member's post waits for a moderator (not for moderators themselves).
    const groupReview = !!inGroup?.review;
    const status = !attachments.every((f) => f.scanStatus === 'clean')
      ? 'pending_media'
      : awaitingApproval
        ? 'awaiting_approval'
        : review || groupReview
          ? 'in_review'
          : 'published';
    const now = new Date();

    const post = await this.db.transaction(async (tx) => {
      // The group's visibility as of now, read under a lock: a post can't be written 'public' while the
      // group turns private (the switch updates the group row, so one waits for the other).
      let groupVisibility: string | null = null;
      if (inGroup) {
        const [locked] = await tx.select({ visibility: groups.visibility, status: groups.status, deletedAt: groups.deletedAt }).from(groups).where(eq(groups.id, inGroup.group.id)).for('share');
        if (!locked || locked.deletedAt) throw Errors.validation({ groupId: 'That group no longer exists' });
        if (locked.status !== 'active') throw Errors.forbidden('This group is closed for now. Nothing can be posted in it.');
        groupVisibility = locked.visibility;
      }
      // Opportunities are for members: a post sharing one is never public, whatever the composer said.
      const visibility = groupVisibility === 'private' ? 'group' : sharedOpportunity ? 'members' : input.visibility;
      const [p] = await tx
        .insert(posts)
        .values({
          authorId: user.id,
          body: input.body,
          kind: input.kind,
          type: input.type,
          details: detailsFor(input),
          // A private group's posts are seen only by its members, whatever the composer said.
          visibility,
          groupId: inGroup?.group.id ?? null,
          groupReview: groupReview ? 'pending' : null,
          chapterId: input.chapterId ?? null,
          countryCode: user.countryCode,
          repostOfId: original?.id ?? null,
          eventId: sharedEvent?.id ?? null,
          opportunityId: sharedOpportunity?.id ?? null,
          initiativeId: initiative?.id ?? null,
          pageId: input.pageId ?? null,
          linkUrl,
          // Video links get their player straight away; the title and description follow from the preview job.
          linkPreview: linkUrl ? embedPreview(linkUrl) : null,
          status,
          chapterReview: review ? 'pending' : null,
          source,
          ...(awaitingApproval
            ? { contentReview: 'pending' }
            : origin.approved && source === 'claude'
              ? { contentReview: 'approved', contentReviewBy: origin.approved.by, contentReviewAt: origin.approved.at, contentReviewNote: origin.approved.note }
              : {}),
          pinnedAt: input.kind === 'announcement' ? now : null,
          mediaLayout: input.mediaLayout ?? 'collage',
        })
        .returning();
      if (attachments.length) {
        await tx.insert(postAttachments).values(
          attachments.map((f, position) => ({
            postId: p!.id,
            fileId: f.id,
            kind: f.purpose === 'post_document' ? 'document' : f.purpose === 'post_video' ? 'video' : 'image',
            position,
            alt: f.purpose === 'post_image' ? input.altTexts?.[f.id]?.trim() || null : null,
          })),
        );
        const claimed = await tx
          .update(files)
          .set({ attachedAt: now })
          .where(and(inArray(files.id, attachments.map((f) => f.id)), isNull(files.attachedAt)))
          .returning({ id: files.id });
        if (claimed.length !== attachments.length) throw Errors.conflict('An attachment is already used by another post');
      }
      if (input.poll) {
        const [poll] = await tx
          .insert(polls)
          .values({
            postId: p!.id,
            question: input.poll.question,
            closesAt: new Date(now.getTime() + input.poll.durationHours * 3600_000),
          })
          .returning({ id: polls.id });
        await tx
          .insert(pollOptions)
          .values(input.poll.options.map((label, position) => ({ pollId: poll!.id, label, position })));
      }
      await attachHashtags(tx, p!.id, tags);
      await replaceMentions(tx, 'post', p!.id, mentionIds);
      // A repost inside a private group stays there: it doesn't count towards the original's reposts.
      if (original) await recountReposts(tx, original.id);
      return p!;
    });

    if (linkUrl) await this.queue.add('media', 'link-preview', { postId: post.id });
    if (status === 'published') await this.announce(post);
    else if (status === 'in_review') await this.emitPending(post);
    this.analytics.track('post_created', user.id, user.countryCode);
    if (sharedEvent) this.analytics.track('event_shared', user.id, user.countryCode, sharedEvent.id);
    if (input.kind === 'announcement') {
      await this.audit.record({ actorId: user.id, action: 'post.announce', targetType: 'post', targetId: post.id });
    }
    return this.serializer.one(post.id, user);
  }

  /** PATCH /posts/{id}: author only; marked edited; hashtags and mentions re-parsed (CM-FED-06). */
  async update(user: AuthUser, id: string, input: UpdatePostInput, origin: Pick<PostOrigin, 'via'> = {}): Promise<PostView> {
    const post = await this.find(id);
    if (!post || post.deletedAt) throw Errors.notFound('Post');
    if (!(await this.owns(user, post))) {
      await this.findVisible(user, id);
      throw Errors.forbidden(post.pageId ? 'Only the page’s admins can edit this post' : 'Only the author can edit this post');
    }
    // In a group: the author must still be able to see it there (suspended groups: nobody), and an
    // author who left a private group may only delete their post.
    if (post.groupId) await this.findVisible(user, id, { thread: true });
    assertNotRestricted(user);
    // With "approve before publishing", Claude can't change a live post the team never saw in its new form.
    if (origin.via?.kind === 'oauth' && post.status === 'published' && (await this.claudeApprovalRequired())) {
      throw Errors.conflict('Posts that are already live can’t be edited with Claude while the Charter Mission team approves Claude posts. Edit it on Charter Mission instead.');
    }
    checkBody(post.type, input.body);
    const attached = await this.db
      .select({ fileId: postAttachments.fileId, kind: postAttachments.kind })
      .from(postAttachments)
      .where(eq(postAttachments.postId, id));
    // A post can stand on its media, a repost, a shared event or opportunity alone; anything else needs words.
    if (!input.body.length && !attached.length && !post.repostOfId && !post.eventId && !post.opportunityId) {
      throw Errors.validation({ body: 'Write something before saving' });
    }
    const imageOrder = input.imageOrder ? this.checkedImageOrder(input.imageOrder, attached) : null;
    const details = this.editedDetails(post, input);
    const tags = parseHashtags(input.body);
    const mentionIds = await resolveMentions(this.members, this.relations, user.id, input.body);
    const newLink = !post.linkUrl && !post.eventId && !post.opportunityId ? firstHttpsUrl(input.body) : null;
    const added = await this.db.transaction(async (tx) => {
      await tx
        .update(posts)
        .set({
          body: input.body,
          editedAt: new Date(),
          // Edited with Claude: the post now counts as written with Claude.
          ...(origin.via?.kind === 'oauth' ? { source: 'claude' } : {}),
          ...(newLink ? { linkUrl: newLink, linkPreview: embedPreview(newLink) } : {}),
          ...(details ? { details } : {}),
          ...(input.mediaLayout ? { mediaLayout: input.mediaLayout } : {}),
        })
        .where(eq(posts.id, id));
      if (imageOrder) {
        for (const [position, fileId] of imageOrder.entries()) {
          await tx
            .update(postAttachments)
            .set({ position })
            .where(and(eq(postAttachments.postId, id), eq(postAttachments.fileId, fileId)));
        }
      }
      for (const [fileId, alt] of Object.entries(input.altTexts ?? {})) {
        await tx
          .update(postAttachments)
          .set({ alt: alt.trim() || null })
          .where(and(eq(postAttachments.postId, id), eq(postAttachments.fileId, fileId), eq(postAttachments.kind, 'image')));
      }
      await syncHashtags(tx, id, tags);
      return replaceMentions(tx, 'post', id, mentionIds);
    });
    if (newLink) await this.queue.add('media', 'link-preview', { postId: id });
    if (added.length && isInteractive(post)) {
      await this.events.emit({ type: 'mention.created', sourceType: 'post', sourceId: id, postId: id, authorId: user.id, userIds: added });
    }
    return this.serializer.one(id, user);
  }

  /** DELETE /posts/{id}: author or moderator; soft delete (spec 5.2). */
  async remove(user: AuthUser, id: string, ip?: string): Promise<void> {
    const post = await this.find(id);
    if (!post || post.deletedAt) throw Errors.notFound('Post');
    const owner = await this.owns(user, post);
    if (!owner && !can(user, 'post.delete', {})) {
      await this.findVisible(user, id);
      throw Errors.forbidden(post.pageId ? 'Only the page’s admins can delete this post' : 'Only the author can delete this post');
    }
    await this.softDelete(post, undefined, user.id);
    if (!owner) {
      await this.audit.record({ actorId: user.id, action: 'post.delete', targetType: 'post', targetId: id, before: { authorId: post.authorId }, ip });
    }
  }

  /** Soft delete (spec 5.2): hashtag, repost and group post counts are recounted (never decremented, so they can't drift). */
  private async softDelete(post: PostRow, groupNote?: { by: string; note: string | null }, actorId: string | null = null) {
    const id = post.id;
    await this.db.transaction(async (tx) => {
      await tx
        .update(posts)
        .set({
          deletedAt: new Date(),
          ...(groupNote ? { groupReviewBy: groupNote.by, groupReviewAt: new Date(), groupReviewNote: groupNote.note } : {}),
        })
        .where(eq(posts.id, id));
      const tagged = await tx.select({ id: postHashtags.hashtagId }).from(postHashtags).where(eq(postHashtags.postId, id));
      await recountHashtags(
        tx,
        tagged.map((t) => t.id),
      );
      if (post.repostOfId) await recountReposts(tx, post.repostOfId);
      await syncGroupPostStats(tx, post.groupId);
    });
    await this.events.emit({ type: 'post.deleted', postId: id, authorId: post.authorId, actorId: groupNote?.by ?? actorId });
  }

  /**
   * Posting in a group: the member may post there (abilities.post: an active member, or anyone running
   * it; admins-only groups need a moderator or up; archived and suspended groups take no posts). Group
   * posts stand alone: not in a chapter, not as a page, not an initiative update or an announcement.
   */
  private async groupForPost(user: AuthUser, input: CreatePostInput): Promise<{ group: GroupRow; review: boolean }> {
    if (input.kind === 'announcement') throw Errors.validation({ groupId: 'Announcements can’t be posted in a group' });
    if (input.pageId) throw Errors.validation({ groupId: 'Post in a group as yourself, not as a page' });
    if (input.chapterId) throw Errors.validation({ groupId: 'A post goes to a group or a chapter, not both' });
    if (input.initiativeId) throw Errors.validation({ groupId: 'Initiative updates are posted on the initiative, not in a group' });
    const [group] = await this.db.select().from(groups).where(eq(groups.id, input.groupId!)).limit(1);
    if (!group || group.deletedAt) throw Errors.validation({ groupId: 'That group no longer exists' });
    const access = await groupAccess(this.db, group, user);
    if (!access.abilities.post) {
      if (group.status === 'archived') throw Errors.forbidden('This group is archived. Nothing new can be posted in it.');
      if (group.status !== 'active') throw Errors.forbidden('This group is closed for now. Nothing can be posted in it.');
      if (access.role === null) throw Errors.forbidden('Join this group to post in it');
      throw Errors.forbidden('Only the group’s admins and moderators can post here');
    }
    return { group, review: group.postApproval && !roleAtLeast(access.role, 'moderator') };
  }

  /** A post now waits for a reviewer: the chapter team or the group's moderators. */
  private async emitPending(post: PostRow) {
    if (post.chapterReview === 'pending' && post.chapterId) {
      await this.events.emit({ type: 'chapter.post_pending', postId: post.id, chapterId: post.chapterId, authorId: post.authorId });
    } else if (post.groupReview === 'pending' && post.groupId) {
      await this.events.emit({ type: 'group.post_pending', postId: post.id, groupId: post.groupId, authorId: post.authorId });
    }
  }

  /** The post's author, or for a page post anyone who manages the page. */
  private async owns(user: AuthUser, post: PostRow): Promise<boolean> {
    if (post.pageId) return !!(await this.pageRefs.role(user.id, post.pageId));
    return post.authorId === user.id;
  }

  /**
   * Publishing as a page: the member must manage it, and it must be live. `internal`: a platform share
   * (an opportunity staff posted as the page), which needs no role on the page.
   */
  private async assertCanPostAs(user: AuthUser, input: CreatePostInput, internal = false) {
    const pageId = input.pageId!;
    const [page, role] = await Promise.all([this.pageRefs.refs([pageId]).then((m) => m.get(pageId)), internal ? 'internal' : this.pageRefs.role(user.id, pageId)]);
    if (!page || !role) throw Errors.forbidden('You can only post as a page you manage');
    if (page.status !== 'active') {
      throw Errors.forbidden(page.status === 'pending' ? 'This page is still being reviewed. You can post once it’s live.' : 'This page isn’t live, so it can’t post.');
    }
    if (input.kind === 'announcement') throw Errors.validation({ kind: 'Announcements are published from a team account, not a page' });
    if (input.chapterId) throw Errors.validation({ chapterId: 'Page posts go to the page’s followers, not a chapter' });
    if (input.repostOfId) throw Errors.validation({ repostOfId: 'Reposts are made from your own profile' });
    if (input.type === 'request') throw Errors.validation({ type: 'Requests are posted from your own profile' });
  }

  /** A new image order names every image the post has, once each (nothing added, nothing dropped). */
  private checkedImageOrder(order: string[], attached: { fileId: string; kind: string }[]): string[] {
    const images = attached.filter((a) => a.kind === 'image').map((a) => a.fileId);
    const unique = new Set(order);
    if (unique.size !== order.length || order.length !== images.length || images.some((fileId) => !unique.has(fileId))) {
      throw Errors.validation({ imageOrder: 'The new order must list each of this post’s images once' });
    }
    return order;
  }

  /** Details sent with an edit must match the post's type. */
  private editedDetails(post: PostRow, input: UpdatePostInput): Record<string, unknown> | null {
    const sent = { celebration: input.celebration, request: input.request, article: input.article };
    for (const [key, value] of Object.entries(sent)) {
      if (value && key !== post.type) throw Errors.validation({ [key]: 'These details don’t match this kind of post' });
    }
    return detailsFor({ type: post.type as CreatePostInput['type'], ...sent });
  }

  /** PUT /posts/{id}/accepted-answer: the question's author marks a top-level answer as the best one. */
  async acceptAnswer(user: AuthUser, postId: string, commentId: string): Promise<PostView> {
    const post = await this.findVisible(user, postId, { interactive: true });
    if (post.type !== 'question') throw Errors.conflict('Only questions have answers to accept');
    if (post.authorId !== user.id) throw Errors.forbidden('Only the person who asked can choose the best answer');
    const [answer] = await this.db.select().from(comments).where(eq(comments.id, commentId)).limit(1);
    if (!answer || answer.postId !== postId || answer.deletedAt || answer.moderationState !== 'visible') throw Errors.notFound('Comment');
    if (answer.parentId) throw Errors.validation({ commentId: 'Choose an answer, not a reply' });
    if (await this.relations.isBlockedEitherWay(user.id, answer.authorId)) throw Errors.notFound('Comment');
    if (post.acceptedCommentId !== commentId) {
      await this.db.update(posts).set({ acceptedCommentId: commentId }).where(eq(posts.id, postId));
      await this.events.emit({ type: 'answer.accepted', postId, commentId, commentAuthorId: answer.authorId, actorId: user.id });
    }
    return this.serializer.one(postId, user);
  }

  /** DELETE /posts/{id}/accepted-answer */
  async clearAnswer(user: AuthUser, postId: string): Promise<PostView> {
    const post = await this.findVisible(user, postId, { thread: true });
    if (post.type !== 'question') throw Errors.conflict('Only questions have answers to accept');
    if (post.authorId !== user.id) throw Errors.forbidden('Only the person who asked can choose the best answer');
    await this.db.update(posts).set({ acceptedCommentId: null }).where(eq(posts.id, postId));
    if (post.acceptedCommentId) await this.events.emit({ type: 'answer.cleared', postId, commentId: post.acceptedCommentId, actorId: user.id });
    return this.serializer.one(postId, user);
  }

  /** PUT /posts/{id}/closed: the author closes or reopens a "Looking for" request. */
  async setClosed(user: AuthUser, postId: string, closed: boolean): Promise<PostView> {
    const post = await this.findVisible(user, postId, { thread: true });
    if (post.type !== 'request') throw Errors.conflict('Only “Looking for” posts can be closed');
    if (post.authorId !== user.id) throw Errors.forbidden('Only the author can close this request');
    await this.db.update(posts).set({ closedAt: closed ? new Date() : null }).where(eq(posts.id, postId));
    return this.serializer.one(postId, user);
  }

  /** PUT /posts/{id}/help: "I can help" on an open request; the note is only shown to the author. */
  async offerHelp(user: AuthUser, postId: string, note: string): Promise<PostView> {
    assertNotRestricted(user);
    const post = await this.findVisible(user, postId, { interactive: true });
    if (post.type !== 'request') throw Errors.conflict('Only “Looking for” posts take offers of help');
    if (post.authorId === user.id) throw Errors.validation({ postId: 'You can’t offer help on your own request' });
    const view = await this.serializer.one(postId, user);
    if (view.request?.closed) throw Errors.conflict('This request is closed');
    const [existing] = await this.db
      .select({ postId: postHelpOffers.postId })
      .from(postHelpOffers)
      .where(and(eq(postHelpOffers.postId, postId), eq(postHelpOffers.userId, user.id)))
      .limit(1);
    if (existing) {
      await this.db
        .update(postHelpOffers)
        .set({ note })
        .where(and(eq(postHelpOffers.postId, postId), eq(postHelpOffers.userId, user.id)));
    } else {
      await this.limits.consume(`help:${user.id}`, HELP_OFFERS_PER_DAY, 24 * 3600);
      await this.db.insert(postHelpOffers).values({ postId, userId: user.id, note }).onConflictDoNothing();
      await this.events.emit({ type: 'help.offered', postId, authorId: post.authorId, helperId: user.id });
    }
    return this.serializer.one(postId, user);
  }

  /** DELETE /posts/{id}/help */
  async withdrawHelp(user: AuthUser, postId: string): Promise<PostView> {
    await this.findVisible(user, postId);
    await this.db.delete(postHelpOffers).where(and(eq(postHelpOffers.postId, postId), eq(postHelpOffers.userId, user.id)));
    return this.serializer.one(postId, user);
  }

  /** GET /posts/{id}/help: the request's author (or a moderator) sees who offered and their notes. */
  async helpOffers(user: AuthUser, postId: string): Promise<HelpOfferView[]> {
    const post = await this.findVisible(user, postId, { thread: true });
    if (post.type !== 'request') throw Errors.conflict('Only “Looking for” posts take offers of help');
    if (post.authorId !== user.id && !can(user, 'moderation.view')) throw Errors.forbidden('Only the author can see who offered to help');
    const blocked = await this.relations.blockedSet(user.id);
    const rows = await this.db
      .select()
      .from(postHelpOffers)
      .where(eq(postHelpOffers.postId, postId))
      .orderBy(desc(postHelpOffers.createdAt))
      .limit(200);
    const refs = await this.members.refs(rows.map((r) => r.userId));
    return rows
      .filter((r) => !blocked.has(r.userId) && refs.has(r.userId))
      .map((r) => ({ member: refs.get(r.userId)!, note: r.note, createdAt: r.createdAt.toISOString() }));
  }

  /** POST /posts/{id}/poll/vote: one vote per member; closed polls are 409. */
  async vote(user: AuthUser, postId: string, optionId: string): Promise<PostView> {
    await this.findVisible(user, postId, { interactive: true });
    const [poll] = await this.db.select().from(polls).where(eq(polls.postId, postId)).limit(1);
    if (!poll) throw Errors.notFound('Poll');
    if (poll.closesAt.getTime() <= Date.now()) throw Errors.conflict('This poll has closed');
    const [option] = await this.db
      .select({ id: pollOptions.id })
      .from(pollOptions)
      .where(and(eq(pollOptions.id, optionId), eq(pollOptions.pollId, poll.id)))
      .limit(1);
    if (!option) throw Errors.validation({ optionId: 'Choose one of the poll options' });
    await this.db.transaction(async (tx) => {
      const [vote] = await tx
        .insert(pollVotes)
        .values({ pollId: poll.id, userId: user.id, optionId })
        .onConflictDoNothing()
        .returning({ pollId: pollVotes.pollId });
      if (!vote) throw Errors.conflict('You already voted in this poll');
      await tx.update(pollOptions).set({ voteCount: sql`${pollOptions.voteCount} + 1` }).where(eq(pollOptions.id, optionId));
      await tx.update(polls).set({ totalVotes: sql`${polls.totalVotes} + 1` }).where(eq(polls.id, poll.id));
    });
    return this.serializer.one(postId, user);
  }

  /** Attachments: the author's own unattached files, pending or clean, kept in the order sent; up to POST_MAX_IMAGES images, 1 video or 1 document (CM-FED-01). */
  private async validateAttachments(userId: string, ids: string[]): Promise<FileRow[]> {
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const rows = await this.db.select().from(files).where(inArray(files.id, unique));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = unique.map((id) => byId.get(id));
    for (const f of ordered) {
      if (!f || f.ownerId !== userId) throw Errors.validation({ attachmentIds: 'Attachment not found' });
      if (f.attachedAt) throw Errors.validation({ attachmentIds: 'This file is already attached to a post' });
      if (f.purpose !== 'post_image' && f.purpose !== 'post_document' && f.purpose !== 'post_video') {
        throw Errors.validation({ attachmentIds: 'This file can’t be attached to a post' });
      }
      if (f.scanStatus === 'rejected' || f.scanStatus === 'infected') {
        throw Errors.validation({ attachmentIds: f.rejectionReason ?? 'This file was rejected' });
      }
      if (f.scanStatus === 'awaiting_upload') throw Errors.validation({ attachmentIds: 'Finish uploading the file first' });
    }
    const files_ = ordered as FileRow[];
    const docs = files_.filter((f) => f.purpose === 'post_document').length;
    const videos = files_.filter((f) => f.purpose === 'post_video').length;
    const images = files_.length - docs - videos;
    if (docs + videos > 1 || ((docs > 0 || videos > 0) && images > 0) || images > POST_MAX_IMAGES) {
      throw Errors.validation({ attachmentIds: `Attach up to ${POST_MAX_IMAGES} images, 1 video or 1 document` });
    }
    return files_;
  }

  /**
   * An opportunity members can share: one they can see (not deleted, hidden or removed, its poster
   * shown and not blocked either way), still open and not past its deadline. Others are NOT_FOUND.
   */
  private async shareableOpportunity(user: AuthUser, id: string): Promise<typeof opportunities.$inferSelect> {
    const [found] = await this.db
      .select({ o: opportunities, posterStatus: users.status })
      .from(opportunities)
      .innerJoin(users, eq(users.id, opportunities.posterId))
      .where(eq(opportunities.id, id))
      .limit(1);
    const row = found?.o;
    const hidden =
      !row ||
      !!row.deletedAt ||
      (row.posterId !== user.id && (row.moderationState !== 'visible' || HIDDEN_LISTING_POSTER.includes(found.posterStatus))) ||
      (row.posterId !== user.id && (await this.relations.isBlockedEitherWay(user.id, row.posterId)));
    if (hidden) throw Errors.notFound('That opportunity');
    if (row.moderationState !== 'visible') throw Errors.validation({ opportunityId: 'This listing is not available' });
    if (row.status !== 'open') throw Errors.validation({ opportunityId: 'This opportunity is closed' });
    if (row.deadline && row.deadline < new Date().toISOString().slice(0, 10)) {
      throw Errors.validation({ opportunityId: 'The deadline for this opportunity has passed' });
    }
    return row;
  }

  /** An event members can share: public, not called off and not over. Events the member can't see are NOT_FOUND. */
  private async shareableEvent(user: AuthUser, id: string): Promise<EventRow> {
    const event = await this.eventAccess.visible(id, await this.eventAccess.viewer(user));
    if (!isPublicStatus(event.status)) throw Errors.validation({ eventId: 'Only published events can be shared' });
    if (event.cancelledAt) throw Errors.validation({ eventId: 'This event was cancelled' });
    if (event.endsAt.getTime() <= Date.now()) throw Errors.validation({ eventId: 'This event has ended' });
    return event;
  }

  /** A repost of a repost points at the original. One repost per member per original. */
  private async repostTarget(user: AuthUser, id: string): Promise<PostRow> {
    let target = await this.findVisible(user, id, { interactive: true });
    if (target.repostOfId) target = await this.findVisible(user, target.repostOfId, { interactive: true });
    // A private group's posts stay in the group: a repost would carry them out to everyone.
    if (target.visibility === 'group') throw Errors.validation({ repostOfId: 'Posts in private groups can’t be reposted' });
    const [existing] = await this.db
      .select({ id: posts.id })
      .from(posts)
      .where(and(eq(posts.authorId, user.id), eq(posts.repostOfId, target.id), isNull(posts.deletedAt)))
      .limit(1);
    if (existing) throw Errors.conflict('You already reposted this');
    return target;
  }

  /** Domain events once a post is visible (at creation, or when its media becomes clean). */
  private async announce(post: PostRow) {
    await syncGroupPostStats(this.db, post.groupId);
    await this.events.emit({ type: 'post.created', postId: post.id, authorId: post.authorId });
    const mentioned = await this.db
      .select({ userId: mentions.userId })
      .from(mentions)
      .where(and(eq(mentions.sourceType, 'post'), eq(mentions.sourceId, post.id)));
    if (mentioned.length) {
      await this.events.emit({
        type: 'mention.created',
        sourceType: 'post',
        sourceId: post.id,
        postId: post.id,
        authorId: post.authorId,
        userIds: mentioned.map((m) => m.userId),
      });
    }
    // A repost made inside a private group stays there: the original's author isn't told about it.
    if (post.repostOfId && post.visibility !== 'group') {
      await this.events.emit({ type: 'post.reposted', postId: post.id, originalId: post.repostOfId, authorId: post.authorId });
    }
  }

  /** Media scan finished: drop rejected attachments, publish posts whose attachments are all clean. */
  private async onFileSettled(file: FileRow) {
    const links = await this.db.select({ postId: postAttachments.postId }).from(postAttachments).where(eq(postAttachments.fileId, file.id));
    for (const { postId } of links) {
      if (file.scanStatus !== 'clean') {
        await this.db.delete(postAttachments).where(and(eq(postAttachments.postId, postId), eq(postAttachments.fileId, file.id)));
      }
      await this.publishIfReady(postId);
    }
  }

  private async publishIfReady(postId: string) {
    const post = await this.find(postId);
    if (!post || post.status !== 'pending_media' || post.deletedAt) return;
    const remaining = await this.db
      .select({ status: files.scanStatus })
      .from(postAttachments)
      .innerJoin(files, eq(files.id, postAttachments.fileId))
      .where(eq(postAttachments.postId, postId));
    if (remaining.some((r) => r.status !== 'clean')) return;
    if (!remaining.length && !post.body.trim() && !post.repostOfId) {
      const [poll] = await this.db.select({ id: polls.id }).from(polls).where(eq(polls.postId, postId)).limit(1);
      if (!poll) {
        // Nothing left to show once the only attachment was rejected.
        await this.db.update(posts).set({ deletedAt: new Date() }).where(eq(posts.id, postId));
        return;
      }
    }
    // A post that still needs the Charter Mission team's, the chapter team's or the group's approval waits for it once its files are clean.
    const next =
      post.contentReview === 'pending'
        ? 'awaiting_approval'
        : (post.chapterReview === 'pending' && post.chapterId) || (post.groupReview === 'pending' && post.groupId)
          ? 'in_review'
          : 'published';
    const [settled] = await this.db
      .update(posts)
      .set({ status: next })
      .where(and(eq(posts.id, postId), eq(posts.status, 'pending_media')))
      .returning();
    if (!settled) return;
    if (next === 'published') await this.announce(settled);
    else if (next === 'in_review') await this.emitPending(settled);
  }

  /**
   * Content calendar: a reviewer approved a post written with Claude. It goes live (as of now, so it
   * isn't buried in the feeds) and followers and mentioned members are told, exactly as if it had
   * just been posted; a chapter that reviews posts still gets to review it. Returns the new status,
   * or null when it was no longer waiting.
   */
  async approveContent(postId: string, reviewerId: string, note: string | null): Promise<'published' | 'in_review' | null> {
    const post = await this.find(postId);
    if (!post || post.deletedAt || post.status !== 'awaiting_approval') return null;
    const next = (post.chapterReview === 'pending' && post.chapterId) || (post.groupReview === 'pending' && post.groupId) ? 'in_review' : 'published';
    const now = new Date();
    const [settled] = await this.db
      .update(posts)
      .set({ status: next, contentReview: 'approved', contentReviewBy: reviewerId, contentReviewAt: now, contentReviewNote: note, createdAt: now })
      .where(and(eq(posts.id, postId), eq(posts.status, 'awaiting_approval'), isNull(posts.deletedAt)))
      .returning();
    if (!settled) return null;
    // A poll runs for its full length from when it goes live, not from when Claude wrote it.
    await this.db
      .update(polls)
      .set({ closesAt: sql`${polls.closesAt} + (${now.toISOString()}::timestamptz - ${post.createdAt.toISOString()}::timestamptz)` })
      .where(eq(polls.postId, settled.id));
    if (next === 'published') await this.announce(settled);
    else await this.emitPending(settled);
    return next;
  }

  /** Content calendar: a reviewer declined a post written with Claude; only its author still sees it. */
  async declineContent(postId: string, reviewerId: string, note: string): Promise<boolean> {
    const rows = await this.db
      .update(posts)
      .set({ status: 'declined', contentReview: 'declined', contentReviewBy: reviewerId, contentReviewAt: new Date(), contentReviewNote: note })
      .where(and(eq(posts.id, postId), eq(posts.status, 'awaiting_approval'), isNull(posts.deletedAt)))
      .returning({ id: posts.id });
    return rows.length > 0;
  }

  /**
   * The chapter team approved a waiting post: publish it and tell followers and mentioned members,
   * exactly as if it had just been posted. Returns false when it was no longer waiting.
   */
  async publishApproved(postId: string, reviewerId: string): Promise<boolean> {
    const [published] = await this.db
      .update(posts)
      .set({ status: 'published', chapterReview: 'approved', chapterReviewBy: reviewerId, chapterReviewAt: new Date(), chapterReviewNote: null })
      .where(and(eq(posts.id, postId), eq(posts.status, 'in_review'), isNull(posts.deletedAt)))
      .returning();
    if (!published) return false;
    await this.announce(published);
    return true;
  }

  /**
   * A group's moderator approved a waiting post: publish it and tell followers and mentioned members,
   * exactly as if it had just been posted. Returns false when it was no longer waiting.
   */
  async publishGroupApproved(postId: string, reviewerId: string): Promise<boolean> {
    const [published] = await this.db
      .update(posts)
      .set({ status: 'published', groupReview: 'approved', groupReviewBy: reviewerId, groupReviewAt: new Date(), groupReviewNote: null })
      .where(and(eq(posts.id, postId), eq(posts.status, 'in_review'), eq(posts.groupReview, 'pending'), isNull(posts.deletedAt)))
      .returning();
    if (!published) return false;
    await this.announce(published);
    return true;
  }

  /** A group's moderator declined a waiting post: only its author still sees it, with the note. */
  async declineGroupPost(postId: string, reviewerId: string, note: string | null): Promise<boolean> {
    const rows = await this.db
      .update(posts)
      .set({ status: 'declined', groupReview: 'declined', groupReviewBy: reviewerId, groupReviewAt: new Date(), groupReviewNote: note })
      .where(and(eq(posts.id, postId), eq(posts.status, 'in_review'), eq(posts.groupReview, 'pending'), isNull(posts.deletedAt)))
      .returning({ id: posts.id });
    return rows.length > 0;
  }

  /**
   * A group's moderator removed a post from the group: it is deleted (kept in the database, gone
   * everywhere) with the moderator and their note recorded on it for the author's notification.
   */
  async removeFromGroup(post: PostRow, actorId: string, note: string | null): Promise<void> {
    if (post.deletedAt) return;
    await this.softDelete(post, { by: actorId, note });
  }

  private async refreshLinkPreview(postId: string) {
    const post = await this.find(postId);
    if (!post?.linkUrl || post.deletedAt) return;
    const preview = await this.previews.safePreview(post.linkUrl);
    const embed = parseVideoEmbed(post.linkUrl);
    const merged: LinkPreview | null = preview
      ? { ...preview, imageUrl: preview.imageUrl ?? embed?.thumbnailUrl ?? null, embed }
      : embedPreview(post.linkUrl);
    if (merged) await this.db.update(posts).set({ linkPreview: merged }).where(eq(posts.id, postId));
  }
}

