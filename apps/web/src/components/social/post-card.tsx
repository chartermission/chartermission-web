"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { PostView } from "@chartermission/contracts";
import { Icon, buttonClasses, cn } from "@chartermission/ui";
import { useT, T } from "@/i18n/client";
import { NoTranslate } from "@/i18n/auto";
import { api } from "@/lib/api/client";
import { confetti, pop } from "@/components/motion";
import { ReportDialog } from "@/components/moderation/report-dialog";
import { ConfirmDialog, UnblockHint } from "./confirm-dialog";
import { absoluteUrl, authorHref, postAnalyticsHref, postHref } from "./links";
import { Menu, type MenuItem } from "./menu";
import { openSendInMessage } from "@/components/messages/share-dialog";
import { openShare } from "@/components/social/share-out";
import { postShare } from "@/components/social/share-requests";
import { PostAttachments } from "./post-attachments";
import {
  AuthorName,
  LinkPreviewCard,
  MemberAvatar,
  PostCounts,
  PostTypeChip,
  RepostEmbed,
  TimeAgo,
} from "./post-parts";
import { VideoEmbedPlayer } from "@/components/video/video-player";
import { PostPoll } from "./post-poll";
import { SharedEventCard } from "@/components/events/shared-event-card";
import { OpportunityShareCard } from "@/components/opportunities/opportunity-share-card";
import { ArticleCover, ArticlePreview } from "./post-types/article";
import { CelebrationBand } from "./post-types/celebration";
import { onQuestionChange } from "./post-types/events";
import { postTypeAccent } from "./post-types/meta";
import { Markdown } from "./post-types/markdown";
import { PostEditForm } from "./post-types/post-edit-form";
import { QuestionFooterNote, QuestionLabel } from "./post-types/question";
import { RequestBlock } from "./post-types/request";
import { ReactionButton, type ReactionSnapshot } from "./reaction-button";
import { RepostDialog } from "./repost-dialog";
import { RichText } from "./rich-text";
import { toast } from "./toast";
import { PageLogo } from "@/components/pages/page-logo";
import { LockIcon, groupHref } from "@/components/groups/group-parts";
import { usePostView } from "./view-tracker";
import type { Viewer } from "./viewer";

const CLAMP_AT = 420;

/**
 * The post shares a listing its author put up themselves (or that was posted as the same page):
 * "Posted an opportunity", rather than "Shared an opportunity" for someone else's listing.
 */
function postedOwnOpportunity(post: PostView): boolean {
  const o = post.opportunity;
  if (!o) return false;
  return post.page ? o.page?.id === post.page.id : !o.page && o.poster.id === post.author.id;
}

type Modal = "report" | "delete" | "block" | "mute" | "repost" | null;

async function copyLink(post: Pick<PostView, "id" | "type">) {
  try {
    await navigator.clipboard.writeText(absoluteUrl(postHref(post)));
    toast.success("Link copied");
  } catch {
    toast.error(new Error("copy"));
  }
}

/**
 * A post wherever posts appear (feed, topic, profile, bookmarks, detail). Owns its
 * interactions: reactions (optimistic), poll votes, repost, bookmark, share, and the
 * overflow menu (copy link, edit, delete, report, mute, block).
 */
