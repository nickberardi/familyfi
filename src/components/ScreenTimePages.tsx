"use client";

import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";

import { useAppData } from "@/components/AppDataProvider";
import { PageHeader } from "@/components/PageHeader";
import { BackLink, EDITOR_PAGE } from "@/components/ui/BackLink";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { NotFound } from "@/components/ui/NotFound";
import { useLeaveGuard } from "@/components/ui/use-leave-guard";
import { useWords } from "@/i18n/WordsProvider";
import { request } from "@/lib/api";
import { childPhonesOf } from "@/lib/pair-device";
import {
  blankProfileDraft,
  deleteProfile,
  deleteProfileConfirm,
  profileChanges,
  profileDraft,
  profileRules,
  saveProfile,
  screenTimeCopy,
  type ProfileDraft,
  type ScreenTimeProfile,
} from "@/lib/screen-time-profiles";
import type { Group, PairedPhone } from "@/lib/types";
import { EditorSection } from "@/ui/EditorSection";
import { Alert } from "@/ui/Alert";
import { PickedApps, ScreenTimeProfileForm } from "@/ui/ScreenTimeProfileForm";
import { useScreenTime } from "@/ui/use-screen-time";

/** The child a Screen Time page is for, once the household has loaded; a missing one is the page's "not found". */
function useChild(id: string): { group: Group | undefined; loading: boolean; back: string } {
  const { groups, loading } = useAppData();
  const group = groups.find((item) => item.id === id && item.kind === "family");
  return { group, loading, back: `/family/${encodeURIComponent(id)}` };
}

function MissingChild() {
  const { t } = useWords();
  return <NotFound title={t("child.personNotFound")} line={t("child.personNotFoundLine")} back={{ href: "/family", label: t("child.personNotFoundBack") }} />;
}

/** A Screen Time profile's page on the web: `profileId` null for a new one. The web has no app picker, so it shows the pick's counts. */
export function ScreenTimeProfilePage({ params }: { params: Promise<{ id: string; profileId?: string }> }) {
  const copy = screenTimeCopy(useWords());
  const { id, profileId = null } = use(params);
  const { group, loading, back } = useChild(id);
  const { screenTime, status, load } = useScreenTime(request, id);
  if (!group) return loading ? null : <MissingChild />;
  // A server that has no Screen Time for this group answers 404: there is nothing here to open.
  if (status === "missing") return <MissingChild />;
  if (!screenTime) {
    // The header and the way back show while Screen Time loads, and a failed load offers another try.
    return (
      <>
        <PageHeader title={copy.title} sub={copy.profile.sub(group.name)} />
        <div className={EDITOR_PAGE}>
          <BackLink href={back} label={group.name} />
          {status === "failed" ? <LoadFailed onRetry={() => void load()} /> : null}
        </div>
      </>
    );
  }
  const saved = profileId ? screenTime.profiles.find((profile) => profile.id === profileId) : undefined;
  if (profileId && !saved) return <NotFound title={copy.profile.notFoundTitle} line={copy.profile.notFoundLine} back={{ href: back, label: group.name }} />;
  return <ProfileEditor key={saved?.id ?? "new"} group={group} saved={saved ?? null} others={screenTime.profiles.filter((profile) => profile.id !== saved?.id)} back={back} />;
}

function ProfileEditor({ group, saved, others, back }: { group: Group; saved: ScreenTimeProfile | null; others: ScreenTimeProfile[]; back: string }) {
  const words = useWords();
  const copy = screenTimeCopy(words).profile;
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
      setError(caught instanceof Error ? caught.message : copy.saveFailed);
    } finally {
      setSaving(false);
    }
  }

  function save() {
    // One save at a time: a second press while the first is on its way would make a second profile.
    if (saving) return;
    if (!draft.name.trim()) return setError(copy.nameNeeded);
    void run(() => saveProfile(request, group.id, draft, saved, words));
  }

  async function remove() {
    if (saving || !saved || !(await askConfirm(deleteProfileConfirm(saved, group.name, rules, words)))) return;
    void run(() => deleteProfile(request, group.id, saved.id));
  }

  return (
    <>
      <PageHeader title={saved ? saved.name : copy.newTitle} sub={copy.sub(group.name)} onAction={save} actionLabel={saved ? copy.save : copy.create} />
      <form
        className={EDITOR_PAGE}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="flex items-center gap-3">
          <BackLink href={back} label={group.name} />
          {saved && dirty ? <span className="text-[14px] text-[var(--ff-paused)]">{copy.unsaved}</span> : null}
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
  const copy = screenTimeCopy(useWords());
  return (
    <Alert tone="danger" role="alert" action={{ label: copy.tryAgain, onPress: onRetry, testID: "screen-time-retry" }}>
      {copy.loadFailed}
    </Alert>
  );
}

/** A child's always-allowed apps on the web: how many, and where to change them. */
export function ScreenTimeAlwaysAllowedPage({ params }: { params: Promise<{ id: string }> }) {
  const { alwaysAllowed, profile } = screenTimeCopy(useWords());
  const { id } = use(params);
  const { group, loading, back } = useChild(id);
  const { screenTime, status, load } = useScreenTime(request, id);
  if (!group) return loading ? null : <MissingChild />;
  if (status === "missing") return <MissingChild />;
  return (
    <>
      <PageHeader title={alwaysAllowed.title} sub={alwaysAllowed.sub(group.name)} />
      <div className={EDITOR_PAGE}>
        <BackLink href={back} label={group.name} />
        {status === "failed" ? (
          <LoadFailed onRetry={() => void load()} />
        ) : screenTime ? (
          <>
            <EditorSection title={profile.apps.title} note={alwaysAllowed.note(group.name)}>
              <PickedApps counts={screenTime.alwaysAllowed?.counts ?? { apps: 0, categories: 0, websites: 0 }} none={alwaysAllowed.chooseOnApple(group.name)} elsewhere={alwaysAllowed.onApple(group.name)} />
            </EditorSection>
            <p className="text-[14px] leading-5 text-[var(--ff-ink-3)]">{alwaysAllowed.hint(group.name)}</p>
          </>
        ) : null}
      </div>
    </>
  );
}
