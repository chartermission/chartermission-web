import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { LinkPreviewInfo } from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import { chapters, events, files, groups, initiatives, memberProfiles, opportunities, pages, postAttachments, posts, users } from '../db/schema.js';
import { MediaService } from '../media/media.service.js';
import { openPublicGroupSql } from '../groups/group-access.js';

/**
 * Where a preview picture comes from: a stored upload (served by /public/preview-image) or an outside
 * address. `video`: the upload is a video, shown as its still frame with a play button on it.
 */
type Picture = { kind: 'file'; route: string; fileId: string; video?: boolean } | { kind: 'url'; url: string };

const ACTIVE = ['active', 'unverified'];
const clip = (text: string | null | undefined, max = 200) => {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/**
 * Link previews (WhatsApp, LinkedIn, Slack, X…) for pages whose content needs a sign-in to see.
 * Preview bots are never signed in. Each link gets its own picture:
 *  - a member: name and photo (the headline only when the profile is public);
 *  - chapters, published events, live pages, open opportunities and visible initiatives: their title, summary and picture;
 *  - groups (public and private ones are both listed): their name, tagline and picture, never their posts;
 *  - posts and articles: the first picture, or for a video post a still frame of the video with a
 *    play button (uploads) or the video site's own thumbnail (YouTube and other embedded links); a
 *    repost's original when it has none of its own; else the page's or author's picture; and the
 *    start of the text. Hidden posts and posts in private,
 *    suspended or deleted groups get nothing.
 * Pictures are re-checked against the same rules when the bot fetches them.
 */
@Injectable()
export class PreviewService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly media: MediaService,
  ) {}

  async forPath(path: string): Promise<LinkPreviewInfo | null> {
    const parts = path.split('?')[0]!.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    if (parts.length === 1) return this.member(parts[0]!);
    if (parts.length !== 2) return null;
    const [section, key] = parts as [string, string];
    switch (section) {
      case 'chapters':
        return this.chapter(key);
      case 'events':
        return this.event(key);
      case 'pages':
        return this.page(key);
      case 'opportunities':
        return this.opportunity(key);
      case 'initiatives':
        return this.initiative(key);
      case 'groups':
        return this.group(key);
      case 'posts':
      case 'articles':
        return this.post(key);
      default:
        return null;
    }
  }

  /** The stored file behind a preview picture, if the rules still allow it. `video`: use its still frame. */
  async pictureFile(kind: string, key: string): Promise<{ fileId: string; video: boolean } | null> {
    const picture = await this.picture(kind, key);
    return picture?.kind === 'file' ? { fileId: picture.fileId, video: !!picture.video } : null;
  }

  private out(title: string, description: string, picture: Picture | null): LinkPreviewInfo {
    return {
      title: clip(title, 120),
      description: clip(description, 220),
      // Versioned by the file: when the picture changes (a new photo, a replaced certificate), its
      // address changes too, so WhatsApp, LinkedIn and CDNs don't keep showing a cached old one.
      image: picture ? (picture.kind === 'url' ? picture.url : `${picture.route}?v=${picture.fileId.slice(0, 8)}${picture.video ? 'v' : ''}`) : null,
    };
  }

  private async picture(kind: string, key: string): Promise<Picture | null> {
    switch (kind) {
      case 'member':
        return (await this.memberRow(key))?.picture ?? null;
      case 'chapter':
        return (await this.chapterRow(key))?.picture ?? null;
      case 'event':
        return (await this.eventRow(key))?.picture ?? null;
      case 'page':
        return (await this.pageRow(key))?.picture ?? null;
      case 'post':
        return (await this.postRow(key))?.picture ?? null;
      case 'initiative':
        return (await this.initiativeRow(key))?.picture ?? null;
      case 'group':
        return (await this.groupRow(key))?.picture ?? null;
      default:
        return null;
    }
  }

  private file(kind: string, key: string, fileId: string | null | undefined): Picture | null {
    return fileId ? { kind: 'file', route: `/public/preview-image/${kind}/${encodeURIComponent(key)}`, fileId } : null;
  }

  private async clean(fileId: string | null | undefined): Promise<string | null> {
    if (!fileId) return null;
    const row = await this.media.find(fileId);
    return row && row.scanStatus === 'clean' && row.mime.startsWith('image/') ? row.id : null;
  }

  /* ---------- members ---------- */

  private async memberRow(handle: string) {
    if (!/^[a-z0-9-]{2,60}$/i.test(handle)) return null;
    const [row] = await this.db
      .select({ name: memberProfiles.displayName, headline: memberProfiles.headline, avatar: memberProfiles.avatarFileId, visibility: memberProfiles.profileVisibility, status: users.status, handle: memberProfiles.handle })
      .from(memberProfiles)
      .innerJoin(users, eq(users.id, memberProfiles.userId))
      .where(eq(memberProfiles.handle, handle.toLowerCase()))
      .limit(1);
    if (!row || !ACTIVE.includes(row.status)) return null;
    // Name and photo are what members see on any profile card; the headline only for public profiles.
    return { row, open: row.visibility === 'public', picture: this.file('member', row.handle, await this.clean(row.avatar)) };
  }

  private async member(handle: string) {
    const found = await this.memberRow(handle);
    if (!found) return null;
    const about = found.open && found.row.headline ? found.row.headline : 'Member of Charter Mission';
    return this.out(`${found.row.name} · Charter Mission`, about, found.picture);
  }

  /* ---------- chapters ---------- */

  private async chapterRow(slug: string) {
    const [row] = await this.db
      .select({ name: chapters.name, about: chapters.about, cover: chapters.coverFileId, photo: chapters.photoUrl, status: chapters.status, slug: chapters.slug })
      .from(chapters)
      .where(eq(chapters.slug, slug))
      .limit(1);
    if (!row || row.status !== 'active') return null;
    const cover = await this.clean(row.cover);
    const picture: Picture | null = cover
      ? this.file('chapter', row.slug, cover)
      : row.photo
        ? { kind: 'url', url: `${row.photo}${row.photo.includes('?') ? '&' : '?'}w=1200&h=630&fit=crop&q=80&auto=format` }
        : null;
    return { row, picture };
  }

  private async chapter(slug: string) {
    const found = await this.chapterRow(slug);
    if (!found) return null;
    return this.out(`${found.row.name} · Charter Mission`, found.row.about ?? 'A chapter of Charter Mission.', found.picture);
  }

  /* ---------- events ---------- */

  private async eventRow(slug: string) {
    const [row] = await this.db
      .select({ title: events.title, summary: events.summary, cover: events.coverFileId, status: events.status, slug: events.slug })
      .from(events)
      .where(and(eq(events.slug, slug), inArray(events.status, ['published', 'archived'])))
      .limit(1);
    if (!row) return null;
    return { row, picture: this.file('event', row.slug, await this.clean(row.cover)) };
  }

  private async event(slug: string) {
    const found = await this.eventRow(slug);
    return found ? this.out(found.row.title, found.row.summary ?? '', found.picture) : null;
  }

  /* ---------- pages ---------- */

  private async pageRow(slug: string) {
    const [row] = await this.db
      .select({ name: pages.name, tagline: pages.tagline, about: pages.about, logo: pages.logoFileId, cover: pages.coverFileId, status: pages.status, slug: pages.slug })
      .from(pages)
      .where(and(eq(pages.slug, slug), eq(pages.status, 'active')))
      .limit(1);
    if (!row) return null;
    const fileId = (await this.clean(row.cover)) ?? (await this.clean(row.logo));
    return { row, picture: this.file('page', row.slug, fileId) };
  }

  private async page(slug: string) {
    const found = await this.pageRow(slug);
    return found ? this.out(found.row.name, found.row.tagline ?? found.row.about ?? '', found.picture) : null;
  }

  /* ---------- opportunities ---------- */

  private async opportunity(slug: string) {
    const [row] = await this.db
      .select({ title: opportunities.title, organisation: opportunities.organisation, summary: opportunities.summary })
      .from(opportunities)
      .where(and(eq(opportunities.slug, slug), eq(opportunities.moderationState, 'visible'), isNull(opportunities.deletedAt)))
      .limit(1);
    return row ? this.out(`${row.title} · ${row.organisation}`, row.summary, null) : null;
  }

  /* ---------- initiatives ---------- */

  private async initiativeRow(slug: string) {
    if (!/^[a-z0-9-]{1,140}$/i.test(slug)) return null;
    const [row] = await this.db
      .select({ title: initiatives.title, summary: initiatives.summary, cover: initiatives.coverFileId, slug: initiatives.slug })
      .from(initiatives)
      .where(and(eq(initiatives.slug, slug.toLowerCase()), eq(initiatives.moderationState, 'visible'), isNull(initiatives.deletedAt)))
      .limit(1);
    if (!row) return null;
    return { row, picture: this.file('initiative', row.slug, await this.clean(row.cover)) };
  }

  private async initiative(slug: string) {
    const found = await this.initiativeRow(slug);
    return found ? this.out(found.row.title, found.row.summary, found.picture) : null;
  }

  /* ---------- groups ---------- */

  /** A listed group: open (active or archived), not deleted. Private groups show what they list to anyone. */
  private async groupRow(slug: string) {
    if (!/^[a-z0-9-]{3,60}$/i.test(slug)) return null;
    const [row] = await this.db
      .select({ name: groups.name, tagline: groups.tagline, about: groups.about, logo: groups.logoFileId, cover: groups.coverFileId, slug: groups.slug })
      .from(groups)
      .where(and(sql`lower(${groups.slug}) = ${slug.toLowerCase()}`, inArray(groups.status, ['active', 'archived']), isNull(groups.deletedAt)))
      .limit(1);
    if (!row) return null;
    const fileId = (await this.clean(row.cover)) ?? (await this.clean(row.logo));
    return { row, picture: this.file('group', row.slug, fileId) };
  }

  private async group(slug: string) {
    const found = await this.groupRow(slug);
    return found ? this.out(`${found.row.name} · Charter Mission`, found.row.tagline ?? found.row.about ?? 'A group on Charter Mission.', found.picture) : null;
  }

  /* ---------- posts and articles ---------- */

  /**
   * A published, visible post as a link preview: the post's first picture (for a repost, the
   * reposted post's), otherwise the page's or the author's picture, with the start of the text.
   * Members-only posts get a preview too, since whoever shares the link chose to share it.
   * Hidden, removed, deleted, draft and chapter-pending posts get none.
   */
  private async postBase(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [row] = await this.db
      .select({
        id: posts.id,
        body: posts.body,
        type: posts.type,
        details: posts.details,
        authorId: posts.authorId,
        pageId: posts.pageId,
        repostOfId: posts.repostOfId,
        linkPreview: posts.linkPreview,
        authorStatus: users.status,
      })
      .from(posts)
      .innerJoin(users, eq(users.id, posts.authorId))
      .where(
        and(
          eq(posts.id, id),
          eq(posts.status, 'published'),
          eq(posts.moderationState, 'visible'),
          isNull(posts.deletedAt),
          sql`coalesce(${posts.chapterReview}, '') <> 'pending'`,
          // Never a private group's post (or one from a suspended or deleted group): the preview is public.
          openPublicGroupSql(sql`${posts.groupId}`),
        ),
      )
      .limit(1);
    return row && ACTIVE.includes(row.authorStatus) ? row : null;
  }

  private async firstImage(postId: string) {
    const rows = await this.db
      .select({ fileId: postAttachments.fileId })
      .from(postAttachments)
      .where(and(eq(postAttachments.postId, postId), eq(postAttachments.kind, 'image')))
      .orderBy(asc(postAttachments.position))
      .limit(4);
    for (const r of rows) {
      const clean = await this.clean(r.fileId);
      if (clean) return clean;
    }
    return null;
  }

  /** The post's uploaded video, once it has been converted and has its still frame. */
  private async firstVideo(postId: string) {
    const [row] = await this.db
      .select({ id: files.id })
      .from(postAttachments)
      .innerJoin(files, eq(files.id, postAttachments.fileId))
      .where(and(eq(postAttachments.postId, postId), eq(postAttachments.kind, 'video'), eq(files.scanStatus, 'clean'), isNotNull(files.posterKey)))
      .orderBy(asc(postAttachments.position))
      .limit(1);
    return row?.id ?? null;
  }

  /** What a post shows of its own: its first picture, else its video's still frame, else an embedded video's thumbnail. */
  private async ownPicture(key: string, post: { id: string; linkPreview: unknown }): Promise<Picture | null> {
    const image = await this.firstImage(post.id);
    if (image) return this.file('post', key, image);
    const video = await this.firstVideo(post.id);
    if (video) return { kind: 'file', route: `/public/preview-image/post/${encodeURIComponent(key)}`, fileId: video, video: true };
    // A YouTube (or other supported) video link: the site's own thumbnail, which already reads as a video.
    const link = post.linkPreview as { imageUrl?: unknown; embed?: unknown } | null;
    if (link?.embed && typeof link.imageUrl === 'string' && link.imageUrl.startsWith('https://')) return { kind: 'url', url: link.imageUrl };
    return null;
  }

  private async postRow(id: string) {
    const post = await this.postBase(id);
    if (!post) return null;
    const original = post.repostOfId ? await this.postBase(post.repostOfId) : null;
    const own = (await this.ownPicture(post.id, post)) ?? (original ? await this.ownPicture(post.id, original) : null);
    let fileId: string | null = null;
    let author = '';
    if (post.pageId) {
      const [page] = await this.db.select({ name: pages.name, logo: pages.logoFileId, cover: pages.coverFileId }).from(pages).where(eq(pages.id, post.pageId)).limit(1);
      author = page?.name ?? '';
      if (!own && page) fileId = (await this.clean(page.logo)) ?? (await this.clean(page.cover));
    } else {
      const [profile] = await this.db.select({ name: memberProfiles.displayName, avatar: memberProfiles.avatarFileId }).from(memberProfiles).where(eq(memberProfiles.userId, post.authorId)).limit(1);
      author = profile?.name ?? '';
      if (!own && profile) fileId = await this.clean(profile.avatar);
    }
    const details = (post.details ?? {}) as { title?: unknown; subtitle?: unknown };
    const article = post.type === 'article' && typeof details.title === 'string' ? { title: details.title, subtitle: typeof details.subtitle === 'string' ? details.subtitle : null } : null;
    const body = post.body.trim() || original?.body.trim() || '';
    return { author, article, body, reposted: !!original && !post.body.trim(), picture: own ?? this.file('post', post.id, fileId) };
  }

  private async post(id: string) {
    const found = await this.postRow(id);
    if (!found) return null;
    if (found.article) return this.out(found.article.title, found.article.subtitle ?? clip(found.body, 200), found.picture);
    const who = found.author || 'A member';
    const title = found.reposted ? `${who} reposted on Charter Mission` : who === 'Charter Mission' ? who : `${who} on Charter Mission`;
    return this.out(title, clip(found.body, 200) || 'A post on Charter Mission', found.picture);
  }
}
