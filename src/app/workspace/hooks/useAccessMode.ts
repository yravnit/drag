"use client";

import { useState } from "react";
import { signIn, signOut, useSession } from "@/lib/auth/client";
import { GITHUB_ACCESS_SCOPES, type GitHubAccessMode } from "@/lib/auth/accessMode";

type SessionData = ReturnType<typeof useSession>["data"];

/**
 * The signed-in user's GitHub access mode, the mode picked on the sign-in screen, and the auth
 * handoffs that use them.
 *
 * The mode is read straight off the session: `customSession` in `lib/auth/server.ts` recomputes it
 * from the account scopes on every session read, so a separate `/api/auth/access-mode` round trip
 * (and the state it used to write) only duplicated that query.
 */
export function useAccessMode(session: SessionData) {
  const [selectedAccessMode, setSelectedAccessMode] = useState<GitHubAccessMode>("public");
  const userAccessMode: GitHubAccessMode =
    (session?.user as { accessMode?: GitHubAccessMode } | undefined)?.accessMode ?? "public";

  const handleSignIn = async () => {
    await signIn.social({
      provider: "github",
      callbackURL: "/workspace",
      scopes: [...GITHUB_ACCESS_SCOPES[selectedAccessMode]],
    });
  };

  const handleUpgradeAccess = async () => {
    await signIn.social({
      provider: "github",
      callbackURL: "/workspace",
      scopes: [...GITHUB_ACCESS_SCOPES.full],
    });
  };

  const handleSignOut = async () => {
    await signOut();
  };

  return {
    selectedAccessMode,
    setSelectedAccessMode,
    userAccessMode,
    handleSignIn,
    handleUpgradeAccess,
    handleSignOut,
  };
}
