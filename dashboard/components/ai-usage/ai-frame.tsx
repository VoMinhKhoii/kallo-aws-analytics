"use client";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/shared/page-header";
import { UrlTabs } from "@/components/shared/url-tabs";
import { useSessionRole } from "@/lib/use-auth";
import { useUrlState } from "@/lib/use-url-state";

export const AI_TABS = [{ value: "usage", label: "Usage" }, { value: "safety", label: "Safety check" }];

/** The AI page's header and tabs, which stay put while a tab loads. Reviewers get usage alone: the safety check shows what people typed. */
export function AiFrame({ window, onWindow, refreshing, onRefresh, children }: { window: string; onWindow: (window: string) => void; refreshing: boolean; onRefresh: () => void; children: ReactNode }) {
  const [tab, setTab] = useUrlState("tab", "usage", AI_TABS.map((t) => t.value));
  const { role } = useSessionRole();
  return (
    <div className="grid gap-6">
      <PageHeader title="AI" window={window} onWindow={onWindow} refreshing={refreshing} onRefresh={onRefresh} />
      {role === "reviewer" ? children : <UrlTabs value={tab} onChange={setTab} items={AI_TABS}>{children}</UrlTabs>}
    </div>
  );
}