export function PostCard({
  post: initial,
  viewer,
  detail = false,
  onRemoved,
  onBookmarkChange,
  extraMenu,
  guest = false,
}: {
  post: PostView;
  viewer: Viewer;
  /** A signed-out visitor reading a public post: read-only, with sign-in in place of the actions. */
  guest?: boolean;
  /** On the post page: full body, and delete navigates back to the feed. */
  detail?: boolean;
  /** Called after delete, mute or block so lists can drop the card. */
  onRemoved?: (post: PostView, scope: "post" | "author") => void;
  onBookmarkChange?: (post: PostView, bookmarked: boolean) => void;
  /** Extra overflow-menu items supplied by the list (e.g. chapter pin controls). */
  extraMenu?: (post: PostView) => MenuItem[];
}) {
  const router = useRouter();
  const t = useT();
  const id = useId();
  const [post, setPost] = useState(initial);
  const [reactions, setReactions] = useState<ReactionSnapshot>({
    reaction: initial.viewer.reaction,
    total: initial.counts.reactions,
    breakdown: initial.reactionBreakdown,
  });
  const [bookmarked, setBookmarked] = useState(initial.viewer.bookmarked);
  const [expanded, setExpanded] = useState(detail);
  const [modal, setModal] = useState<Modal>(null);
  const [editing, setEditing] = useState(false);
  const [gone, setGone] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const bookmarkIconRef = useRef<HTMLSpanElement>(null);

  // Analytics: count the post as seen by this member (never the author's or page admins' own views).
  usePostView(
    cardRef,
    initial.id,
    !guest &&
      !initial.viewer.canViewAnalytics &&
      initial.status === "published" &&
      !initial.moderationState,
  );

  // The answers list on the post page reports best-answer changes.
  useEffect(
    () =>
      onQuestionChange((postId, question) => {
        if (postId === initial.id)
          setPost((current) => ({ ...current, question }));
      }),
    [initial.id],
  );

  // A post published as a page belongs to everyone who manages that page.
  const isOwn = post.page ? post.viewer.canEdit : post.author.id === viewer.id;
  const subject = t("{name}’s post", { name: post.author.name });
  const long = post.body.length > CLAMP_AT && !expanded;

  function update(next: PostView) {
    setPost(next);
    setReactions({
      reaction: next.viewer.reaction,
      total: next.counts.reactions,
      breakdown: next.reactionBreakdown,
    });
  }

  async function toggleBookmark() {
    const next = !bookmarked;
    setBookmarked(next);
    if (next) pop(bookmarkIconRef.current, { scale: 1.25, duration: 380 });
    try {
      await api("/bookmarks", {
        method: next ? "PUT" : "DELETE",
        body: { targetType: "post", targetId: post.id },
      });
      toast.success(
        next ? "Saved to your bookmarks" : "Removed from your bookmarks",
      );
      onBookmarkChange?.(post, next);
    } catch (e) {
      setBookmarked(!next);
      toast.error(e);
    }
  }

  async function setClosed(closed: boolean) {
    try {
      update(
        await api<PostView>(`/posts/${post.id}/closed`, {
          method: "PUT",
          body: { closed },
        }),
      );
      toast.success(
        closed
          ? "Request closed. Members can no longer offer help."
          : "Request reopened",
      );
    } catch (e) {
      toast.error(e);
    }
  }

  function removed(message: string, scope: "post" | "author" = "post") {
    toast.success(message);
    if (detail) {
      router.push("/feed");
      return;
    }
    setGone(true);
    onRemoved?.(post, scope);
  }

  const menu: MenuItem[] = [
    { label: "Copy link", icon: "link", onSelect: () => copyLink(post) },
    ...(guest ? [] : [{ label: "Send in a message", icon: "send" as const, onSelect: () => openSendInMessage({ type: post.type === "article" ? "article" : "post", key: post.id }) }]),
    ...(extraMenu?.(post) ?? []),
  ];
  if (post.viewer.canEdit) {
    menu.push({
      // A repost's own words (the author's thoughts above the reposted post) can be edited too.
      label: post.isRepost ? "Edit repost" : "Edit post",
      icon: "message",
      onSelect: () => {
        setEditing(true);
        setExpanded(true);
      },
    });
  }
  if (isOwn && post.request) {
    menu.push(
      post.request.closed
        ? {
            label: "Reopen request",
            icon: "repeat",
            onSelect: () => setClosed(false),
          }
        : {
            label: "Close request",
            icon: "check",
            onSelect: () => setClosed(true),
          },
    );
  }
  if (post.viewer.canViewAnalytics)
    menu.push({
      label: "View analytics",
      icon: "chart",
      onSelect: () => router.push(postAnalyticsHref(post.id)),
    });
  if (isOwn && post.viewer.canDelete)
    menu.push({
      label: "Delete post",
      icon: "x",
      danger: true,
      onSelect: () => setModal("delete"),
    });
  if (!isOwn && !guest) {
    if (post.viewer.canReport)
      menu.push({
        label: "Report post",
        icon: "flag",
        onSelect: () => setModal("report"),
      });
    // Muting and blocking are between members; a page is unfollowed from its own page instead.
    if (!post.page) {
      menu.push({
        label: `Mute ${post.author.name}`,
        icon: "eye-off",
        onSelect: () => setModal("mute"),
      });
      menu.push({
        label: `Block ${post.author.name}`,
        icon: "shield",
        danger: true,
        onSelect: () => setModal("block"),
      });
    }
    if (post.viewer.canDelete)
      menu.push({
        label: "Delete post (moderator)",
        icon: "x",
        danger: true,
        onSelect: () => setModal("delete"),
      });
  }

  if (gone) return null;

  const moderated = post.moderationState && post.moderationState !== "visible";
  const bodyText = long
    ? `${post.body.slice(0, CLAMP_AT).trimEnd()}…`
    : post.body;

  const articleDetail = detail && post.article ? post.article : null;
  const answerLabel = post.type === "question" ? "Answer" : "Comment";

  function saved(next: PostView) {
    update(next);
    setEditing(false);
  }

  const header = (
    <header className="flex w-full items-start gap-3">
      <Link href={authorHref(post)} tabIndex={-1} aria-hidden="true">
        {post.page ? (
          <PageLogo name={post.page.name} src={post.page.logoUrl} size={40} />
        ) : (
          <MemberAvatar member={post.author} />
        )}
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span id={`${id}-author`} className="flex min-w-0 items-center gap-1.5">
          <AuthorName member={post.author} href={authorHref(post)} />
          {post.page && (
            <span className="shrink-0 rounded-full bg-muted px-1.5 py-px text-[11px] font-medium text-secondary">
              Page
            </span>
          )}
          {post.group && (
            <>
              <Icon name="chevron-right" size={14} className="shrink-0 text-secondary" />
              <Link
                href={groupHref(post.group.slug)}
                className="flex min-w-0 items-center gap-1 text-sm font-medium text-ink hover:underline"
              >
                <span className="sr-only">{t("in the group")} </span>
                {post.group.visibility === "private" && (
                  <LockIcon size={12} className="text-secondary" label={t("Private group")} />
                )}
                <span className="truncate">
                  <NoTranslate>{post.group.name}</NoTranslate>
                </span>
              </Link>
            </>
          )}
        </span>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-secondary">
          {post.author.headline && (
            <span className="truncate">{post.author.headline}</span>
          )}
          {post.author.headline && <span aria-hidden="true">·</span>}
          {post.chapter && (
            <>
              <Link
                href={`/chapters/${post.chapter.slug}`}
                className="hover:underline"
              >
                {post.chapter.name}
              </Link>
              <span aria-hidden="true">·</span>
            </>
          )}
          <Link href={postHref(post)} className="hover:underline">
            <TimeAgo iso={post.createdAt} />
          </Link>
          {articleDetail && (
            <span>
              <span aria-hidden="true">· </span>
              {articleDetail.readingMinutes} min read
            </span>
          )}
          {post.editedAt && (
            <span title="Edited">
              <span aria-hidden="true">· </span>Edited
            </span>
          )}
        </p>
      </div>
      <PostTypeChip type={post.type} className="mt-0.5" />
      <Menu label={t("More options for {subject}", { subject })} items={menu} />
    </header>
  );

  // The post as shown beside its photos in the full-screen viewer (Facebook-style): who posted it,
  // the whole text, the counts and the main actions, sharing this card's reaction state.
  const photoPanel = (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <Link href={authorHref(post)} tabIndex={-1} aria-hidden="true">
          {post.page ? <PageLogo name={post.page.name} src={post.page.logoUrl} size={40} /> : <MemberAvatar member={post.author} />}
        </Link>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <AuthorName member={post.author} href={authorHref(post)} />
            {post.group && (
              <>
                <Icon name="chevron-right" size={14} className="shrink-0 text-secondary" />
                <Link href={groupHref(post.group.slug)} className="truncate text-sm font-medium text-ink hover:underline">
                  <NoTranslate>{post.group.name}</NoTranslate>
                </Link>
              </>
            )}
          </span>
          <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-secondary">
            {post.author.headline && <span className="truncate">{post.author.headline}</span>}
            {post.author.headline && <span aria-hidden="true">·</span>}
            <Link href={postHref(post)} className="hover:underline">
              <TimeAgo iso={post.createdAt} />
            </Link>
          </p>
        </div>
      </div>
      {post.body && (
        <div className="text-sm text-ink">
          <RichText text={post.body} mentions={post.mentions} />
        </div>
      )}
      <PostCounts post={post} total={reactions.total} breakdown={reactions.breakdown ?? post.reactionBreakdown} />
      {!guest && (
        <div className="flex items-center gap-1 border-t border-line pt-2">
          <ReactionButton targetType="post" targetId={post.id} state={reactions} onChange={setReactions} subject={subject} />
          <Link
            href={`${postHref(post)}#${post.type === "question" ? "add-comment" : "comments"}`}
            className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium text-secondary hover:bg-muted hover:text-primary"
          >
            <Icon name="message" size={18} />
            {answerLabel}
          </Link>
          <Link
            href={postHref(post)}
            className="ms-auto flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium text-secondary hover:bg-muted hover:text-primary"
          >
            View post
          </Link>
        </div>
      )}
    </div>
  );

  return (
    <article
      ref={cardRef}
      aria-labelledby={`${id}-author`}
      className={cn(
        "flex w-full flex-col gap-[14px] rounded-card border bg-card p-5 max-sm:px-4",
        moderated ? "border-error/40" : "border-line",
        postTypeAccent[post.type]?.line,
      )}
    >
      {post.pinned && (
        <p className="flex items-center gap-1.5 text-label text-accent-hover">
          <Icon name="pin" size={14} />
          {post.kind === "announcement" ? "Pinned announcement" : "Pinned"}
          {post.author.staff && " · Charter Mission team"}
        </p>
      )}
      {!post.pinned && post.kind === "announcement" && (
        <p className="flex items-center gap-1.5 text-label text-accent-hover">
          <Icon name="flag" size={14} />
          Announcement
        </p>
      )}

      {moderated && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-lg bg-error-light px-3 py-2.5 text-sm text-ink"
        >
          <Icon
            name="eye-off"
            size={18}
            className="mt-0.5 shrink-0 text-error"
          />
          <p>
            {post.moderationState === "removed"
              ? "Removed by moderators"
              : "Hidden by moderators"}{" "}
            — only you can see this post.{" "}
            <Link
              href="/settings/moderation"
              className="font-medium text-primary-light hover:underline"
            >
              See why and how to appeal
            </Link>
          </p>
        </div>
      )}
      {post.groupReview && post.groupReview.state !== "approved" && (
        <div
          role="note"
          className={cn(
            "flex items-start gap-2.5 rounded-lg px-3 py-2.5 text-sm text-ink",
            post.groupReview.state === "pending" ? "bg-info-light" : "bg-error-light",
          )}
        >
          <Icon
            name={post.groupReview.state === "pending" ? "clock" : "eye-off"}
            size={18}
            className={cn("mt-0.5 shrink-0", post.groupReview.state === "pending" ? "text-info" : "text-error")}
          />
          <p>
            {post.groupReview.state === "pending"
              ? post.author.id === viewer.id
                ? t("Waiting for the group’s admins to approve. Only you and they can see this post until then.")
                : t("Waiting for approval in this group.")
              : post.author.id === viewer.id
                ? t("The group’s admins didn’t approve this post. Only you can see it.")
                : t("Declined by the group’s admins.")}
            {post.groupReview.note ? (
              <span className="mt-1 block text-secondary">
                {t("Note from the group’s admins: “{note}”", { note: post.groupReview.note })}
              </span>
            ) : null}
          </p>
        </div>
      )}
      {post.status === "in_review" && !post.groupReview && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-lg bg-info-light px-3 py-2.5 text-sm text-ink"
        >
          <Icon name="clock" size={18} className="mt-0.5 shrink-0 text-info" />
          <p>
            {post.chapter
              ? t(
                  "Waiting for approval by the {chapter} team. Only you can see this post until then.",
                  { chapter: post.chapter.name },
                )
              : t(
                  "Waiting for approval. Only you can see this post until then.",
                )}
            {post.chapterReview?.note ? (
              <span className="mt-1 block text-secondary">
                {t("Note from the team: “{note}”", {
                  note: post.chapterReview.note,
                })}
              </span>
            ) : null}
          </p>
        </div>
      )}
      {post.status === "declined" && !post.groupReview && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-lg bg-error-light px-3 py-2.5 text-sm text-ink"
        >
          <Icon
            name="eye-off"
            size={18}
            className="mt-0.5 shrink-0 text-error"
          />
          <p>
            {post.contentReview?.state === "declined"
              ? t("The Charter Mission team didn’t approve this post. Only you can see it.")
              : post.chapter
              ? t(
                  "The {chapter} team didn’t approve this post for the chapter. Only you can see it.",
                  { chapter: post.chapter.name },
                )
              : t("This post wasn’t approved. Only you can see it.")}
            {post.contentReview?.note ? (
              <span className="mt-1 block text-secondary">
                {t("Note from the team: “{note}”", {
                  note: post.contentReview.note,
                })}
              </span>
            ) : null}
            {post.chapterReview?.note ? (
              <span className="mt-1 block text-secondary">
                {t("Note from the team: “{note}”", {
                  note: post.chapterReview.note,
                })}
              </span>
            ) : null}
          </p>
        </div>
      )}
      {post.status === "awaiting_approval" && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-lg bg-info-light px-3 py-2.5 text-sm text-ink"
        >
          <Icon name="clock" size={18} className="mt-0.5 shrink-0 text-info" />
          <p>
            <span className="font-medium">Waiting for approval.</span> The
            Charter Mission team checks posts written with Claude first. Only
            you can see this post until then.
          </p>
        </div>
      )}
      {post.status === "pending_media" && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-lg bg-info-light px-3 py-2.5 text-sm text-ink"
        >
          <Icon name="shield" size={18} className="mt-0.5 shrink-0 text-info" />
          <p>
            Your attachments are being scanned. Others will see this post once
            the scan finishes.
          </p>
        </div>
      )}

      {articleDetail ? (
        <>
          <ArticleCover
            article={articleDetail}
            className="aspect-[2/1] max-h-[400px] rounded-[10px]"
          />
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-1.5 text-label text-accent-hover">
              <Icon name="book" size={14} />
              Article
            </p>
            {!editing && (
              <>
                <h1
                  dir="auto"
                  className="bidi-auto text-h1 text-ink max-sm:text-h2"
                >
                  {articleDetail.title}
                </h1>
                {articleDetail.subtitle && (
                  <p className="text-h3 font-normal text-body max-sm:text-md">
                    {articleDetail.subtitle}
                  </p>
                )}
              </>
            )}
          </div>
          {header}
          <div className="h-px w-full bg-line" />
          {editing ? (
            <PostEditForm
              post={post}
              onSaved={saved}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <Markdown
              text={post.body}
              mentions={post.mentions}
              className="text-[16px] leading-7"
            />
          )}
        </>
      ) : (
        <>
          {header}

          {post.initiative && (
            <p className="-mt-1 flex items-center gap-1.5 text-xs text-secondary">
              <Icon name="lightbulb" size={14} />
              <span>
                Update on{" "}
                <Link href={`/initiatives/${post.initiative.slug}`} className="font-medium text-primary-light hover:underline">
                  {post.initiative.title}
                </Link>
              </span>
            </p>
          )}
          {post.isOpportunityShare && (
            <p className="-mt-1 flex items-center gap-1.5 text-xs text-secondary">
              <Icon name="briefcase" size={14} />
              {postedOwnOpportunity(post) ? "Posted an opportunity" : "Shared an opportunity"}
            </p>
          )}
          {post.isRepost && !post.body && !editing && (
            <p className="-mt-1 flex items-center gap-1.5 text-xs text-secondary">
              <Icon name="repeat" size={14} />
              Reposted
            </p>
          )}

          {post.question && !editing && (
            <QuestionLabel question={post.question} />
          )}
          {post.celebration && !editing && (
            <CelebrationBand
              celebration={post.celebration}
              aboutPage={post.aboutPage}
              headingLevel={detail ? 2 : 3}
            />
          )}
          {post.request && !editing && (
            <RequestBlock
              post={post}
              viewerId={viewer.id}
              detail={detail}
              onUpdated={update}
            />
          )}

          {editing ? (
            <PostEditForm
              post={post}
              onSaved={saved}
              onCancel={() => setEditing(false)}
            />
          ) : post.article ? (
            <ArticlePreview post={post} />
          ) : (
            post.body && (
              <div
                className={cn(
                  "w-full",
                  post.type === "question"
                    ? "text-h3 text-ink"
                    : "text-md text-ink",
                )}
              >
                <RichText text={bodyText} mentions={post.mentions} />
                {long && (
                  <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    className="mt-1 rounded-sm text-sm font-medium text-secondary hover:text-primary hover:underline"
                  >
                    See more
                    <span className="sr-only">
                      {" "}
                      <T vars={{ subject }}>{"of {subject}"}</T>
                    </span>
                  </button>
                )}
              </div>
            )
          )}

          {post.attachments.length > 0 && !post.article && (
            // Photos run edge to edge across the card (its padding is p-5, px-4 on small screens).
            <PostAttachments
              attachments={post.attachments}
              layout={post.mediaLayout}
              bleedClassName="-mx-5 max-sm:-mx-4"
              panel={photoPanel}
            />
          )}
          {post.poll && (
            <PostPoll postId={post.id} poll={post.poll} onUpdated={update} />
          )}
          {post.linkPreview &&
          !post.isRepost &&
          !post.article &&
          post.attachments.length === 0 &&
          post.linkPreview.embed ? (
            <VideoEmbedPlayer
              preview={post.linkPreview}
              embed={post.linkPreview.embed}
            />
          ) : (
            post.linkPreview &&
            !post.isRepost &&
            !post.article && <LinkPreviewCard preview={post.linkPreview} />
          )}
          {post.isEventShare && <SharedEventCard event={post.event} />}
          {post.isOpportunityShare && <OpportunityShareCard opportunity={post.opportunity} />}
          {post.isRepost && <RepostEmbed original={post.repostOf} />}
          {post.question && !editing && (
            <QuestionFooterNote post={post} detail={detail} />
          )}
        </>
      )}

      <PostCounts
        post={post}
        total={reactions.total}
        breakdown={reactions.breakdown ?? post.reactionBreakdown}
      />

      <div className="h-px w-full bg-line" />

      {guest ? (
        <footer className="flex w-full flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-secondary">
            Sign in to react, comment or repost.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openShare(postShare(post, subject))}
              className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium text-secondary hover:bg-muted hover:text-primary"
            >
              <Icon name="share" size={18} />
              <span className="max-sm:sr-only">Share</span>
            </button>
            <Link
              href={`/signin?next=${encodeURIComponent(postHref(post))}`}
              className={buttonClasses({ variant: "secondary", size: "small" })}
            >
              Sign in
            </Link>
            <Link href="/signup" className={buttonClasses({ size: "small" })}>
              Join Charter Mission
            </Link>
          </div>
        </footer>
      ) : (
        <footer className="flex w-full flex-wrap items-center justify-between gap-y-1">
          <ReactionButton
            targetType="post"
            targetId={post.id}
            state={reactions}
            onChange={setReactions}
            subject={subject}
            primary={
              post.celebration
                ? {
                    kind: "support",
                    label: "Congratulate",
                    activeLabel: "Congratulated",
                    icon: "flame",
                  }
                : undefined
            }
            onReacted={
              post.celebration
                ? (kind) =>
                    kind === "support" &&
                    confetti(
                      cardRef.current?.querySelector("[data-milestone-banner]"),
                    )
                : undefined
            }
          />
          {detail ? (
            <a
              href="#add-comment"
              className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium text-secondary hover:bg-muted hover:text-primary"
            >
              <Icon name="message" size={18} />
              <span className="max-sm:sr-only">{answerLabel}</span>
            </a>
          ) : (
            <Link
              href={`${postHref(post)}#${post.type === "question" ? "add-comment" : "comments"}`}
              className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium text-secondary hover:bg-muted hover:text-primary"
            >
              <Icon name="message" size={18} />
              <span className="max-sm:sr-only">{answerLabel}</span>
              <span className="sr-only">
                {" "}
                {post.type === "question" ? "the question in" : "on"} {subject}
              </span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => setModal("repost")}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium hover:bg-muted hover:text-primary",
              post.viewer.reposted ? "text-success" : "text-secondary",
            )}
          >
            <Icon name="repeat" size={18} />
            <span className="max-sm:sr-only">
              {post.viewer.reposted ? "Reposted" : "Repost"}
            </span>
            <span className="sr-only"> {subject}</span>
          </button>
          <button
            type="button"
            aria-pressed={bookmarked}
            onClick={toggleBookmark}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium hover:bg-muted hover:text-primary",
              bookmarked ? "text-primary" : "text-secondary",
            )}
          >
            <span ref={bookmarkIconRef} className="flex">
              <Icon
                name="bookmark"
                size={18}
                fill={bookmarked ? "currentColor" : "none"}
                className="transition-[fill] duration-200"
              />
            </span>
            <span className="max-sm:sr-only">
              {bookmarked ? "Saved" : "Save"}
            </span>
            <span className="sr-only"> {subject}</span>
          </button>
          <button
            type="button"
            onClick={() => openShare(postShare(post, subject))}
            className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm font-medium text-secondary hover:bg-muted hover:text-primary"
          >
            <Icon name="share" size={18} />
            <span className="max-sm:sr-only">Share</span>
            <span className="sr-only">
              {" "}
              <T vars={{ subject }}>{"link to {subject}"}</T>
            </span>
          </button>
        </footer>
      )}

      {modal === "report" && (
        <ReportDialog
          targetType="post"
          targetId={post.id}
          subject={subject}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "repost" && (
        <RepostDialog
          post={post}
          onClose={() => setModal(null)}
          onReposted={() =>
            setPost((current) => ({
              ...current,
              viewer: { ...current.viewer, reposted: true },
              counts: {
                ...current.counts,
                reposts: current.counts.reposts + 1,
              },
            }))
          }
        />
      )}
      {modal === "delete" && (
        <ConfirmDialog
          title="Delete this post?"
          confirmLabel="Delete"
          danger
          onClose={() => setModal(null)}
          onConfirm={async () => {
            await api(`/posts/${post.id}`, { method: "DELETE" });
            removed("Post deleted");
          }}
        >
          It will be removed from feeds, topics and bookmarks. Comments on it
          are removed too. This can’t be undone.
        </ConfirmDialog>
      )}
      {modal === "mute" && (
        <ConfirmDialog
          title={t("Mute {name}?", { name: post.author.name })}
          confirmLabel="Mute"
          onClose={() => setModal(null)}
          onConfirm={async () => {
            await api("/mutes", {
              method: "POST",
              body: { targetType: "member", targetId: post.author.id },
            });
            removed(
              t("{name} is muted. Their posts won’t appear in your feed.", {
                name: post.author.name,
              }),
              "author",
            );
          }}
        >
          Their posts won’t appear in your feed. They won’t be told, and you
          stay connected. Unmute any time from their profile.
        </ConfirmDialog>
      )}
      {modal === "block" && (
        <ConfirmDialog
          title={t("Block {name}?", { name: post.author.name })}
          confirmLabel="Block"
          danger
          onClose={() => setModal(null)}
          onConfirm={async () => {
            await api(`/blocks/${post.author.id}`, { method: "POST" });
            removed(
              t(
                "{name} is blocked. You can unblock them in Settings → Blocked & muted.",
                { name: post.author.name },
              ),
              "author",
            );
          }}
        >
          You won’t see each other’s posts or profiles, and any connection or
          follow between you is removed. They aren’t told. <UnblockHint />
        </ConfirmDialog>
      )}
    </article>
  );
}
