import { z } from "zod";
import { MemberRef } from "./common.js";

/* Notifications and preferences (spec 4.13 NTF). */

export const NotificationType = z.enum([
  "mention",
  "comment_on_post",
  "reply_to_comment",
  "reaction",
  "repost",
  "follow",
  "connection_request",
  "connection_accepted",
  "trending_followed_topic",
  "report_outcome",
  "moderation_action",
  "appeal_outcome",
  "upload_rejected",
  "answer_accepted",
  "help_offered",
  "scheduled_post_published",
  "scheduled_post_failed",
  "welcome",
  "security",
  /* Events (spec 4.9). Icons: calendar unless noted. Transactional ("always") unless noted. */
  /** You have a seat; email has the .ics link. */
  "event_registration_confirmed",
  /** The event was full; you are number N on the waitlist. Icon clock. */
  "event_waitlisted",
  /** A seat opened and you now hold it (in-app + email). Icon check. */
  "event_waitlist_promoted",
  /** 24 h / 1 h before start (category events, respects preferences). Icon clock. */
  "event_reminder",
  /** Called off by the host or staff, with the reason (in-app + email). Icon alert. */
  "event_cancelled",
  /** Time, venue or online access changed (category events). */
  "event_updated",
  /** Review outcomes for the host. approved: icon check; changes requested: lightbulb; rejected: alert. */
  "event_review_approved",
  "event_review_changes_requested",
  "event_review_rejected",
  /* Learning (spec 4.10) */
  /** To admins with course.curate: a Charter Center course link failed its checks. Icon alert. */
  "course_link_broken",
  /* Opportunities */
  /** To the poster: someone applied. Icon briefcase. */
  "opportunity_application_received",
  /** To the applicant: the poster shortlisted, accepted or declined them. Icon briefcase. */
  "opportunity_application_updated",
  /* Pages and verification. Always sent (they answer something the member asked for). */
  /** Your page passed review and is live. Icon check. */
  "page_approved",
  /** Your page was not approved, or was suspended, with the reason. Icon alert. */
  "page_rejected",
  /** You were made an admin of a page. Icon users. */
  "page_admin_added",
  /** Your (or your page's) verification request was approved. Icon check. */
  "verification_approved",
  /** Your (or your page's) verification request was declined, with the reason. Icon alert. */
  "verification_declined",
  /* Chapters. Always sent (they are about the member's own post or membership). */
  /** Your post was approved for, declined by, held by or removed from a chapter. Icon check or alert. */
  "chapter_post_reviewed",
  /** To a chapter's team: a post is waiting for approval. Icon shield. */
  "chapter_post_pending",
  /** You were barred from a chapter. Icon alert. */
  "chapter_ban",
  /** A member sent you a private message (at most one notice per conversation per day). Icon avatar. */
  "message_received",
  /** Someone joined Charter Mission through your invitation. Icon avatar. */
  "invite_joined",
  /* Initiatives (category opportunities) */
  /** To an initiative's organisers: someone asked to join. Icon users. */
  "initiative_join_requested",
  /** To the member: their request to join was accepted (icon check) or declined (icon alert). */
  "initiative_join_decided",
  /* Consultations and pages (always sent: they are about the member's own booking or page) */
  /** To the host (the member, or every admin of the page): someone booked a consultation. Icon calendar. */
  "booking_received",
  /** To the other side: a consultation was cancelled, with the reason. Icon alert. */
  "booking_cancelled",
  /** 24 h / 1 h before a consultation, to both sides. Icon clock. */
  "booking_reminder",
  /** To a page's admins: a member sent an enquiry. Icon message. */
  "page_enquiry",
  /* Exams (always sent: about the member's own certificate) */
  /**
   * Confirm the name on your certificate: asked after passing or by an admin, the 3-day reminder, and
   * when a name they asked for was declined (with the reason). Icon alert.
   */
  "exam_certificate_name",
  /* Content calendar (always sent: about the member's own post) */
  /** The Charter Mission team held, released, rescheduled, cancelled, approved or declined a post written with Claude. Icon clock, check or alert. */
  "content_review",
  /* Groups (category "groups" unless noted). href: /groups/{slug} or the post. Icon users unless noted. */
  /** Someone invited you to a group (accept or ignore from the group page). */
  "group_invitation",
  /** To a group's moderators and up: people asked to join (grouped per group). */
  "group_join_request",
  /** Your request to join was approved (always sent). Icon check. */
  "group_request_approved",
  /** To a group's moderators and up: a member's post waits for approval (grouped per group). Icon clock. */
  "group_post_pending",
  /** Your post in a group was approved, declined or removed, with the note (always sent). Icon check or alert. */
  "group_post_review",
  /** You were made an admin or moderator, or became the owner (always sent). Icon shield. */
  "group_role_changed",
  /** To a group's admins: staff suspended, restored or deleted the group, with the reason (always sent). Icon alert. */
  "group_status",
  /* From Charter Mission */
  /** A bulk message from Charter Mission (segments: the subject in bold); href is its link or the official conversation. Icon megaphone if available, else alert. */
  "announcement",
  /* LinkedIn-style depth: profile views, messages, post performance and your network */
  /**
   * Who viewed your profile: at most one a day, grouped ("Amara Okafor and 3 others viewed your profile"). Viewers in
   * private mode are never named: they only add to the count. href /profile-views. Icon eye. Category profile.
   */
  "profile_viewed",
  /** Someone replied to one of your messages (sent at once, never batched). href: the thread at the reply. Icon avatar. */
  "message_reply",
  /** Someone reacted to your message (grouped per conversation per day; in-app only by default). Icon avatar. */
  "message_reaction",
  /** Your post reached an impressions or reactions milestone (each once per post). href: the post's analytics. Icon chart. */
  "post_milestone",
  /** Your post is doing better than your usual in its first 48 hours (once per post). Icon trending. */
  "post_trending",
  /** You reached a followers milestone (10, 50, 100, 500, 1,000…). Icon users. */
  "follower_milestone",
  /** A connection shared their first post in 30 days (at most 3 a day, in-app only). Icon avatar. */
  "connection_post",
  /** Someone commented on a post you commented on (grouped per post per day). Icon message. */
  "comment_on_followed_post",
  /* Statuses and competition (CM-MP-002). Always sent: about the member's own standing. href /competition. */
  /** Monthly results are published: your rank and tier for the month. Icon trending. */
  "competition_results",
  /** You were awarded a status (Top Voice, Member of the Month, Top 10 …). Icon check. */
  "competition_status",
  /** Your appeal against a points reversal was decided (upheld: points restored). Icon check or alert. */
  "points_appeal_decided",
  /** You are in last week's Top N but not yet verified: apply in Settings → Verification. Icon shield. */
  "competition_verify_invite",
]);
export type NotificationType = z.infer<typeof NotificationType>;

