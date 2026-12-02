"use client";

import { useState } from "react";
import type {
  ChatMessage,
  Citation,
  ConversationThread,
  PlanUsageData,
  ResponseMode,
  StatusTracker,
  WorkspaceRepository,
} from "../../components/workspace/types";

/**
 * The workspace screen's local state, grouped so the page component reads as wiring rather than
 * forty `useState` lines.
 */
export function useWorkspaceState() {
  const [repositoriesList, setRepositoriesList] = useState<WorkspaceRepository[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);

  const [selectedRepo, setSelectedRepo] = useState<WorkspaceRepository | null>(null);
  const [pendingRepoDelete, setPendingRepoDelete] = useState<{
    id: string;
    label: string;
  } | null>(null);

  const [conversationsList, setConversationsList] = useState<ConversationThread[]>([]);
  const [convsLoading, setConvsLoading] = useState(false);
  const [convsError, setConvsError] = useState<string | null>(null);

  const [selectedConversation, setSelectedConversation] = useState<ConversationThread | null>(null);
  // Count, not boolean: overlapping creates must keep the composer and "New" locked until the
  // last one settles.
  const [pendingConversationCreates, setPendingConversationCreates] = useState(0);

  const [messagesList, setMessagesList] = useState<ChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);

  const [isAddingRepo, setIsAddingRepo] = useState(false);
  const [repoAddLoading, setRepoAddLoading] = useState(false);
  const [repoAddError, setRepoAddError] = useState("");

  // Ingestion status tracker for the selected repository
  const [statusTracker, setStatusTracker] = useState<StatusTracker | null>(null);

  const [messageText, setMessageText] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [chatError, setChatError] = useState("");

  const [citationDetail, setCitationDetail] = useState<Citation | null>(null);

  const [planUsage, setPlanUsage] = useState<PlanUsageData | null>(null);
  const [isPlanModalOpen, setIsPlanModalOpen] = useState(false);
  const [selectedModel, setSelectedModel] = useState<string>("default");
  const [isModelManuallyPicked, setIsModelManuallyPicked] = useState(false);
  const [responseMode, setResponseMode] = useState<ResponseMode>("precise");

  return {
    repositoriesList,
    setRepositoriesList,
    reposLoading,
    setReposLoading,
    reposError,
    setReposError,
    selectedRepo,
    setSelectedRepo,
    pendingRepoDelete,
    setPendingRepoDelete,
    conversationsList,
    setConversationsList,
    convsLoading,
    setConvsLoading,
    convsError,
    setConvsError,
    selectedConversation,
    setSelectedConversation,
    pendingConversationCreates,
    setPendingConversationCreates,
    messagesList,
    setMessagesList,
    messagesLoading,
    setMessagesLoading,
    messagesError,
    setMessagesError,
    isAddingRepo,
    setIsAddingRepo,
    repoAddLoading,
    setRepoAddLoading,
    repoAddError,
    setRepoAddError,
    statusTracker,
    setStatusTracker,
    messageText,
    setMessageText,
    isStreaming,
    setIsStreaming,
    chatError,
    setChatError,
    citationDetail,
    setCitationDetail,
    planUsage,
    setPlanUsage,
    isPlanModalOpen,
    setIsPlanModalOpen,
    selectedModel,
    setSelectedModel,
    isModelManuallyPicked,
    setIsModelManuallyPicked,
    responseMode,
    setResponseMode,
  };
}
