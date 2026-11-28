"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  OPPORTUNITY_LIMITS,
  OPPORTUNITY_TYPE_LABELS,
  REMOTE_MODE_LABELS,
  type AdminOpportunityEdit,
  type AdminOpportunityUpdate,
  type Country,
  type PageRef,
  type TaxonomyItem,
} from "@chartermission/contracts";
import { Button, Chip, Icon, buttonClasses } from "@chartermission/ui";
import { Field, SelectBox } from "@/components/ambassadors/modal";
import { FormNotice, TextField, inputClasses } from "@/components/form-field";
import { toast } from "@/components/toast";
import { ApiError, api, errorMessage } from "@/lib/api/client";
import { webHref } from "@/lib/navigation";
import { useT } from "@/i18n/client";
import { CreateOrganisationDialog } from "./create-organisation-dialog";
import { OPPORTUNITY_STATE } from "./opportunities-console";
import { PostAsButton, PostAsDialog } from "./post-as-picker";

/**
 * Edit an opportunity (GET /admin/opportunities/{id}/edit, PATCH /admin/opportunities/{id}): every
 * field of the listing with the member form's rules. Imported listings can also change the page
 * they are posted as (Charter Mission or an organisation page the team runs).
 */
export function OpportunityEditForm({
  listing,
  pages: initialPages,
  sectors,
  countries,
}: {
  listing: AdminOpportunityEdit;
  pages: PageRef[];
  sectors: TaxonomyItem[];
  countries: Country[];
}) {
  const t = useT();
  const router = useRouter();
  const [pages, setPages] = useState(initialPages);
  const [pageId, setPageId] = useState<string | null>(listing.page?.id ?? null);
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [organisation, setOrganisation] = useState(listing.organisation);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const imported = listing.source === "import";
  // The page it has now stays selectable even if it is no longer one staff can post as.
  const choices = listing.page && !pages.some((p) => p.id === listing.page!.id) ? [listing.page, ...pages] : pages;
  const postAs = choices.find((p) => p.id === pageId) ?? null;
  const state = OPPORTUNITY_STATE[listing.state];
  const err = (key: string) => fields[key] ?? null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "").trim();
    const moreInfo = text("moreInfoUrl");
    const body: AdminOpportunityUpdate = {
      type: text("type") as AdminOpportunityUpdate["type"],
      title: text("title"),
      organisation: text("organisation"),
      summary: text("summary"),
      description: text("description"),
      remoteMode: text("remoteMode") as AdminOpportunityUpdate["remoteMode"],
      countryCode: text("countryCode") || null,
      city: text("city") || null,
      sectorId: text("sectorId") || null,
      deadline: text("deadline") || null,
      compensation: text("compensation") || null,
      moreInfoUrl: moreInfo ? (/^https?:\/\//i.test(moreInfo) ? moreInfo : `https://${moreInfo}`) : null,
      applyUrl: text("applyUrl") || null,
      ...(imported && pageId && pageId !== listing.page?.id ? { pageId } : {}),
    };
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const next = await api<AdminOpportunityEdit>(`/admin/opportunities/${listing.id}`, { method: "PATCH", body });
      toast(t("“{title}” updated.", { title: next.title }));
      router.push("/opportunities");
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.fields) setFields(e.fields);
      setError(e instanceof ApiError && e.fields ? t("Fix the highlighted fields to save this opportunity.") : errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-h1 text-ink">Edit opportunity</h1>
            <p className="flex flex-wrap items-center gap-2 text-sm text-secondary">
              <Chip tone={state.tone} className="px-2! py-0.5! text-xs!">
                {state.label}
              </Chip>
              <span>{imported ? "Imported by the team" : listing.poster ? t("Posted by {name}", { name: listing.poster.name }) : "Posted by a member"}</span>
              <a href={webHref(`/opportunities/${listing.slug}`)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                View on the member site
                <Icon name="external" size={14} />
              </a>
            </p>
          </div>
        </div>

        {!imported && (
          <FormNotice tone="info">A member posted this opportunity. Your changes show on their listing straight away, and they can still edit it themselves.</FormNotice>
        )}

        <div className="grid grid-cols-1 gap-4 rounded-card border border-line bg-card p-5 sm:grid-cols-2">
          <TextField label="Title" name="title" required defaultValue={listing.title} maxLength={OPPORTUNITY_LIMITS.title} error={err("title")} className="sm:col-span-2" dir="auto" />
          <Field label="Type" error={err("type")}>
            {(id, describedBy) => (
              <SelectBox
                id={id}
                name="type"
                defaultValue={listing.type}
                invalid={!!err("type")}
                describedBy={describedBy}
                options={Object.entries(OPPORTUNITY_TYPE_LABELS).map(([value, label]) => ({ value, label: t(label) }))}
              />
            )}
          </Field>
          <Field label="Work mode" error={err("remoteMode")}>
            {(id, describedBy) => (
              <SelectBox
                id={id}
                name="remoteMode"
                defaultValue={listing.remoteMode}
                invalid={!!err("remoteMode")}
                describedBy={describedBy}
                options={Object.entries(REMOTE_MODE_LABELS).map(([value, label]) => ({ value, label: t(label) }))}
              />
            )}
          </Field>
          <TextField
            label="Organisation"
            name="organisation"
            required
            value={organisation}
            onChange={(event) => setOrganisation(event.target.value)}
            maxLength={OPPORTUNITY_LIMITS.organisation}
            error={err("organisation")}
            hint="The name shown on the listing."
            dir="auto"
          />
          {imported ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-label text-ink">Posted as</span>
              <div>
                <PostAsButton page={postAs} isDefault={false} disabled={busy} onClick={() => setPicking(true)} />
              </div>
              {err("pageId") ? (
                <p role="alert" className="flex items-center gap-1.5 text-xs text-error">
                  <Icon name="alert" size={14} />
                  {err("pageId")}
                </p>
              ) : (
                <p className="text-xs text-secondary">The page members see as the poster: Charter Mission, or an organisation page the team runs.</p>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <span className="text-label text-ink">Posted as</span>
              <p className="py-2 text-sm text-body" dir="auto">
                {listing.page?.name ?? listing.poster?.name ?? t("Deleted account")}
              </p>
              <p className="text-xs text-secondary">Members’ own listings keep their poster.</p>
            </div>
          )}
          <div className="sm:col-span-2">
            <Field label="Summary" hint={t("One line, up to {max} characters.", { max: OPPORTUNITY_LIMITS.summary })} error={err("summary")}>
              {(id, describedBy) => (
                <textarea id={id} name="summary" rows={2} defaultValue={listing.summary} maxLength={OPPORTUNITY_LIMITS.summary} aria-describedby={describedBy} aria-invalid={!!err("summary") || undefined} className={inputClasses(!!err("summary"))} dir="auto" />
              )}
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Description" hint={t("{min}–{max} characters: the role, eligibility, benefits and how to apply.", { min: 30, max: OPPORTUNITY_LIMITS.description.toLocaleString("en-GB") })} error={err("description")}>
              {(id, describedBy) => (
                <textarea
                  id={id}
                  name="description"
                  rows={12}
                  defaultValue={listing.description}
                  maxLength={OPPORTUNITY_LIMITS.description}
                  aria-describedby={describedBy}
                  aria-invalid={!!err("description") || undefined}
                  className={inputClasses(!!err("description"), "resize-y")}
                  dir="auto"
                />
              )}
            </Field>
          </div>
          <Field label="Country" hint="Needed for on-site and hybrid opportunities." error={err("countryCode")}>
            {(id, describedBy) => (
              <SelectBox
                id={id}
                name="countryCode"
                defaultValue={listing.country?.code ?? ""}
                invalid={!!err("countryCode")}
                describedBy={describedBy}
                options={[{ value: "", label: t("No country") }, ...countries.map((c) => ({ value: c.code, label: c.name }))]}
              />
            )}
          </Field>
          <TextField label="City" name="city" defaultValue={listing.city ?? ""} maxLength={OPPORTUNITY_LIMITS.city} error={err("city")} hint="Optional" dir="auto" />
          <Field label="Sector" error={err("sectorId")}>
            {(id, describedBy) => (
              <SelectBox
                id={id}
                name="sectorId"
                defaultValue={listing.sectorId ?? ""}
                invalid={!!err("sectorId")}
                describedBy={describedBy}
                options={[{ value: "", label: t("No sector") }, ...sectors.map((s) => ({ value: s.id, label: s.name }))]}
              />
            )}
          </Field>
          <Field label="Deadline" hint="Leave empty if there is none." error={err("deadline")}>
            {(id, describedBy) => <input id={id} name="deadline" type="date" defaultValue={listing.deadline ?? ""} aria-describedby={describedBy} aria-invalid={!!err("deadline") || undefined} className={inputClasses(!!err("deadline"))} />}
          </Field>
          <TextField label="Compensation" name="compensation" defaultValue={listing.compensation ?? ""} maxLength={OPPORTUNITY_LIMITS.compensation} error={err("compensation")} hint="Optional" dir="auto" />
          <TextField label="More information link" name="moreInfoUrl" defaultValue={listing.moreInfoUrl ?? ""} error={err("moreInfoUrl")} hint="Optional" dir="ltr" />
          <TextField
            label="Apply link or email"
            name="applyUrl"
            defaultValue={listing.applyUrl?.replace(/^mailto:/, "") ?? ""}
            error={err("applyUrl")}
            hint={
              listing.applicationCount > 0
                ? t("{count} members have applied in Charter Mission. Adding a link stops new applications here; the ones already sent are kept.", { count: listing.applicationCount })
                : "Optional. A link starting with https:// or an email address. Leave it empty to take applications in Charter Mission."
            }
            className="sm:col-span-2"
            dir="ltr"
          />
        </div>

        {error && <FormNotice tone="error">{error}</FormNotice>}

        <div className="flex justify-end gap-2">
          <Link href="/opportunities" className={buttonClasses({ variant: "secondary", size: "small" })}>
            Cancel
          </Link>
          <Button type="submit" size="small" disabled={busy} aria-busy={busy}>
            {busy ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>

      {/* Outside the form: these dialogs carry forms of their own. */}
      {picking && (
        <PostAsDialog
          pages={choices}
          value={pageId}
          defaultId=""
          organisation={organisation.trim()}
          onChoose={(id) => setPageId(id ?? pageId)}
          onCreate={() => setCreating(true)}
          onClose={() => setPicking(false)}
        />
      )}
      {creating && (
        <CreateOrganisationDialog
          name={organisation.trim()}
          countries={countries}
          onCreated={(page) => {
            setPages((list) => [...list, page]);
            setPageId(page.id);
            setCreating(false);
          }}
          onClose={() => setCreating(false)}
        />
      )}
    </>
  );
}
