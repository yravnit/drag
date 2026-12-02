"use client";

import { useCallback, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";

/**
 * Monotonic request ids, one per independently-cancelled load. Selecting a repository or thread
 * while a slower request for the previous one is still in flight used to let the late response
 * overwrite the current view, putting thread A's answer and citations under thread B.
 *
 * Conversations and messages are separate counters because they are separate loads: the repository
 * effect clears `selectedConversation`, which ran the message effect and advanced a shared counter,
 * discarding the conversation response it had just started and leaving `convsLoading` stuck on. A
 * stale call is also rejected *before* it sets loading state, so a superseded stream completion
 * cannot strand the spinner on the current thread.
 */
export function useRequestIds(setMessagesLoading: Dispatch<SetStateAction<boolean>>) {
  const reposRequestIdRef = useRef(0);
  const convsRequestIdRef = useRef(0);
  const messagesRequestIdRef = useRef(0);
  const nextReposRequestId = useCallback(() => ++reposRequestIdRef.current, []);
  const nextConvsRequestId = useCallback(() => ++convsRequestIdRef.current, []);
  const nextMessagesRequestId = useCallback(() => {
    // Bumping the id supersedes an in-flight history load, whose `finally` is now skipped because
    // its id is stale. Clear the spinner here too: sending, retrying, or regenerating replaces the
    // history view with optimistic turns, and without this the list stays on "Loading conversation
    // history..." for the whole stream on a brand-new thread.
    setMessagesLoading(false);
    return ++messagesRequestIdRef.current;
  }, [setMessagesLoading]);

  return {
    reposRequestIdRef,
    convsRequestIdRef,
    messagesRequestIdRef,
    nextReposRequestId,
    nextConvsRequestId,
    nextMessagesRequestId,
  };
}
