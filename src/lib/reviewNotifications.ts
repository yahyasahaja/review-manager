// Thread replies for a review. The "New Review" post opens the thread and carries the title,
// ID, link and Queue URL, so a reply only says what happened plus where everyone stands.
// Only the person who has to act next gets an @mention; everyone else is a plain name.

type Assignee = { email: string; status: "pending" | "reviewed" };

// "cynthia.purnomo@x.com" -> "Cynthia Purnomo"
export function displayName(email: string): string {
  return email
    .split("@")[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function isApproved(email: string, approvedBy: string[]): boolean {
  return approvedBy.includes(email);
}

// "⏳ 1/2 approved · 💬 Wilik · 👍 Cynthia Purnomo", or just the 👍 list once everyone approved
export function statusLine(assignees: Assignee[], approvedBy: string[]): string {
  if (assignees.length === 0) return "⏳ no reviewers";

  const marks = assignees.map(a => {
    const mark = isApproved(a.email, approvedBy) ? "👍" : a.status === "reviewed" ? "💬" : "⏳";
    return `${mark} ${displayName(a.email)}`;
  });
  const approvedCount = assignees.filter(a => isApproved(a.email, approvedBy)).length;

  if (approvedCount === assignees.length) return marks.join(" · ");
  return [`⏳ ${approvedCount}/${assignees.length} approved`, ...marks].join(" · ");
}

// Appends "→ <mentions>" when someone has to act; mentions is formatMentions() output
function to(mentions: string): string {
  return mentions ? ` → ${mentions}` : "";
}

export function reviewedMessage(actor: string, ownerMention: string, status: string): string {
  return `💬 ${displayName(actor)} reviewed with comments${to(ownerMention)}\n${status}`;
}

export function approvedMessage(
  actor: string,
  ownerMention: string,
  status: string,
  done: { approved: number; total: number } | null
): string {
  const head = done
    ? `✅ ${displayName(actor)} approved · Done (${done.approved}/${done.total})`
    : `👍 ${displayName(actor)} approved`;
  return `${head}${to(ownerMention)}\n${status}`;
}

export function doneMessage(actor: string, ownerMention: string, status: string): string {
  return `✅ Marked done by ${displayName(actor)}${to(ownerMention)}\n${status}`;
}

export function deletedMessage(actor: string): string {
  return `🗑️ Deleted by ${displayName(actor)}`;
}

export function updatedMessage(actor: string, reviewerMentions: string, status: string): string {
  return `🔄 ${displayName(actor)} pushed updates${to(reviewerMentions)}\n${status}`;
}

export function pingMessage(stuckFor: string | null, nextMentions: string, status: string): string {
  const head = stuckFor ? `🔔 Ping · stuck ${stuckFor}` : "🔔 Ping";
  return `${head}${to(nextMentions)}\n${status}`;
}

export function reviewersChangedMessage(addedMentions: string, removed: string[], status: string): string {
  const changes: string[] = [];
  if (addedMentions) changes.push(`➕ ${addedMentions}`);
  if (removed.length > 0) changes.push(`➖ ${removed.map(displayName).join(", ")}`);
  const head = changes.length > 0 ? `📝 Reviewers: ${changes.join(" · ")}` : "📝 Reviewers updated";
  return `${head}\n${status}`;
}

export function titleChangedMessage(oldTitle: string, newTitle: string): string {
  return `✏️ Title: _${oldTitle}_ → _${newTitle}_`;
}
