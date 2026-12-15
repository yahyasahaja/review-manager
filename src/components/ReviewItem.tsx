import { useState } from "react";
import { Review, updateReviewStatus, markAsReviewed, markAsApproved, markReviewAsUpdated, updateReviewAssignees, updateReviewTitle } from "@/lib/db";
import { GlassCard } from "./ui/GlassCard";
import { GlassButton } from "./ui/GlassButton";
import { GlassInput } from "./ui/GlassInput";
import { useAuth } from "@/context/AuthContext";
import { CheckCircleIcon, TrashIcon, BellIcon, ArrowPathIcon, ChevronDownIcon, ChevronUpIcon, PencilIcon, XMarkIcon, CheckIcon, HandThumbUpIcon, ClipboardDocumentCheckIcon, LinkIcon } from "@heroicons/react/24/outline";
import { sendGoogleChatNotification, formatMentions } from "@/lib/googleChat";
import { getRoomUrl, formatRelativeTime, formatTimeSince, formatExactDateTime } from "@/lib/utils";

interface ReviewItemProps {
  review: Review;
  isOwner: boolean;
  userEmail: string;
  webhookUrl?: string;
  allowedUsers?: { email: string; googleChatUserId?: string }[];
  isInRoom: boolean; // Whether user is in the room (can delete)
  showUpdatedTime?: boolean; // If true, show time since last update instead of creation
  defaultActionsExpanded?: boolean; // Open with the action buttons visible (chat link to a single review)
}

