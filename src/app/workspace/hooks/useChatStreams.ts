import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type {
  ChatMessage,
  ConversationThread,
  ResponseMode,
  WorkspaceRepository,
} from "../../components/workspace/types";
import { MAX_CHAT_MESSAGE_LENGTH } from "../../components/workspace/types";

interface ChatStreamsOptions {
  selectedConversation: ConversationThread | null;
  selectedRepo: WorkspaceRepository | null;
  messagesList: ChatMessage[];
  messageText: string;
  isStreaming: boolean;
  selectedModel: string;
  responseMode: ResponseMode;
  /** Live account id, so a stream started under another account cannot clear the new one's lock. */
  sessionUserIdRef: RefObject<string | undefined>;
  messagesRequestIdRef: RefObject<number>;
  messageEditSeqRef: RefObject<Map<string, number>>;
  /** Last server-confirmed content per message id; the value a failed edit rolls back to. */
  confirmedContentRef: RefObject<Map<string, string>>;
  nextMessagesRequestId: () => number;
  setMessageText: Dispatch<SetStateAction<string>>;
  setMessagesList: Dispatch<SetStateAction<ChatMessage[]>>;
  setIsStreaming: Dispatch<SetStateAction<boolean>>;
  setChatError: Dispatch<SetStateAction<string>>;
  loadMessages: (
    convId: string,
    requestId?: number,
    background?: boolean,
  ) => Promise<ChatMessage[] | null>;
  loadConversations: (repoId: string, requestId?: number) => Promise<void>;
  loadPlanUsage: () => Promise<void>;
}

/** `POST /api/chat` returns this code (or this phrase) once the monthly query quota is spent. */
function quotaMessage(
  status: number,
  data: { code?: string; error?: unknown } | null,
): string | null {
  const isQuota =
    status === 429 &&
    (data?.code === "MONTHLY_QUOTA_EXCEEDED" ||
      (typeof data?.error === "string" &&
        data.error.toLowerCase().includes("monthly rag query quota")));
  return isQuota ? "You've reached your monthly RAG query limit." : null;
}

/** How often a failed send re-reads a still-streaming saved turn, and for how long. */
const RECONCILE_POLL_MS = 3000;
const RECONCILE_MAX_POLLS = 60; // ~3 minutes, then stop rather than poll forever.

/**
 * All three chat turn types — send, retry, regenerate — share the streaming protocol and the
 * request-id guard that keeps a late response from landing in another thread.
 */
