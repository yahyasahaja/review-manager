import { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { GlassCard } from "./ui/GlassCard";
import { GlassInput } from "./ui/GlassInput";
import { GlassButton } from "./ui/GlassButton";
import { addReview, setReviewChatThread, Room } from "@/lib/db";
import { useAuth } from "@/context/AuthContext";
import { sendGoogleChatNotification, formatMentions } from "@/lib/googleChat";
import { getRoomUrl, isValidUrl, normalizeUrl } from "@/lib/utils";

interface AddReviewFormProps {
  room: Room;
  onSuccess?: () => void;
}

export function AddReviewForm({ room, onSuccess }: AddReviewFormProps) {
  const { user, getAccessToken } = useAuth();
  const [title, setTitle] = useState("");
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState("");
  const [mentions, setMentions] = useState<string[]>([]);
  const [mentionInput, setMentionInput] = useState("");
  const [dropdownPosition, setDropdownPosition] = useState<{ top: number; left: number; width: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    // Validate URL
    if (!isValidUrl(link)) {
      setLinkError("Please enter a valid URL (must start with http:// or https://)");
      return;
    }

    // Normalize URL (add https:// if missing)
    const normalizedLink = normalizeUrl(link);

    // Auto-add mentions if they are in the allowed users list
    const assignees = mentions.map(email => ({ email, status: "pending" as const }));

    const reviewId = await addReview(room.slug, {
      title,
      link: normalizedLink,
      createdBy: user.email || "",
      assignees,
    });

    if (room.webhookUrl) {
      const accessToken = await getAccessToken();
      const roomUrl = getRoomUrl(room.slug, reviewId);

      // Build notification with formatting
      let notificationMessage = `🆕 *New Review:* _${title}_\n*ID:* \`${reviewId}\`\n🔗 ${normalizedLink}\n`;

      // Format reviewers mentions inline
      if (mentions.length > 0) {
        const reviewerMentions = await formatMentions(mentions, room.allowedUsers, room.webhookUrl, accessToken);
        notificationMessage += `\n👥 *Reviewers:* ${reviewerMentions}\n`;
      }

      notificationMessage += `\n📋 View in Review Queue: ${roomUrl}`;

      const chatThread = await sendGoogleChatNotification(room.webhookUrl, notificationMessage, reviewId);
      if (chatThread) {
        await setReviewChatThread(reviewId, chatThread).catch(err => console.warn("Couldn't save chat thread", err));
      }
    }

    setTitle("");
    setLink("");
    setLinkError("");
    setMentions([]);
    onSuccess?.();
  };

  const handleMentionAdd = (email: string) => {
    if (mentions.includes(email)) return;
    setMentions([...mentions, email]);
    setMentionInput("");
  };

  const filteredUsers = room.allowedUsers
    .filter(u => {
      const searchTerm = mentionInput.toLowerCase().trim();
      if (!searchTerm) return false;
      const name = u.email.split('@')[0].toLowerCase();
      const email = u.email.toLowerCase();
      return name.includes(searchTerm) || email.includes(searchTerm);
    })
    .filter(u => !mentions.includes(u.email));

  // Update dropdown position when input changes or window resizes
  const updateDropdownPosition = useCallback(() => {
    if (mentionInput && filteredUsers.length > 0 && inputRef.current) {
      const rect = inputRef.current.getBoundingClientRect();
      setDropdownPosition({
        top: rect.bottom + window.scrollY + 4,
        left: rect.left + window.scrollX,
        width: rect.width,
      });
    } else {
      setDropdownPosition(null);
    }
  }, [mentionInput, filteredUsers.length]);

  useEffect(() => {
    updateDropdownPosition();
    window.addEventListener('resize', updateDropdownPosition);
    window.addEventListener('scroll', updateDropdownPosition, true);
    return () => {
      window.removeEventListener('resize', updateDropdownPosition);
      window.removeEventListener('scroll', updateDropdownPosition, true);
    };
  }, [updateDropdownPosition]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (inputRef.current && !inputRef.current.contains(e.target as Node)) {
        // Check if click is on dropdown
        const target = e.target as HTMLElement;
        if (!target.closest('.mention-dropdown')) {
          setMentionInput("");
        }
      }
    };

    if (dropdownPosition) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [dropdownPosition]);

  const dropdownContent = dropdownPosition && filteredUsers.length > 0 ? (
    <div
      className="mention-dropdown fixed bg-black/95 backdrop-blur-xl rounded-xl border border-white/20 shadow-2xl z-[99999] overflow-hidden"
      style={{
        top: `${dropdownPosition.top}px`,
        left: `${dropdownPosition.left}px`,
        width: `${dropdownPosition.width}px`,
      }}
    >
      <div className="max-h-60 overflow-y-auto overscroll-contain scrollbar-thin">
        {filteredUsers.map(u => (
          <button
            key={u.email}
            type="button"
            className="block w-full text-left px-4 py-2.5 hover:bg-white/10 active:bg-white/15 rounded-lg text-sm transition-colors focus:bg-white/10 focus:outline-none text-white/90"
            onClick={() => handleMentionAdd(u.email)}
          >
            {u.email}
          </button>
        ))}
      </div>
    </div>
  ) : null;

  return (
    <GlassCard className="mb-8 overflow-visible">
      <h2 className="text-xl font-bold mb-4">Add New Review</h2>
      <form onSubmit={handleSubmit} className="space-y-4 relative">
        <div>
          <GlassInput
            placeholder="Review Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>
        <div>
          <GlassInput
            placeholder="PR / Doc Link (must start with http:// or https://)"
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              // Clear error when user starts typing
              if (linkError) setLinkError("");
            }}
            onBlur={(e) => {
              // Validate on blur
              if (e.target.value && !isValidUrl(e.target.value)) {
                setLinkError("Please enter a valid URL (must start with http:// or https://)");
              } else {
                setLinkError("");
              }
            }}
            required
            className={linkError ? "border-red-400/50" : ""}
          />
          {linkError && (
            <p className="mt-1 text-xs text-red-400 ml-1">{linkError}</p>
          )}
        </div>

        <div className="relative">
          <GlassInput
            ref={inputRef}
            placeholder="Search by name or email..."
            value={mentionInput}
            onChange={(e) => setMentionInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && mentionInput) {
                e.preventDefault();
                // Simple email validation or just add
                if (mentionInput.includes('@')) handleMentionAdd(mentionInput);
              }
            }}
          />
        </div>
        {typeof window !== 'undefined' && createPortal(dropdownContent, document.body)}

        {mentions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {mentions.map(email => (
              <span key={email} className="bg-blue-500/20 text-blue-200 px-2 py-1 rounded-full text-xs flex items-center gap-1">
                {email}
                <button
                  type="button"
                  onClick={() => setMentions(mentions.filter(m => m !== email))}
                  className="hover:text-white"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        <GlassButton type="submit" className="w-full">
          Add Review
        </GlassButton>
      </form>
    </GlassCard>
  );
}