export function ReviewItem({ review, isOwner, userEmail, webhookUrl, allowedUsers = [], isInRoom, showUpdatedTime = false, defaultActionsExpanded = false }: ReviewItemProps) {
  const { user, getAccessToken } = useAuth();
  const [isExpanded, setIsExpanded] = useState(false);
  const [isActionsExpanded, setIsActionsExpanded] = useState(defaultActionsExpanded);
  const [isEditingReviewers, setIsEditingReviewers] = useState(false);
  const [selectedReviewers, setSelectedReviewers] = useState<Set<string>>(new Set());
  const [reviewerSearchFilter, setReviewerSearchFilter] = useState("");
  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [isLoading, setIsLoading] = useState({
    markDone: false,
    markUpdated: false,
    ping: false,
    markReviewed: false,
    delete: false,
    updateReviewers: false,
    approve: false,
  });

  // Get list of reviewers (assignees who marked as reviewed)
  const reviewers = review.assignees.filter(a => a.status === 'reviewed');
  const hasReviewers = reviewers.length > 0;

  const handleMarkDone = async () => {
    if (isLoading.markDone) return; // Idempotent check
    if (!confirm("Mark this review as done?")) return;

    setIsLoading(prev => ({ ...prev, markDone: true }));
    try {
      // Get reviewers info BEFORE updating status (to avoid stale data)
      const reviewers = review.assignees.filter(a => a.status === 'reviewed');

      await updateReviewStatus(review.id, "done");

      // Send notification after status update (same pattern as handleApprove)
      if (webhookUrl) {
        const accessToken = await getAccessToken();
        const roomUrl = getRoomUrl(review.roomId, review.id);

        // Format owner mention
        const ownerMention = await formatMentions([review.createdBy], allowedUsers, webhookUrl, accessToken);

        // Format reviewers mentions
        let reviewersMention = '';
        if (reviewers.length > 0) {
          const reviewerMentions = await formatMentions(reviewers.map(r => r.email), allowedUsers, webhookUrl, accessToken);
          reviewersMention = `\n👥 *Reviewers:* ${reviewerMentions} (${reviewers.length} reviewed)`;
        }

        let notificationMessage = `✅ *Review Done:* _${review.title}_\n*ID:* \`${review.id}\`\n🔗 ${review.link}\n👤 *Owner:* ${ownerMention}${reviewersMention}\n`;
        notificationMessage += `\n📋 View in Review Queue: ${roomUrl}`;

        await sendGoogleChatNotification(webhookUrl, notificationMessage, review.id);
      }
    } catch (error) {
      console.error("Error marking review as done:", error);
      alert("Error marking review as done: " + (error instanceof Error ? error.message : "Unknown error"));
    } finally {
      setIsLoading(prev => ({ ...prev, markDone: false }));
    }
  };

  const handleDelete = async () => {
    if (isLoading.delete) return; // Idempotent check
    if (!confirm("Delete this review?")) return;

    setIsLoading(prev => ({ ...prev, delete: true }));
    try {
      await updateReviewStatus(review.id, "deleted");

      // Send notification
      if (webhookUrl) {
        const accessToken = await getAccessToken();
        const roomUrl = getRoomUrl(review.roomId, review.id);

        // Format owner mention
        const ownerMention = await formatMentions([review.createdBy], allowedUsers, webhookUrl, accessToken);

        // Get reviewers who reviewed
        const reviewers = review.assignees.filter(a => a.status === 'reviewed');

        // Format reviewers mentions
        let reviewersMention = '';
        if (reviewers.length > 0) {
          const reviewerMentions = await formatMentions(reviewers.map(r => r.email), allowedUsers, webhookUrl, accessToken);
          reviewersMention = `\n👥 *Reviewers:* ${reviewerMentions} (${reviewers.length} reviewed)`;
        }

        let notificationMessage = `🗑️ *Review Deleted:* _${review.title}_\n*ID:* \`${review.id}\`\n🔗 ${review.link}\n👤 *Owner:* ${ownerMention}${reviewersMention}\n`;
        notificationMessage += `\n📋 View in Review Queue: ${roomUrl}`;

        await sendGoogleChatNotification(webhookUrl, notificationMessage, review.id);
      }
    } catch (error) {
      console.error("Error deleting review:", error);
      alert("Error deleting review: " + (error instanceof Error ? error.message : "Unknown error"));
    } finally {
      setIsLoading(prev => ({ ...prev, delete: false }));
    }
  };

  const handleMarkUpdated = async () => {
    if (isLoading.markUpdated) return; // Idempotent check
    if (!hasReviewers) {
      alert("At least one person must mark this review as reviewed before you can mark it as updated.");
      return;
    }

    setIsLoading(prev => ({ ...prev, markUpdated: true }));
    try {
      await markReviewAsUpdated(review.id);

      if (webhookUrl) {
        const accessToken = await getAccessToken();
        const roomUrl = getRoomUrl(review.roomId, review.id);

        // Only reviewers without an approval were reset to pending; approvers keep their verdict
        const reReviewers = reviewers.filter(r => !review.approvedBy?.includes(r.email));

        // Format owner mention
        const ownerMention = await formatMentions([review.createdBy], allowedUsers, webhookUrl, accessToken);

        // Format reviewers mentions
        let reviewersMention = '';
        if (reReviewers.length > 0) {
          const reviewerMentions = await formatMentions(reReviewers.map(r => r.email), allowedUsers, webhookUrl, accessToken);
          reviewersMention = `\n👥 *Reviewers:* ${reviewerMentions} (${reReviewers.length} reviewed)`;
        }

        let notificationMessage = `🔄 *Review Updated:* _${review.title}_\n*ID:* \`${review.id}\`\n🔗 ${review.link}\n👤 *Owner:* ${ownerMention}${reviewersMention}\n`;

        notificationMessage += `\n📋 View in Review Queue: ${roomUrl}`;

        await sendGoogleChatNotification(webhookUrl, notificationMessage, review.id);
      }
    } finally {
      setIsLoading(prev => ({ ...prev, markUpdated: false }));
    }
  };

  const handlePing = async () => {
    if (isLoading.ping) return; // Idempotent check
    if (!webhookUrl) {
      alert("No Google Chat Webhook URL configured for this room.");
      return;
    }

    setIsLoading(prev => ({ ...prev, ping: true }));
    try {
      const accessToken = await getAccessToken();
      const roomUrl = getRoomUrl(review.roomId, review.id);

      // Calculate stuck time information
      const now = new Date();
      const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);

      const stuckInfo: string[] = [];

      // Check if stuck for more than 1 day since last update
      if (review.updatedAt) {
        const updatedAt = review.updatedAt.toDate();
        if (updatedAt <= oneDayAgo) {
          const timeSinceUpdate = formatTimeSince(updatedAt, "since last update");
          stuckInfo.push(`⚠️ *Stuck ${timeSinceUpdate}*`);
        }
      }

      // Check if stuck for more than 3 days since created
      if (review.createdAt) {
        const createdAt = review.createdAt.toDate();
        if (createdAt <= threeDaysAgo) {
          const timeSinceCreated = formatTimeSince(createdAt, "since created");
          stuckInfo.push(`🚨 *Stuck ${timeSinceCreated}*`);
        }
      }

      const stuckInfoText = stuckInfo.length > 0 ? `\n\n${stuckInfo.join('\n')}\n` : '';

      // Get reviewers info
      const reviewers = review.assignees.filter(a => a.status === 'reviewed');
      const pendingReviewers = review.assignees.filter(a => a.status === 'pending');

      // Format owner mention
      const ownerMention = await formatMentions([review.createdBy], allowedUsers, webhookUrl, accessToken);

      // Format reviewers mentions
      let reviewersMention = '';
      if (reviewers.length > 0) {
        const reviewerMentions = await formatMentions(reviewers.map(r => r.email), allowedUsers, webhookUrl, accessToken);
        reviewersMention = `\n👥 *Reviewers:* ${reviewerMentions} (${reviewers.length} reviewed)`;
      }

      // Format pending reviewers mentions
      let pendingMention = '';
      if (pendingReviewers.length > 0) {
        const pendingMentions = await formatMentions(pendingReviewers.map(r => r.email), allowedUsers, webhookUrl, accessToken);
        pendingMention = `\n⏳ *Pending Reviewers:* ${pendingMentions} (${pendingReviewers.length})`;
      }

      let notificationMessage = `🔔 *Ping:* _${review.title}_\n*ID:* \`${review.id}\`\n🔗 ${review.link}\n👤 *Owner:* ${ownerMention}${reviewersMention}${pendingMention}${stuckInfoText}`;

      notificationMessage += `\n📋 View in Review Queue: ${roomUrl}`;

      await sendGoogleChatNotification(webhookUrl, notificationMessage, review.id);
      alert("Ping sent to Google Chat!");
    } finally {
      setIsLoading(prev => ({ ...prev, ping: false }));
    }
  };

  const handleMarkReviewed = async () => {
    if (isLoading.markReviewed) return; // Idempotent check
    if (!user?.email) return;

    setIsLoading(prev => ({ ...prev, markReviewed: true }));
    try {
      await markAsReviewed(review.id, user.email);

      // Notify the review creator
      if (webhookUrl && review.createdBy) {
        const accessToken = await getAccessToken();
        const roomUrl = getRoomUrl(review.roomId, review.id);

        // Calculate updated reviewedBy list
        const updatedReviewedBy = review.reviewedBy?.includes(user.email)
          ? review.reviewedBy
          : [...(review.reviewedBy || []), user.email];

        // Format owner mention
        const ownerMention = await formatMentions([review.createdBy], allowedUsers, webhookUrl, accessToken);

        // Format reviewer mention (the person who just reviewed)
        const reviewerMention = await formatMentions([user.email], allowedUsers, webhookUrl, accessToken);

        // Format all reviewed by mentions
        let reviewedByMention = '';
        if (updatedReviewedBy.length > 0) {
          const reviewedByMentions = await formatMentions(updatedReviewedBy, allowedUsers, webhookUrl, accessToken);
          reviewedByMention = `\n✅ *Reviewed by:* ${reviewedByMentions} (${updatedReviewedBy.length})`;
        }

        let notificationMessage = `✅ *Review Marked as Reviewed:* _${review.title}_\n*ID:* \`${review.id}\`\n🔗 ${review.link}\n👤 *Owner:* ${ownerMention}${reviewedByMention}\n`;

        notificationMessage += `\n📋 View in Review Queue: ${roomUrl}`;

        await sendGoogleChatNotification(webhookUrl, notificationMessage, review.id);
      }
    } finally {
      setIsLoading(prev => ({ ...prev, markReviewed: false }));
    }
  };

  const handleApprove = async () => {
    if (isLoading.approve) return; // Idempotent check
    if (!user?.email) return;

    setIsLoading(prev => ({ ...prev, approve: true }));
    try {
      // Mark the reviewer as reviewed (keep them in the assignees list)
      await markAsReviewed(review.id, user.email);
      // Also mark as approved
      await markAsApproved(review.id, user.email);

      // Calculate updated assignees after marking as reviewed
      const updatedAssignees = review.assignees.map(a =>
        a.email === user.email ? { ...a, status: "reviewed" as const } : a
      );

      // Calculate updated approvedBy list
      const updatedApprovedBy = review.approvedBy?.includes(user.email)
        ? review.approvedBy
        : [...(review.approvedBy || []), user.email];

      // Done only when every reviewer approved: "Reviewed" also sets status "reviewed"
      // (it means "left comments"), so the status alone can't decide this
      const allReviewersReviewed = updatedAssignees.length > 0 &&
        updatedAssignees.every(a => updatedApprovedBy.includes(a.email));

      // If all reviewers reviewed, mark as done
      if (allReviewersReviewed) {
        await updateReviewStatus(review.id, "done");
      }

      // Send notification
      if (webhookUrl) {
        const accessToken = await getAccessToken();
        const roomUrl = getRoomUrl(review.roomId, review.id);

        // Format owner mention
        const ownerMention = await formatMentions([review.createdBy], allowedUsers, webhookUrl, accessToken);

        // Format approver mention
        const approverMention = await formatMentions([user.email], allowedUsers, webhookUrl, accessToken);

        // Format all approved by mentions
        let approvedByMention = '';
        if (updatedApprovedBy.length > 0) {
          const approvedByMentions = await formatMentions(updatedApprovedBy, allowedUsers, webhookUrl, accessToken);
          approvedByMention = `\n👍 *Approved by:* ${approvedByMentions} (${updatedApprovedBy.length})`;
        }

        // Format all reviewed by mentions
        const updatedReviewedBy = review.reviewedBy?.includes(user.email)
          ? review.reviewedBy
          : [...(review.reviewedBy || []), user.email];
        let reviewedByMention = '';
        if (updatedReviewedBy.length > 0) {
          const reviewedByMentions = await formatMentions(updatedReviewedBy, allowedUsers, webhookUrl, accessToken);
          reviewedByMention = `\n✅ *Reviewed by:* ${reviewedByMentions} (${updatedReviewedBy.length})`;
        }

        let notificationMessage = `👍 *Review Approved:* _${review.title}_\n*ID:* \`${review.id}\`\n🔗 ${review.link}\n👤 *Owner:* ${ownerMention}${approvedByMention}${reviewedByMention}\n`;

        if (allReviewersReviewed) {
          notificationMessage += `\n✅ *All reviewers approved - Review marked as Done*\n`;
        }

        notificationMessage += `\n📋 View in Review Queue: ${roomUrl}`;

        await sendGoogleChatNotification(webhookUrl, notificationMessage, review.id);
      }

      // If marked as done, also send the done notification
      if (allReviewersReviewed && webhookUrl) {
        const accessToken = await getAccessToken();
        const roomUrl = getRoomUrl(review.roomId, review.id);
        const ownerMention = await formatMentions([review.createdBy], allowedUsers, webhookUrl, accessToken);

        // Get all reviewers who reviewed
        const reviewers = updatedAssignees.filter(a => a.status === 'reviewed');
        let reviewersMention = '';
        if (reviewers.length > 0) {
          const reviewerMentions = await formatMentions(reviewers.map(r => r.email), allowedUsers, webhookUrl, accessToken);
          reviewersMention = `\n👥 *Reviewers:* ${reviewerMentions} (${reviewers.length} reviewed)`;
        }

        // Format approved by
        const updatedApprovedBy = review.approvedBy?.includes(user.email)
          ? review.approvedBy
          : [...(review.approvedBy || []), user.email];
        let approvedByMention = '';
        if (updatedApprovedBy.length > 0) {
          const approvedByMentions = await formatMentions(updatedApprovedBy, allowedUsers, webhookUrl, accessToken);
          approvedByMention = `\n👍 *Approved by:* ${approvedByMentions} (${updatedApprovedBy.length})`;
        }

        let notificationMessage = `✅ *Review Done:* _${review.title}_\n*ID:* \`${review.id}\`\n🔗 ${review.link}\n👤 *Owner:* ${ownerMention}${reviewersMention}${approvedByMention}\n`;
        notificationMessage += `\n📋 View in Review Queue: ${roomUrl}`;

        await sendGoogleChatNotification(webhookUrl, notificationMessage, review.id);
      }
    } finally {
      setIsLoading(prev => ({ ...prev, approve: false }));
    }
  };

  const handleStartEditReviewers = () => {
    // Initialize selected reviewers with current assignees
    const currentAssignees = new Set(review.assignees.map(a => a.email));
    setSelectedReviewers(currentAssignees);
    setReviewerSearchFilter("");
    setIsEditingReviewers(true);
  };

  const handleCancelEditReviewers = () => {
    setIsEditingReviewers(false);
    setSelectedReviewers(new Set());
    setReviewerSearchFilter("");
  };

  const handleToggleReviewer = (email: string) => {
    const newSelected = new Set(selectedReviewers);
    if (newSelected.has(email)) {
      newSelected.delete(email);
    } else {
      newSelected.add(email);
    }
    setSelectedReviewers(newSelected);
  };

  const handleSaveReviewers = async () => {
    if (isLoading.updateReviewers) return;

    // Build new assignees list - preserve status for existing reviewers, set new ones to pending
    const existingAssigneesMap = new Map(
      review.assignees.map(a => [a.email, a.status])
    );

    const newAssignees = Array.from(selectedReviewers).map(email => ({
      email,
      status: (existingAssigneesMap.get(email) || 'pending') as 'pending' | 'reviewed'
    }));

    // Get lists of reviewers for notification
    const newReviewers = newAssignees.filter(a => a.status === 'reviewed');
    const pendingReviewers = newAssignees.filter(a => a.status === 'pending');
    const addedReviewers = newAssignees.filter(a => !review.assignees.some(existing => existing.email === a.email));
    const removedReviewers = review.assignees.filter(existing => !newAssignees.some(newA => newA.email === existing.email));

    setIsLoading(prev => ({ ...prev, updateReviewers: true }));
    try {
      await updateReviewAssignees(review.id, newAssignees);

      // Send notification if webhook is configured
      if (webhookUrl) {
        const accessToken = await getAccessToken();
        const roomUrl = getRoomUrl(review.roomId, review.id);

        // Format owner mention
        const ownerMention = await formatMentions([review.createdBy], allowedUsers, webhookUrl, accessToken);

        // Build notification message
        let notificationMessage = `📝 *Reviewers Updated:* _${review.title}_\n*ID:* \`${review.id}\`\n🔗 ${review.link}\n👤 *Owner:* ${ownerMention}\n`;

        // Reviewers info with mentions
        if (newReviewers.length > 0) {
          const reviewerMentions = await formatMentions(newReviewers.map(r => r.email), allowedUsers, webhookUrl, accessToken);
          notificationMessage += `👥 *Reviewers:* ${reviewerMentions} (${newReviewers.length} reviewed)\n`;
        }
        if (pendingReviewers.length > 0) {
          const pendingMentions = await formatMentions(pendingReviewers.map(r => r.email), allowedUsers, webhookUrl, accessToken);
          notificationMessage += `⏳ *Pending:* ${pendingMentions} (${pendingReviewers.length})\n`;
        }

        // Changes summary with mentions
        if (addedReviewers.length > 0) {
          const addedMentions = await formatMentions(addedReviewers.map(r => r.email), allowedUsers, webhookUrl, accessToken);
          notificationMessage += `➕ *Added:* ${addedMentions}\n`;
        }
        if (removedReviewers.length > 0) {
          const removedMentions = await formatMentions(removedReviewers.map(r => r.email), allowedUsers, webhookUrl, accessToken);
          notificationMessage += `➖ *Removed:* ${removedMentions}\n`;
        }

        notificationMessage += `\n📋 View in Review Queue: ${roomUrl}`;

        await sendGoogleChatNotification(webhookUrl, notificationMessage, review.id);
      }

      setIsEditingReviewers(false);
      setSelectedReviewers(new Set());
      setReviewerSearchFilter("");
    } catch (error) {
      console.error("Error updating reviewers:", error);
      alert("Error updating reviewers: " + (error instanceof Error ? error.message : "Unknown error"));
    } finally {
      setIsLoading(prev => ({ ...prev, updateReviewers: false }));
    }
  };

  const handleSaveTitle = async () => {
    const title = editingTitle?.trim();
    if (!title || title === review.title) {
      setEditingTitle(null);
      return;
    }
    try {
      await updateReviewTitle(review.id, title);
      setEditingTitle(null);

      // ponytail: webhooks can only create messages, so post the rename into the thread instead of editing the original
      if (webhookUrl) {
        await sendGoogleChatNotification(
          webhookUrl,
          `✏️ *Title Changed:* _${review.title}_ → _${title}_\n*ID:* \`${review.id}\`\n🔗 ${review.link}\n\n📋 View in Review Queue: ${getRoomUrl(review.roomId, review.id)}`,
          review.id
        );
      }
    } catch (error) {
      console.error("Error updating title:", error);
      alert("Error updating title: " + (error instanceof Error ? error.message : "Unknown error"));
    }
  };

  const isAssigned = review.assignees.some(a => a.email === userEmail);
  const myStatus = review.assignees.find(a => a.email === userEmail)?.status;
  const isReviewer = isAssigned && myStatus === 'pending';

  // Check if review is more than 1 day old (based on creation or update time)
  const timeToCheck = showUpdatedTime ? review.updatedAt : review.createdAt;
  const isOldReview = timeToCheck ? (() => {
    const now = new Date();
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    return timeToCheck.toDate() <= oneDayAgo;
  })() : false;

  // Get the time to display
  const displayTime = showUpdatedTime ? review.updatedAt : review.createdAt;

  // Calculate time since last update for detailed display
  const timeSinceUpdate = review.updatedAt ? formatTimeSince(review.updatedAt.toDate(), "since last update") : null;

  const handleCardClick = (e: React.MouseEvent) => {
    // Don't toggle if clicking on the link or action buttons
    const target = e.target as HTMLElement;

    // Only prevent toggle if clicking directly on interactive elements
    if (
      target.closest('a[href]') || // Links
      target.closest('.action-button') || // Action buttons
      (target.tagName === 'BUTTON' && target.closest('button[onClick]')) // Buttons with click handlers
    ) {
      return;
    }

    // Toggle actions (works for both owners and assignees)
    setIsActionsExpanded(prev => !prev);
  };

  // Same ?review=<id> deep link the chat notifications carry
  const handleCopyLink = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const url = getRoomUrl(review.roomId, review.id);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Clipboard API can be unavailable (non-secure context / denied permission)
      const textarea = document.createElement("textarea");
      textarea.value = url;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      if (!ok) {
        alert(`Couldn't copy automatically. Link:\n${url}`);
        return;
      }
    }
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
  };

  return (
    <GlassCard
      // Acknowledged: bg-gradient-to-r is correct Tailwind class, linter suggestion is incorrect
      className={`mb-3 md:mb-4 relative overflow-hidden cursor-pointer select-none transition-all duration-300 ${
        isOldReview
          ? 'border-l-4 border-l-orange-400/60 bg-gradient-to-r from-orange-500/10 via-orange-500/5 to-transparent shadow-lg shadow-orange-500/5 before:absolute before:inset-0 before:bg-gradient-to-r before:from-orange-400/5 before:via-transparent before:to-transparent before:pointer-events-none'
          : ''
      }`}
      onClick={handleCardClick}
    >
      <div className="flex flex-col gap-2 md:gap-3">
        <div className="flex justify-between items-start gap-2">
          <div className="flex-1 min-w-0 pr-2">
            <div className="flex items-start justify-between gap-2 mb-1">
              <div className="flex-1 min-w-0">
                {editingTitle !== null ? (
                  <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <GlassInput
                      autoFocus
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSaveTitle();
                        if (e.key === "Escape") setEditingTitle(null);
                      }}
                      className="text-sm py-1"
                    />
                    <button onClick={handleSaveTitle} className="p-1 text-green-300 hover:text-green-200" title="Save title">
                      <CheckIcon className="w-4 h-4" />
                    </button>
                    <button onClick={() => setEditingTitle(null)} className="p-1 text-white/60 hover:text-white" title="Cancel">
                      <XMarkIcon className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-start gap-1.5">
                    {/* eslint-disable-next-line -- Acknowledged: break-words is correct, not wrap-break-word */}
                    <h3 className="text-base md:text-lg font-bold break-words">{review.title}</h3>
                    {isOwner && (
                      <button
                        onClick={(e) => { e.stopPropagation(); setEditingTitle(review.title); }}
                        className="p-1 mt-0.5 text-white/40 hover:text-white shrink-0"
                        title="Edit title"
                      >
                        <PencilIcon className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-white/40 font-mono">
                  <span>ID: {review.id}</span>
                  <button
                    onClick={handleCopyLink}
                    className={`inline-flex items-center gap-0.5 font-sans px-1 rounded transition-colors ${
                      linkCopied ? 'text-green-300' : 'text-white/40 hover:text-white'
                    }`}
                    title="Copy link to this review"
                  >
                    {linkCopied ? <CheckIcon className="w-3.5 h-3.5" /> : <LinkIcon className="w-3.5 h-3.5" />}
                    <span>{linkCopied ? 'Copied' : 'Copy link'}</span>
                  </button>
                </div>
              </div>
              {displayTime && (
                <span className={`text-xs whitespace-nowrap shrink-0 px-2 py-1 rounded-full backdrop-blur-sm transition-all ${
                  isOldReview
                    ? 'bg-orange-500/20 border border-orange-400/40 text-orange-200 shadow-lg shadow-orange-500/10'
                    : 'text-white/50'
                }`}>
                  {showUpdatedTime && timeSinceUpdate ? timeSinceUpdate : formatRelativeTime(displayTime.toDate())}
                </span>
              )}
            </div>
            <a
              href={review.link}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-300 hover:text-blue-200 text-xs md:text-sm underline break-all"
              onClick={(e) => e.stopPropagation()}
            >
              {review.link}
            </a>

            {/* Owner information */}
            <div className="mt-1.5 md:mt-2">
              <span className="text-xs text-white/50">
                Owner: <span className="text-white/70 font-medium">{review.createdBy.split('@')[0]}</span>
              </span>
            </div>

            {/* Reviewers section */}
            {!isEditingReviewers ? (
              <>
                {/* Assigned Reviewers */}
                <div className="mt-2 md:mt-3">
                  <div className="text-xs text-white/50 mb-1.5">Assigned Reviewers:</div>
                  <div className={`flex flex-wrap gap-1.5 md:gap-2 transition-all duration-300 ${isExpanded ? 'max-h-none' : 'max-h-8 overflow-hidden md:max-h-none'}`}>
                    {review.assignees.length > 0 ? (
                      review.assignees.map((assignee) => {
                        const isApproved = review.approvedBy?.includes(assignee.email) || false;
                        const isReviewed = review.reviewedBy?.includes(assignee.email) || false;

                        let capsuleClass = 'bg-white/10 border-white/20 text-white/70';
                        let icon = null;

                        if (isApproved) {
                          // Approved: green capsule with thumbs up icon
                          capsuleClass = 'bg-green-500/30 border-green-400/50 text-green-100 font-semibold shadow-md shadow-green-500/20 ring-1 ring-green-400/30';
                          icon = <HandThumbUpIcon className="w-4 h-4 inline-block ml-1" />;
                        } else if (isReviewed) {
                          // Reviewed: blue capsule with checklist icon (indicates concerns/comments)
                          capsuleClass = 'bg-blue-500/30 border-blue-400/50 text-blue-100 font-semibold shadow-md shadow-blue-500/20 ring-1 ring-blue-400/30';
                          icon = <ClipboardDocumentCheckIcon className="w-4 h-4 inline-block ml-1" />;
                        }

                        return (
                          <div key={assignee.email} className="flex flex-col items-center gap-0.5">
                            <span
                              className={`text-xs px-2 py-0.5 md:py-1 rounded-full border transition-all flex items-center gap-1 ${capsuleClass}`}
                            >
                              {assignee.email.split('@')[0]}
                              {icon}
                            </span>
                            {isApproved && (
                              <span className="text-[10px] text-white/40 font-normal">approved</span>
                            )}
                            {!isApproved && isReviewed && (
                              <span className="text-[10px] text-white/40 font-normal">reviewed</span>
                            )}
                          </div>
                        );
                      })
                    ) : (
                      <span className="text-xs text-white/40 italic">No reviewers assigned</span>
                    )}
                  </div>
                </div>

                {/* Edit button - show for owners or people in room */}
                {(isOwner || isInRoom) && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleStartEditReviewers();
                    }}
                    className="mt-2 text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1"
                  >
                    <PencilIcon className="w-3 h-3" />
                    Edit Reviewers
                  </button>
                )}
              </>
            ) : (
              <div className="mt-2 md:mt-3 space-y-2">
                <div className="text-xs text-white/70 mb-2">Select Reviewers:</div>
                {/* Search input */}
                <GlassInput
                  type="text"
                  placeholder="Search by name or email..."
                  value={reviewerSearchFilter}
                  onChange={(e) => {
                    e.stopPropagation();
                    setReviewerSearchFilter(e.target.value);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full text-sm"
                />
                <div className="max-h-48 overflow-y-auto space-y-2 p-3 bg-white/5 rounded-xl border border-white/10">
                  {(() => {
                    // Include owner in the list if not already in allowedUsers
                    const ownerInList = allowedUsers.some(u => u.email === review.createdBy);
                    const allSelectableUsers = ownerInList
                      ? allowedUsers
                      : [...allowedUsers, { email: review.createdBy, googleChatUserId: undefined }];

                    // Filter users based on search term
                    const searchTerm = reviewerSearchFilter.toLowerCase().trim();
                    const filteredUsers = searchTerm
                      ? allSelectableUsers.filter(user => {
                          const name = user.email.split('@')[0].toLowerCase();
                          const email = user.email.toLowerCase();
                          return name.includes(searchTerm) || email.includes(searchTerm);
                        })
                      : allSelectableUsers;

                    if (allSelectableUsers.length === 0) {
                      return <div className="text-xs text-white/50 italic">No users available</div>;
                    }

                    if (filteredUsers.length === 0) {
                      return <div className="text-xs text-white/50 italic">No users match "{reviewerSearchFilter}"</div>;
                    }

                    return filteredUsers.map((user) => {
                      const isSelected = selectedReviewers.has(user.email);
                      const existingAssignee = review.assignees.find(a => a.email === user.email);
                      const isReviewed = existingAssignee?.status === 'reviewed';
                      const isOwner = user.email === review.createdBy;

                      return (
                        <label
                          key={user.email}
                          className="flex items-center gap-2 p-2 hover:bg-white/5 rounded-lg cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleToggleReviewer(user.email)}
                            className="w-4 h-4 rounded border-white/20 bg-white/10 text-blue-500 focus:ring-blue-500"
                            onClick={(e) => e.stopPropagation()}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="text-sm text-white">
                              {user.email.split('@')[0]}
                              {isOwner && <span className="text-xs text-blue-400 ml-1">(Owner)</span>}
                            </div>
                            <div className="text-xs text-white/60 truncate">{user.email}</div>
                          </div>
                          {isReviewed && (
                            <span className="text-xs text-green-400">Reviewed</span>
                          )}
                        </label>
                      );
                    });
                  })()}
                </div>
                <div className="flex gap-2">
                  <GlassButton
                    variant="ghost"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCancelEditReviewers();
                    }}
                    className="flex-1 text-xs px-3! py-2!"
                  >
                    <XMarkIcon className="w-3.5 h-3.5 mr-1" />
                    Cancel
                  </GlassButton>
                  <GlassButton
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSaveReviewers();
                    }}
                    isLoading={isLoading.updateReviewers}
                    className="flex-1 text-xs px-3! py-2!"
                  >
                    <CheckIcon className="w-3.5 h-3.5 mr-1" />
                    Save
                  </GlassButton>
                </div>
              </div>
            )}

            {/* Mobile expand/collapse button for assignees */}
            {review.assignees.length > 2 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setIsExpanded(!isExpanded);
                }}
                className="md:hidden mt-1.5 text-xs text-white/50 hover:text-white/80 flex items-center gap-1"
              >
                {isExpanded ? (
                  <>
                    <ChevronUpIcon className="w-3.5 h-3.5" />
                    Show less
                  </>
                ) : (
                  <>
                    <ChevronDownIcon className="w-3.5 h-3.5" />
                    Show all ({review.assignees.length})
                  </>
                )}
              </button>
            )}
          </div>

          {/* Expand/Collapse indicator */}
          {(isOwner || isReviewer || (isAssigned && myStatus === 'reviewed') || isInRoom) && (
            <div className="shrink-0 pt-1 pointer-events-none">
              {isActionsExpanded ? (
                <ChevronUpIcon className="w-4 h-4 md:w-5 md:h-5 text-white/50" />
              ) : (
                <ChevronDownIcon className="w-4 h-4 md:w-5 md:h-5 text-white/50" />
              )}
            </div>
          )}
        </div>

        {/* Actions container - horizontal when expanded */}
        <div className={`flex flex-col gap-2 transition-all duration-300 ease-in-out ${
          isActionsExpanded ? 'max-h-96 opacity-100 mt-2 md:mt-0 translate-y-0' : 'max-h-0 overflow-hidden opacity-0 mt-0 -translate-y-2'
        }`}>
          {/* Created At and Last Updated */}
          <div className="flex flex-col gap-1 text-xs text-white/60">
            {review.createdAt && (
              <div>
                <span className="font-medium">Created At:</span> {formatExactDateTime(review.createdAt.toDate())}
              </div>
            )}
            {review.updatedAt && (
              <div>
                <span className="font-medium">Last Updated:</span> {formatExactDateTime(review.updatedAt.toDate())}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap gap-1.5 md:gap-2">
          {/* Review Owner Actions */}
          {isOwner && (
            <>
              <GlassButton
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  handleMarkDone();
                }}
                isLoading={isLoading.markDone}
                className={`action-button flex items-center gap-1.5 md:gap-2 px-3! py-2! md:px-4! md:py-2.5! transition-all duration-300 ${
                  isActionsExpanded ? 'opacity-100 translate-y-0 delay-75' : 'opacity-0 -translate-y-2'
                }`}
              >
                <CheckCircleIcon className="w-3.5 h-3.5 md:w-4 md:h-4 text-green-400" />
                <span className="text-xs md:text-sm">Done</span>
              </GlassButton>

              {/* Mark as Updated - only if at least 1 person reviewed */}
              {hasReviewers && (
                <GlassButton
                  variant="ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleMarkUpdated();
                  }}
                  isLoading={isLoading.markUpdated}
                  className={`action-button flex items-center gap-1.5 md:gap-2 px-3! py-2! md:px-4! md:py-2.5! transition-all duration-300 ${
                    isActionsExpanded ? 'opacity-100 translate-y-0 delay-100' : 'opacity-0 -translate-y-2'
                  }`}
                  title={`Will notify: ${reviewers.filter(r => !review.approvedBy?.includes(r.email)).map(r => r.email.split('@')[0]).join(', ')}`}
                >
                  <ArrowPathIcon className="w-3.5 h-3.5 md:w-4 md:h-4 text-blue-400" />
                  <span className="text-xs md:text-sm">Updated</span>
                  {hasReviewers && (
                    <span className="text-xs text-white/50 ml-1">
                      ({reviewers.length} reviewed)
                    </span>
                  )}
                </GlassButton>
              )}

              <GlassButton
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  handlePing();
                }}
                isLoading={isLoading.ping}
                className={`action-button flex items-center gap-1.5 md:gap-2 px-3! py-2! md:px-4! md:py-2.5! transition-all duration-300 ${
                  isActionsExpanded ? 'opacity-100 translate-y-0 delay-150' : 'opacity-0 -translate-y-2'
                }`}
              >
                <BellIcon className="w-3.5 h-3.5 md:w-4 md:h-4 text-yellow-400" />
                <span className="text-xs md:text-sm">Ping</span>
              </GlassButton>

              <GlassButton
                variant="danger"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDelete();
                }}
                isLoading={isLoading.delete}
                className={`action-button flex items-center gap-1.5 md:gap-2 px-3! py-2! md:px-4! md:py-2.5! transition-all duration-300 ${
                  isActionsExpanded ? 'opacity-100 translate-y-0 delay-200' : 'opacity-0 -translate-y-2'
                }`}
              >
                <TrashIcon className="w-3.5 h-3.5 md:w-4 md:h-4" />
                <span className="text-xs md:text-sm">Delete</span>
              </GlassButton>
            </>
          )}

          {/* Reviewer Actions (assignee with pending status) */}
          {!isOwner && isReviewer && (
            <>
              <GlassButton
                onClick={(e) => {
                  e.stopPropagation();
                  handleMarkReviewed();
                }}
                isLoading={isLoading.markReviewed}
                className={`action-button flex items-center gap-1.5 md:gap-2 px-3! py-2! md:px-4! md:py-2.5! transition-all duration-300 ${
                  isActionsExpanded ? 'opacity-100 translate-y-0 delay-75' : 'opacity-0 -translate-y-2'
                }`}
              >
                <CheckCircleIcon className="w-3.5 h-3.5 md:w-4 md:h-4 text-green-400" />
                <span className="text-xs md:text-sm">Reviewed</span>
              </GlassButton>

              <GlassButton
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  handleApprove();
                }}
                isLoading={isLoading.approve}
                className={`action-button flex items-center gap-1.5 md:gap-2 px-3! py-2! md:px-4! md:py-2.5! transition-all duration-300 ${
                  isActionsExpanded ? 'opacity-100 translate-y-0 delay-100' : 'opacity-0 -translate-y-2'
                }`}
              >
                <HandThumbUpIcon className="w-3.5 h-3.5 md:w-4 md:h-4 text-green-400" />
                <span className="text-xs md:text-sm">Approve</span>
              </GlassButton>

              <GlassButton
                variant="danger"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDelete();
                }}
                isLoading={isLoading.delete}
                className={`action-button flex items-center gap-1.5 md:gap-2 px-3! py-2! md:px-4! md:py-2.5! transition-all duration-300 ${
                  isActionsExpanded ? 'opacity-100 translate-y-0 delay-125' : 'opacity-0 -translate-y-2'
                }`}
              >
                <TrashIcon className="w-3.5 h-3.5 md:w-4 md:h-4" />
                <span className="text-xs md:text-sm">Delete</span>
              </GlassButton>
            </>
          )}

          {/* Reviewer Actions (assignee with reviewed status - can also approve) */}
          {!isOwner && isAssigned && myStatus === 'reviewed' && (
            <GlassButton
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                handleApprove();
              }}
              isLoading={isLoading.approve}
              className={`action-button flex items-center gap-1.5 md:gap-2 px-3! py-2! md:px-4! md:py-2.5! transition-all duration-300 ${
                isActionsExpanded ? 'opacity-100 translate-y-0 delay-75' : 'opacity-0 -translate-y-2'
              }`}
            >
              <HandThumbUpIcon className="w-3.5 h-3.5 md:w-4 md:h-4 text-green-400" />
              <span className="text-xs md:text-sm">Approve</span>
            </GlassButton>
          )}

          {/* Everyone in room can delete (if not owner and not reviewer) */}
          {!isOwner && !isReviewer && isInRoom && (
            <GlassButton
              variant="danger"
              onClick={(e) => {
                e.stopPropagation();
                handleDelete();
              }}
              className={`action-button flex items-center gap-1.5 md:gap-2 px-3! py-2! md:px-4! md:py-2.5! transition-all duration-300 ${
                isActionsExpanded ? 'opacity-100 translate-y-0 delay-75' : 'opacity-0 -translate-y-2'
              }`}
            >
              <TrashIcon className="w-3.5 h-3.5 md:w-4 md:h-4" />
              <span className="text-xs md:text-sm">Delete</span>
            </GlassButton>
          )}
          </div>
        </div>
      </div>
    </GlassCard>
  );
}