export function useChatStreams({
  selectedConversation,
  selectedRepo,
  messagesList,
  messageText,
  isStreaming,
  selectedModel,
  responseMode,
  sessionUserIdRef,
  messagesRequestIdRef,
  messageEditSeqRef,
  confirmedContentRef,
  nextMessagesRequestId,
  setMessageText,
  setMessagesList,
  setIsStreaming,
  setChatError,
  loadMessages,
  loadConversations,
  loadPlanUsage,
}: ChatStreamsOptions) {
  // The streaming lock is shared by the account currently on screen. An older account's stream
  // settling must not release a newer account's lock, which the account-change reset can hand to
  // a different user while the old request is still running.
  const clearStreamingFor = useCallback(
    (accountId: string | undefined) => {
      if (sessionUserIdRef.current === accountId) setIsStreaming(false);
    },
    [sessionUserIdRef, setIsStreaming],
  );

  // Latest conversation id, read by async edit failures so an error cannot surface under a thread
  // the user has left.
  const selectedConversationId = selectedConversation?.id ?? null;
  const activeConversationIdRef = useRef<string | null>(selectedConversationId);
  useEffect(() => {
    activeConversationIdRef.current = selectedConversationId;
  }, [selectedConversationId]);
  // Saves for one message are serialized: the last issued edit is then also the last one the
  // server applies, so an older response can never leave the confirmed baseline behind the text
  // the server actually stored.
  const editWriteChainRef = useRef<Map<string, Promise<void>>>(new Map());

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConversation || !messageText.trim() || isStreaming) return;

    const userText = messageText;
    // Captured so the stream and its completion reload stay bound to this thread, even if the user
    // switches conversations while the response is still arriving.
    const conversationId = selectedConversation.id;
    const requestId = nextMessagesRequestId();
    const accountId = sessionUserIdRef.current;
    setMessageText("");
    setChatError("");
    setIsStreaming(true);

    const tempUserMsg = {
      id: `temp-u-${Date.now()}`,
      role: "user" as const,
      content: userText,
      status: "completed" as const,
    };
    setMessagesList((prev) => [...prev, tempUserMsg]);

    const tempAssistantId = `temp-a-${Date.now()}`;
    const tempAssistantMsg = {
      id: tempAssistantId,
      role: "assistant" as const,
      content: "",
      status: "streaming" as const,
      citations: [],
    };
    setMessagesList((prev) => [...prev, tempAssistantMsg]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId,
          message: userText,
          model: selectedModel !== "default" ? selectedModel : undefined,
          responseMode,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        const displayErr = quotaMessage(res.status, data) ?? (data.error || "Generation failed");

        // Embedding, retrieval, and model-start failures are reported as HTTP errors after the
        // server has already saved the user turn and a failed assistant turn. Reload the saved
        // IDs instead of keeping the temporary assistant id, so a later retry can reuse that
        // failed turn rather than inserting the question a second time. The error is scoped to
        // this thread too: a failure from a turn the user has since left must not surface under
        // the thread they are now reading.
        if (requestId === messagesRequestIdRef.current) {
          setChatError(displayErr);
          setMessagesList((prev) =>
            prev.map((msg) =>
              msg.id === tempAssistantId
                ? { ...msg, status: "failed", content: displayErr }
                : msg,
            ),
          );
          // Rate-limit and quota rejections (and other pre-insertion failures) save no rows, so
          // reloading would replace the pending turn with saved history and erase the question
          // (and its retry button). The server flags the failures that occur after it persisted
          // both turns, and only those need their saved IDs.
          if (data.saved === true) {
            await loadMessages(conversationId, requestId);
          }
        }
        clearStreamingFor(accountId);
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error("No reader on response stream");
      }

      const decoder = new TextDecoder();
      let streamText = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const textChunk = decoder.decode(value, { stream: true });
        streamText += textChunk;

        if (requestId !== messagesRequestIdRef.current) continue;
        setMessagesList((prev) =>
          prev.map((msg) =>
            msg.id === tempAssistantId ? { ...msg, content: streamText } : msg,
          ),
        );
      }

      // Reload the thread this stream belongs to, not whichever one is displayed now.
      await loadMessages(conversationId, requestId);
      // The server names a brand new thread from its first question and awaits that write before
      // closing the stream, so the title is already committed by the time this reader sees `done`
      // and needs no settling delay. Scoped to this repo, and skipped once the user has moved on,
      // so a slow title can't repaint a thread the user already left.
      if (requestId === messagesRequestIdRef.current && selectedRepo) {
        loadConversations(selectedRepo.id);
      }
      loadPlanUsage();
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      console.error("Chat error:", err);
      if (requestId !== messagesRequestIdRef.current) return;
      setChatError(message || "An unexpected error occurred");
      setMessagesList((prev) =>
        prev.map((msg) =>
          msg.id === tempAssistantId
            ? { ...msg, status: "failed", content: message || "Network error" }
            : msg,
        ),
      );
      // Reconcile by matching this turn's rows, never by id novelty: while the thread history is
      // still loading, `messagesList` may be empty or belong to another thread, so an unfamiliar
      // older row is not proof that this send was stored. The server appends [user, assistant] for
      // a send, so the trailing pair identifies this turn. Background reads keep the visible thread
      // (and any open editor) mounted instead of swapping it for a spinner.
      const identifyTurn = (rows: ChatMessage[]): { assistantId: string | null } | null => {
        const last = rows[rows.length - 1];
        const previous = rows[rows.length - 2];
        if (
          last?.role === "assistant" &&
          previous?.role === "user" &&
          previous.content === userText
        ) {
          return { assistantId: last.id };
        }
        // Only the user row landed, so there is nothing left to poll but the turn is saved.
        if (last?.role === "user" && last.content === userText) {
          return { assistantId: null };
        }
        return null;
      };

      let reloaded = await loadMessages(conversationId, requestId, true);
      if (requestId !== messagesRequestIdRef.current) return;
      // Identify the turn once and track its ids. Re-matching the prompt on every poll would lose
      // the turn as soon as the user edits the saved question, then append a duplicate.
      const savedTurn = reloaded ? identifyTurn(reloaded) : null;
      for (
        let attempt = 0;
        savedTurn?.assistantId && reloaded && attempt < RECONCILE_MAX_POLLS;
        attempt++
      ) {
        const assistant = reloaded.find((msg) => msg.id === savedTurn.assistantId);
        if (!assistant || assistant.status !== "streaming") break;
        // The connection dropped after the server saved a streaming assistant row and it is still
        // generating. Keep reading until it settles, or the page would sit on "Generating..."
        // forever with no reader attached to the stream.
        if (requestId !== messagesRequestIdRef.current) return;
        await new Promise((resolve) => setTimeout(resolve, RECONCILE_POLL_MS));
        if (requestId !== messagesRequestIdRef.current) return;
        reloaded = await loadMessages(conversationId, requestId, true);
      }
      // The thread may have been left during the last read; never restore a failed turn (or trust
      // a saved one) in whatever thread is now on screen.
      if (requestId !== messagesRequestIdRef.current) return;
      if (!reloaded) return;
      if (!savedTurn) {
        // The request never committed (or only its user row did): put the local question and its
        // Retry button back instead of leaving an empty thread.
        setMessagesList((prev) => [
          ...prev,
          tempUserMsg,
          { ...tempAssistantMsg, status: "failed", content: message || "Network error" },
        ]);
      }
    } finally {
      clearStreamingFor(accountId);
    }
  };

  const handleRetryMessage = useCallback(
    async (failedMsg: ChatMessage) => {
      if (!selectedConversation || isStreaming) return;

      // Find the preceding user message in messagesList
      const failedIdx = messagesList.findIndex((m) => m.id === failedMsg.id);
      let promptToRetry = "";
      if (failedIdx > 0 && messagesList[failedIdx - 1].role === "user") {
        promptToRetry = messagesList[failedIdx - 1].content;
      } else {
        for (let i = failedIdx - 1; i >= 0; i--) {
          if (messagesList[i].role === "user") {
            promptToRetry = messagesList[i].content;
            break;
          }
        }
      }

      if (!promptToRetry) return;

      // A local temp id was never persisted, so the server has nothing to delete and the UUID
      // column rejects it outright. Retry those without an id; the server keeps its failed turn as
      // history and the reload below replaces the local bubble with the saved rows.
      const isSavedMessage = !failedMsg.id.startsWith("temp-");
      const conversationId = selectedConversation.id;
      const requestId = nextMessagesRequestId();
      const accountId = sessionUserIdRef.current;

      setIsStreaming(true);
      setChatError("");
      setMessagesList((prev) =>
        prev.map((msg) =>
          msg.id === failedMsg.id
            ? { ...msg, status: "streaming", content: "", citations: [] }
            : msg,
        ),
      );

      // Set once the server has accepted the retry. A failure after this point means the old
      // failed row was replaced by a new saved row, so the local id is stale.
      let serverCommitted = false;

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId,
            message: promptToRetry,
            isRetry: isSavedMessage,
            retryMessageId: isSavedMessage ? failedMsg.id : undefined,
            model: selectedModel !== "default" ? selectedModel : undefined,
            responseMode,
          }),
        });

        if (!res.ok) {
          const data = await res.json();
          const errText =
            quotaMessage(res.status, data) ?? (data.error || "Generation retry failed");

          if (requestId === messagesRequestIdRef.current) {
            setChatError(errText);
            setMessagesList((prev) =>
              prev.map((msg) =>
                msg.id === failedMsg.id
                  ? { ...msg, status: "failed", content: errText }
                  : msg,
              ),
            );
            // A saved failure means the server deleted the old failed turn and inserted a new
            // one under a different id. Reload before Retry is usable again, or the next attempt
            // passes an id that no longer exists and leaves the replacement orphaned.
            if (data.saved === true) {
              await loadMessages(conversationId, requestId);
            }
          }
          clearStreamingFor(accountId);
          return;
        }

        serverCommitted = true;
        const reader = res.body?.getReader();
        if (!reader) throw new Error("No reader on response stream");

        const decoder = new TextDecoder();
        let streamText = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const textChunk = decoder.decode(value, { stream: true });
          streamText += textChunk;

          if (requestId !== messagesRequestIdRef.current) continue;
          setMessagesList((prev) =>
            prev.map((msg) =>
              msg.id === failedMsg.id ? { ...msg, content: streamText } : msg,
            ),
          );
        }

        await loadMessages(conversationId, requestId);
        loadPlanUsage();
      } catch (err) {
        const message = err instanceof Error ? err.message : "";
        console.error("Chat retry error:", err);
        if (requestId !== messagesRequestIdRef.current) return;
        setChatError(message || "An unexpected error occurred during retry");
        setMessagesList((prev) =>
          prev.map((msg) =>
            msg.id === failedMsg.id
              ? { ...msg, status: "failed", content: message || "Network connection interrupted" }
              : msg,
          ),
        );
        // The response arrived and the stream then failed after the server replaced the failed
        // turn, so reconcile with the saved row before Retry is usable again.
        if (serverCommitted) {
          await loadMessages(conversationId, requestId);
        }
      } finally {
        clearStreamingFor(accountId);
      }
    },
    [
      selectedConversation,
      isStreaming,
      messagesList,
      selectedModel,
      responseMode,
      sessionUserIdRef,
      messagesRequestIdRef,
      nextMessagesRequestId,
      setMessagesList,
      setIsStreaming,
      setChatError,
      clearStreamingFor,
      loadMessages,
      loadPlanUsage,
    ],
  );

  const handleRegenerateMessage = useCallback(
    async (targetMsg: ChatMessage) => {
      if (!selectedConversation || isStreaming) return;

      const targetIdx = messagesList.findIndex((m) => m.id === targetMsg.id);
      let promptToRegenerate = "";
      if (targetIdx > 0 && messagesList[targetIdx - 1].role === "user") {
        promptToRegenerate = messagesList[targetIdx - 1].content;
      } else {
        for (let i = targetIdx - 1; i >= 0; i--) {
          if (messagesList[i].role === "user") {
            promptToRegenerate = messagesList[i].content;
            break;
          }
        }
      }

      if (!promptToRegenerate) return;

      const conversationId = selectedConversation.id;
      const requestId = nextMessagesRequestId();
      const accountId = sessionUserIdRef.current;

      setIsStreaming(true);
      setChatError("");
      setMessagesList((prev) =>
        prev.map((msg) =>
          msg.id === targetMsg.id
            ? { ...msg, status: "streaming", content: "", citations: [] }
            : msg,
        ),
      );

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId,
            message: promptToRegenerate,
            isRegenerate: true,
            regenerateMessageId: targetMsg.id,
            model: selectedModel !== "default" ? selectedModel : undefined,
            responseMode,
          }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => null);
          const errText =
            quotaMessage(res.status, data) ?? (data?.error || "Generation retry failed");

          if (requestId === messagesRequestIdRef.current) {
            setChatError(errText);
            setMessagesList((prev) =>
              prev.map((msg) =>
                msg.id === targetMsg.id
                  ? { ...msg, status: "failed", content: errText }
                  : msg,
              ),
            );
          }
          return;
        }

        const reader = res.body?.getReader();
        if (!reader) throw new Error("No reader on response stream");

        const decoder = new TextDecoder();
        let streamText = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const textChunk = decoder.decode(value, { stream: true });
          streamText += textChunk;

          if (requestId !== messagesRequestIdRef.current) continue;
          setMessagesList((prev) =>
            prev.map((msg) =>
              msg.id === targetMsg.id ? { ...msg, content: streamText } : msg,
            ),
          );
        }

        await loadMessages(conversationId, requestId);
        loadPlanUsage();
      } catch (err) {
        const message = err instanceof Error ? err.message : "";
        console.error("Chat regenerate error:", err);
        if (requestId !== messagesRequestIdRef.current) return;
        setChatError(message || "An unexpected error occurred during regeneration");
        setMessagesList((prev) =>
          prev.map((msg) =>
            msg.id === targetMsg.id
              ? { ...msg, status: "failed", content: message || "Network connection interrupted" }
              : msg,
          ),
        );
      } finally {
        clearStreamingFor(accountId);
      }
    },
    [
      selectedConversation,
      isStreaming,
      messagesList,
      selectedModel,
      responseMode,
      sessionUserIdRef,
      messagesRequestIdRef,
      nextMessagesRequestId,
      setMessagesList,
      setIsStreaming,
      setChatError,
      clearStreamingFor,
      loadMessages,
      loadPlanUsage,
    ],
  );

  const handleEditMessage = useCallback(
    async (content: string, messageId?: string) => {
      const trimmed = content.trim();
      if (!trimmed || !messageId) return;
      if (messageId.startsWith("temp-")) return;
      if (trimmed.length > MAX_CHAT_MESSAGE_LENGTH) {
        setChatError(
          `Message exceeds maximum allowed length of ${MAX_CHAT_MESSAGE_LENGTH} characters.`,
        );
        return;
      }

      const previousMessage = messagesList.find((msg) => msg.id === messageId);
      // Resolve the rollback target when it is used, not now: another edit may save while this
      // one is in flight, and restoring the pre-save text would leave the displayed prompt
      // different from what the server stored.
      const rollbackContent = () =>
        confirmedContentRef.current.get(messageId) ?? previousMessage?.content ?? "";

      const editSeq = (messageEditSeqRef.current.get(messageId) ?? 0) + 1;
      messageEditSeqRef.current.set(messageId, editSeq);

      setMessagesList((prev) =>
        prev.map((msg) => (msg.id === messageId ? { ...msg, content: trimmed } : msg)),
      );

      if (!selectedConversation) return;
      const conversationId = selectedConversation.id;
      const accountId = sessionUserIdRef.current;
      // Errors belong only to the account and thread that started the edit; switching away while
      // the PATCH is in flight must not surface its failure under the new thread.
      const ownsScope = () =>
        sessionUserIdRef.current === accountId &&
        activeConversationIdRef.current === conversationId;

      const persist = async () => {
        try {
          const res = await fetch(`/api/conversations/${conversationId}/messages`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ messageId, content: trimmed }),
          });

          if (!res.ok) {
            const data = await res.json().catch(() => null);
            if (ownsScope()) {
              setChatError(data?.error || `Failed to save edited message (${res.status})`);
            }
            if (messageEditSeqRef.current.get(messageId) === editSeq) {
              setMessagesList((prev) =>
                prev.map((msg) =>
                  msg.id === messageId ? { ...msg, content: rollbackContent() } : msg,
                ),
              );
            }
          } else {
            // Saves for one message are serialized, so this is the newest server state even if a
            // later edit is already queued. Updating the baseline here is what lets a failed later
            // edit roll back to the last text the server actually stored.
            confirmedContentRef.current.set(messageId, trimmed);
          }
        } catch (err) {
          console.error("Failed to persist edited message:", err);
          if (ownsScope()) {
            setChatError("Network error: Failed to save edited message");
          }
          if (messageEditSeqRef.current.get(messageId) === editSeq) {
            setMessagesList((prev) =>
              prev.map((msg) =>
                msg.id === messageId ? { ...msg, content: rollbackContent() } : msg,
              ),
            );
          }
        }
      };

      // Serialize writes for this message: the last issued edit is then also the last one the
      // server applies, so a failed later edit restores the latest successful text, not an older
      // confirmed value. Writes from a previous account are dropped rather than sent under the new
      // account's session.
      const previousWrite = editWriteChainRef.current.get(messageId) ?? Promise.resolve();
      const write = previousWrite.catch(() => {}).then(async () => {
        if (sessionUserIdRef.current !== accountId) return;
        await persist();
      });
      editWriteChainRef.current.set(messageId, write);
      await write;
    },
    [
      selectedConversation,
      messagesList,
      messageEditSeqRef,
      confirmedContentRef,
      sessionUserIdRef,
      activeConversationIdRef,
      editWriteChainRef,
      setMessagesList,
      setChatError,
    ],
  );

  return { handleSendMessage, handleRetryMessage, handleRegenerateMessage, handleEditMessage };
}
