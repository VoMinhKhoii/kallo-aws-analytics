"use client";
import { PageHeader } from "@/components/shared/page-header";
import { PageSkeleton } from "@/components/shared/page-skeleton";
import { useUrlState } from '@/lib/use-url-state';
import { WINDOWS, type Window } from '@/lib/windows';
import type { WindowDays } from '@/lib/ai-usage/aggregate';
import { SafetyCheck } from '@/components/safety-check/safety-check';
import { retrySession } from "@/lib/session-store";
import { useSessionRole } from '@/lib/use-auth';
import { AiUsage } from './ai-content';
import { AI_TABS } from './ai-frame';
export default function AiPage() {
  const [window, setWindow, ready] = useUrlState<Window>("w", "30d", WINDOWS);
  const [tab] = useUrlState("tab", "usage", AI_TABS.map((t) => t.value));
  const auth = useSessionRole();
  const win = (window === "24h" ? 1 : Number(window.slice(0,-1))) as WindowDays;
  const setWin = (value: WindowDays) => setWindow(value === 1 ? "24h" : `${value}d`);
  // Remount per window so both bundles load the new range together; a kept
  // bundle would otherwise mix the old range's rows into the new window.
  if (!ready || auth.loading) return <PageSkeleton title="AI" charts={6} cells={5} />;
  if (tab === "safety" && auth.error) return <div className="grid gap-6"><PageHeader title="AI" onRefresh={() => void retrySession()} /><p role="alert" className="text-sm">Session unavailable. Use Refresh to retry.</p></div>;
  if (tab === "safety" && auth.role === "founder") return <SafetyCheck window={window} setWindow={setWindow} />;
  return <AiUsage key={win} win={win} setWin={setWin} />;
}

