"use client";

import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";

import { useAppData } from "@/components/AppDataProvider";
import { PageHeader } from "@/components/PageHeader";
import { BackLink, EDITOR_PAGE } from "@/components/ui/BackLink";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { NotFound } from "@/components/ui/NotFound";
import { useLeaveGuard } from "@/components/ui/use-leave-guard";
import { request } from "@/lib/api";
import { childPhonesOf } from "@/lib/pair-device";
import {
  SCREEN_TIME_COPY,
  blankProfileDraft,
  deleteProfile,
  deleteProfileConfirm,
  profileChanges,
  profileDraft,
  profileRules,
  saveProfile,
  type ProfileDraft,
  type ScreenTimeProfile,
} from "@/lib/screen-time-profiles";
import type { Group, PairedPhone } from "@/lib/types";
import { EditorSection } from "@/ui/EditorSection";
import { Alert } from "@/ui/Alert";
import { PickedApps, ScreenTimeProfileForm } from "@/ui/ScreenTimeProfileForm";
import { useScreenTime } from "@/ui/use-screen-time";

const COPY = SCREEN_TIME_COPY.profile;
const ALWAYS = SCREEN_TIME_COPY.alwaysAllowed;

/** The child a Screen Time page is for, once the household has loaded; a missing one is the page's "not found". */
function useChild(id: string): { group: Group | undefined; loading: boolean; back: string } {
  const { groups, loading } = useAppData();
  const group = groups.find((item) => item.id === id && item.kind === "family");
  return { group, loading, back: `/family/${encodeURIComponent(id)}` };
}

const missingChild = <NotFound title="Family member not found" line="They may have been deleted." back={{ href: "/family", label: "Family" }} />;

/** A Screen Time profile's page on the web: `profileId` null for a new one. The web has no app picker, so it shows the pick's counts. */
export function ScreenTimeProfilePage({ params }: { params: Promise<{ id: string; profileId?: string }> }) {
  const { id, profileId = null } = use(params);
  const { group, loading, back } = useChild(id);
  const { screenTime, status, load } = useScreenTime(request, id);
  if (!group) return loading ? null : missingChild;
  // A server that has no Screen Time for this group answers 404: there is nothing here to open.
  if (status === "missing") return missingChild;
  if (!screenTime) {
    // The header and the way back show while Screen Time loads, and a failed load offers another try.
    return (
      <>
        <PageHeader title={SCREEN_TIME_COPY.title} sub={COPY.sub(group.name)} />
        <div className={EDITOR_PAGE}>
          <BackLink href={back} label={group.name} />
          {status === "failed" ? <LoadFailed onRetry={() => void load()} /> : null}
        </div>
      </>
    );
  }
  const saved = profileId ? screenTime.profiles.find((profile) => profile.id === profileId) : undefined;
  if (profileId && !saved) return <NotFound title={COPY.notFoundTitle} line={COPY.notFoundLine} back={{ href: back, label: group.name }} />;
  return <ProfileEditor key={saved?.id ?? "new"} group={group} saved={saved ?? null} others={screenTime.profiles.filter((profile) => profile.id !== saved?.id)} back={back} />;
}

function ProfileEditor({ group, saved, others, back }: { group: Group; saved: ScreenTimeProfile | null; others: ScreenTimeProfile[]; back: string }) {
  const router = useRouter();
  const { rules, busy } = useAppData();
  const [draft, setDraft] = useState<ProfileDraft>(() => (saved ? profileDraft(saved) : blankProfileDraft()));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Leaving after a save or a delete never asks.
  const [done, setDone] = useState(false);
  const dirty = saved ? profileChanges(draft, saved) !== null : JSON.stringify(draft) !== JSON.stringify(blankProfileDraft());
  useLeaveGuard(dirty && !done);
  const phones = useChildPhones(group.id);

  async function run(work: () => Promise<unknown>) {
    setSaving(true);
    setError("");
    try {
      await work();
      setDone(true);
      router.push(back);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : COPY.saveFailed);
    } finally {
      setSaving(false);
    }
  }

  function save() {
    // One save at a time: a second press while the first is on its way would make a second profile.
    if (saving) return;
    if (!draft.name.trim()) return setError(COPY.nameNeeded);
    void run(() => saveProfile(request, group.id, draft, saved));
  }

  async function remove() {
    if (saving || !saved || !(await askConfirm(deleteProfileConfirm(saved, group.name, rules)))) return;
    void run(() => deleteProfile(request, group.id, saved.id));
  }

  return (
    <>
      <PageHeader title={saved ? saved.name : COPY.newTitle} sub={COPY.sub(group.name)} onAction={save} actionLabel={saved ? COPY.save : COPY.create} />
      <form
        className={EDITOR_PAGE}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="flex items-center gap-3">
          <BackLink href={back} label={group.name} />
          {saved && dirty ? <span className="text-[14px] text-[var(--ff-paused)]">{COPY.unsaved}</span> : null}
        </div>
        <ScreenTimeProfileForm
          draft={draft}
          saved={saved}
          childName={group.name}
          phones={phones}
          rules={profileRules(group.id, rules)}
          others={others}
          error={error}
          edit={(next) => setDraft(next)}
          onDelete={saved ? () => void remove() : undefined}
          disabled={busy || saving}
        />
      </form>
    </>
  );
}

/**
 * The names of the child's FamilyFi Me iPhones and iPads, as their Screen Time card finds them
 * (`childPhonesOf`), for the settings' note: those that have told their Screen Time permission. None until they load, or if they don't: the note then says the child's device.
 */
function useChildPhones(groupId: string): string[] {
  const [phones, setPhones] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    request<{ devices: PairedPhone[] }>("/api/v1/paired/devices")
      .then(({ devices }) => {
        // Only an iPhone or iPad tells its Screen Time permission, and only there do a profile's settings change.
        if (current) setPhones(childPhonesOf(devices, groupId).flatMap((phone) => (phone.protection ? [phone.displayName] : [])));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [groupId]);
  return phones;
}

/** A failed load: a danger alert with another try, never "not found". */
function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert tone="danger" role="alert" action={{ label: SCREEN_TIME_COPY.tryAgain, onPress: onRetry, testID: "screen-time-retry" }}>
      {SCREEN_TIME_COPY.loadFailed}
    </Alert>
  );
}

/** A child's always-allowed apps on the web: how many, and where to change them. */
export function ScreenTimeAlwaysAllowedPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { group, loading, back } = useChild(id);
  const { screenTime, status, load } = useScreenTime(request, id);
  if (!group) return loading ? null : missingChild;
  if (status === "missing") return missingChild;
  return (
    <>
      <PageHeader title={ALWAYS.title} sub={ALWAYS.sub(group.name)} />
      <div className={EDITOR_PAGE}>
        <BackLink href={back} label={group.name} />
        {status === "failed" ? (
          <LoadFailed onRetry={() => void load()} />
        ) : screenTime ? (
          <>
            <EditorSection title={COPY.apps.title} note={ALWAYS.note(group.name)}>
              <PickedApps counts={screenTime.alwaysAllowed?.counts ?? { apps: 0, categories: 0, websites: 0 }} none={ALWAYS.chooseOnApple(group.name)} elsewhere={ALWAYS.onApple(group.name)} />
            </EditorSection>
            <p className="text-[14px] leading-5 text-[var(--ff-ink-3)]">{ALWAYS.hint(group.name)}</p>
          </>
        ) : null}
      </div>
    </>
  );
}
