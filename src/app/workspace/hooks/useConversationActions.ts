import type { Dispatch, SetStateAction } from "react";
import type {
  ChatMessage,
  ConversationThread,
  WorkspaceRepository,
} from "../../components/workspace/types";

interface ConversationActionsOptions {
  selectedRepo: WorkspaceRepository | null;
  conversations: ConversationThread[];
  selectedConversation: ConversationThread | null;
  setConversations: Dispatch<SetStateAction<ConversationThread[]>>;
  setSelectedConversation: Dispatch<SetStateAction<ConversationThread | null>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setCreatingConversation: Dispatch<SetStateAction<boolean>>;
  loadConversations: (repoId: string, requestId?: number) => Promise<void>;
}

/** Create, rename, and delete a chat thread. */
export function useConversationActions({
  selectedRepo,
  conversations,
  selectedConversation,
  setConversations,
  setSelectedConversation,
  setMessages,
  setCreatingConversation,
  loadConversations,
}: ConversationActionsOptions) {
  const handleCreateConversation = async () => {
    if (!selectedRepo) return;
    // The POST takes a beat. Without this flag the composer stays bound to the thread the user is
    // trying to leave, so typing straight after "New" sends the question to the previous thread and
    // it vanishes when the new (empty) thread takes over.
    setCreatingConversation(true);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repositoryId: selectedRepo.id,
          title: `Conversation ${conversations.length + 1}`,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not start a new chat.");
      }
      const data = await res.json();
      await loadConversations(selectedRepo.id);
      setSelectedConversation({
        id: data.conversationId,
        title: data.title,
        repositoryId: selectedRepo.id,
      });
    } finally {
      setCreatingConversation(false);
    }
  };

  const handleRenameConversation = async (convId: string, newTitle: string) => {
    try {
      const res = await fetch(`/api/conversations/${convId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: newTitle }),
      });
      if (res.ok) {
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, title: newTitle } : c)),
        );
        if (selectedConversation?.id === convId) {
          setSelectedConversation((prev) => (prev ? { ...prev, title: newTitle } : null));
        }
      }
    } catch (err) {
      console.error("Failed to rename conversation:", err);
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    const res = await fetch(`/api/conversations/${convId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Could not delete this chat.");
    }
    setConversations((prev) => prev.filter((c) => c.id !== convId));
    if (selectedConversation?.id === convId) {
      setSelectedConversation(null);
      setMessages([]);
    }
  };

  return { handleCreateConversation, handleRenameConversation, handleDeleteConversation };
}