/** Preference categories. "security", "account" and transactional event messages are always on. */
export const NotificationCategory = z.enum([
  "mentions_replies",
  "comments",
  "reactions",
  "connections",
  "follows",
  "trending",
  "moderation",
  /** Event reminders and changes to events you registered for (confirmations and cancellations are always sent). */
  "events",
  /** Applications to your listings and decisions on them; join requests for initiatives and answers to yours. */
  "opportunities",
  "digest",
  /** Invitations, join requests and posts waiting in groups you run. */
  "groups",
  /**
   * Messages from Charter Mission sent to many members from the admin. Members can turn the email off
   * (also with the one-click unsubscribe link in every such email); important service notices still arrive.
   */
  "announcements",
  /** Who viewed your profile (in-app on; email and push off by default). */
  "profile",
  /** Milestones on your posts and posts doing better than usual (in-app on; email and push off by default). */
  "post_performance",
]);
export type NotificationCategory = z.infer<typeof NotificationCategory>;

export const NotificationChannel = z.enum(["in_app", "email", "push"]);
export type NotificationChannel = z.infer<typeof NotificationChannel>;

export const NotificationView = z.object({
  id: z.string().uuid(),
  type: NotificationType,
  /** Most recent actors first; "Amina and 4 others" uses actors[0] + actorCount - 1. */
  actors: z.array(MemberRef),
  actorCount: z.number().int(),
  /**
   * Text split into segments so names and objects can be bold without HTML.
   * e.g. [{text:"Amara Okafor", strong:true},{text:" mentioned you in a post about "},{text:"#AfCFTA", strong:true}]
   */
  segments: z.array(
    z.object({
      text: z.string(),
      strong: z.boolean().default(false),
      /** A moment in time (ISO). The app shows it as a date and time in the reader's language and zone; `text` is the fallback. */
      at: z.string().optional(),
    }),
  ),
  /** Web path to open, e.g. /posts/{id}#comment-{id}. */
  href: z.string(),
  icon: z.enum(["avatar", "trending", "briefcase", "calendar", "lightbulb", "shield", "users", "flag", "alert", "check", "clock", "eye", "message", "chart"]),
  createdAt: z.string(),
  read: z.boolean(),
});
export type NotificationView = z.infer<typeof NotificationView>;

/**
 * GET /notifications?filter=&cursor= — LinkedIn-style tabs. my_posts: reactions, comments, reposts and milestones on
 * your posts; mentions: mentions and replies to your comments; messages: messages, replies and reactions to them;
 * network: connections, follows, profile views and posts from connections.
 */
export const NotificationFilter = z.enum(["all", "unread", "my_posts", "mentions", "messages", "network"]);
export type NotificationFilter = z.infer<typeof NotificationFilter>;

/** The notification types each filter shows ("all" and "unread" show every type). */
export const NOTIFICATION_FILTER_TYPES: Record<Exclude<NotificationFilter, "all" | "unread">, readonly NotificationType[]> = {
  my_posts: ["reaction", "comment_on_post", "repost", "post_milestone", "post_trending", "help_offered", "scheduled_post_published"],
  mentions: ["mention", "reply_to_comment"],
  messages: ["message_received", "message_reply", "message_reaction"],
  network: ["follow", "follower_milestone", "connection_request", "connection_accepted", "invite_joined", "profile_viewed", "connection_post"],
};

export const NotificationsQuery = z.object({
  filter: NotificationFilter.default("all"),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type NotificationsQuery = z.infer<typeof NotificationsQuery>;

/** POST /notifications/read — mark some or all as read. */
export const MarkReadInput = z.object({ ids: z.array(z.string().uuid()).max(100).optional(), all: z.boolean().optional() });
export type MarkReadInput = z.infer<typeof MarkReadInput>;

export const UnreadCount = z.object({ unread: z.number().int() });
export type UnreadCount = z.infer<typeof UnreadCount>;

export const NotificationPreference = z.object({
  category: NotificationCategory,
  channel: NotificationChannel,
  enabled: z.boolean(),
});
export type NotificationPreference = z.infer<typeof NotificationPreference>;

/** GET/PUT /me/notification-preferences */
export const NotificationPreferences = z.object({ preferences: z.array(NotificationPreference) });
export type NotificationPreferences = z.infer<typeof NotificationPreferences>;
