"use client";

import { useMemo, useState } from "react";
import { PAGE_CATEGORY_LABELS, type AdminOrganisationRow, type AdminOrganisations, type Country, type PageRef } from "@chartermission/contracts";
import { Button, Chip, Icon, type ChipTone } from "@chartermission/ui";
import { Field, FormModal, SelectBox } from "@/components/ambassadors/modal";
import { inputClasses } from "@/components/form-field";
import { ReasonDialog } from "@/components/reason-dialog";
import { RowMenu } from "@/components/row-menu";
import { EmptyState } from "@/components/states";
import { DateTime } from "@/components/time";
import { toast } from "@/components/toast";
import { api, errorMessage } from "@/lib/api/client";
import { formatCount } from "@/lib/format";
import { webHref } from "@/lib/navigation";
import { useT } from "@/i18n/client";
import { CreateOrganisationDialog } from "./create-organisation-dialog";
import { PageMark, nameKey } from "./post-as-picker";

const STATUS: Record<AdminOrganisationRow["status"], { label: string; tone: ChipTone }> = {
  active: { label: "Live", tone: "success" },
  pending: { label: "Waiting for review", tone: "warning" },
  rejected: { label: "Not approved", tone: "neutral" },
  suspended: { label: "Suspended", tone: "error" },
};

type Modal = { kind: "create" } | { kind: "edit"; row: AdminOrganisationRow } | { kind: "move"; row: AdminOrganisationRow } | { kind: "delete"; row: AdminOrganisationRow } | null;

/**
 * Opportunities → Organisations (GET /admin/opportunities/organisations): the organisation pages the
 * team runs. Each can be edited (details and logo), have its listings moved to another page (to merge
 * two pages for the same organisation) and, once it has no listings, be deleted.
 */
export function OrganisationsConsole({ initial, pages, countries }: { initial: AdminOrganisationRow[]; pages: PageRef[]; countries: Country[] }) {
  const t = useT();
  const [rows, setRows] = useState(initial);
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<Modal>(null);
  const [busy, setBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const countryName = useMemo(() => new Map(countries.map((c) => [c.code, c.name])), [countries]);

  const q = nameKey(query);
  const shown = q ? rows.filter((r) => nameKey(r.name).includes(q) || nameKey(r.website).includes(q)) : rows;

  async function reload() {
    try {
      setRows((await api<AdminOrganisations>("/admin/opportunities/organisations")).items);
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  }

  /** Pages a row's listings can move to: Charter Mission's own pages and the other live organisations. */
  function targets(row: AdminOrganisationRow) {
    const live = rows.filter((r) => r.id !== row.id && r.status === "active").map((r) => ({ value: r.id, label: r.name }));
    const official = pages.filter((p) => p.official).map((p) => ({ value: p.id, label: p.name }));
    return [...official, ...live];
  }

  async function move(row: AdminOrganisationRow, data: FormData) {
    const toPageId = String(data.get("toPageId") ?? "");
    if (!toPageId) {
      setMoveError(t("Choose the page to move the opportunities to."));
      return;
    }
    setBusy(true);
    setMoveError(null);
    try {
      const { moved } = await api<{ moved: number }>(`/admin/opportunities/organisations/${row.id}/move-listings`, { method: "POST", body: { toPageId } });
      toast(t("{count} opportunities moved from {name}.", { count: moved, name: row.name }));
      setModal(null);
      await reload();
    } catch (e) {
      setMoveError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1 sm:max-w-[320px]">
          <span className="sr-only">Search organisations</span>
          <Icon name="search" size={16} className="pointer-events-none absolute inset-y-0 start-3 my-auto h-fit text-secondary" />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("Name or website")} className={inputClasses(false, "ps-9")} />
        </label>
        <span className="text-sm text-secondary">{t("{count} organisations", { count: rows.length })}</span>
        <Button size="small" className="ms-auto" onClick={() => setModal({ kind: "create" })}>
          <Icon name="plus" size={16} />
          Add organisation
        </Button>
      </div>

      <div className="overflow-x-auto rounded-card border border-line bg-card">
        {shown.length === 0 ? (
          <EmptyState icon="briefcase" title={rows.length ? "No organisations match your search" : "No organisations yet"}>
            {rows.length ? "Try another name." : "Add an organisation here, or create one while importing opportunities. Opportunities can then be posted as it."}
          </EmptyState>
        ) : (
          <table className="w-full min-w-[920px] border-collapse text-start text-sm">
            <caption className="sr-only">Organisations</caption>
            <thead className="border-b border-line bg-muted text-label text-secondary uppercase">
              <tr>
                <th scope="col" className="py-2.5 ps-4 pe-3 text-start font-semibold">
                  Organisation
                </th>
                <th scope="col" className="py-2.5 pe-3 text-start font-semibold">
                  Kind
                </th>
                <th scope="col" className="py-2.5 pe-3 text-start font-semibold">
                  Location
                </th>
                <th scope="col" className="py-2.5 pe-3 text-end font-semibold">
                  Opportunities
                </th>
                <th scope="col" className="py-2.5 pe-3 text-end font-semibold">
                  Followers
                </th>
                <th scope="col" className="py-2.5 pe-3 text-start font-semibold">
                  Status
                </th>
                <th scope="col" className="py-2.5 pe-3 text-start font-semibold">
                  Created
                </th>
                <th scope="col" className="py-2.5 pe-4 text-end font-semibold">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const status = STATUS[row.status];
                const place = [row.city, row.countryCode ? (countryName.get(row.countryCode) ?? row.countryCode) : null].filter(Boolean).join(", ");
                return (
                  <tr key={row.id} className="border-t border-line align-top first:border-t-0">
                    <td className="max-w-[340px] py-3 ps-4 pe-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <PageMark page={row} size={32} />
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <a href={webHref(`/pages/${row.slug}`)} target="_blank" rel="noreferrer" className="font-semibold text-ink hover:underline" dir="auto">
                            {row.name}
                          </a>
                          {row.tagline && (
                            <span className="truncate text-xs text-secondary" dir="auto">
                              {row.tagline}
                            </span>
                          )}
                          {row.website && (
                            <a href={row.website} target="_blank" rel="noreferrer" className="truncate text-xs text-primary hover:underline" dir="ltr">
                              {row.website.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")}
                            </a>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pe-3 whitespace-nowrap">{t(PAGE_CATEGORY_LABELS[row.category])}</td>
                    <td className="py-3 pe-3 text-secondary" dir="auto">
                      {place || <span className="text-disabled">Not given</span>}
                    </td>
                    <td className="py-3 pe-3 text-end tabular-nums">
                      <span className="flex flex-col items-end">
                        <span className="font-medium text-ink">{formatCount(row.listings)}</span>
                        <span className="text-xs whitespace-nowrap text-secondary">{t("{count} open", { count: row.openListings })}</span>
                      </span>
                    </td>
                    <td className="py-3 pe-3 text-end tabular-nums">{formatCount(row.followers)}</td>
                    <td className="py-3 pe-3">
                      <Chip tone={status.tone} className="px-2! py-0.5! text-xs! whitespace-nowrap">
                        {status.label}
                      </Chip>
                    </td>
                    <td className="py-3 pe-3 whitespace-nowrap text-secondary">
                      <DateTime iso={row.createdAt} dateOnly />
                    </td>
                    <td className="py-3 pe-4">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="secondary" size="small" onClick={() => setModal({ kind: "edit", row })}>
                          Edit
                        </Button>
                        <RowMenu
                          label={t("More actions for {title}", { title: row.name })}
                          items={[
                            { label: t("View page"), onSelect: () => window.open(webHref(`/pages/${row.slug}`), "_blank", "noopener") },
                            {
                              label: t("Move opportunities to another page"),
                              disabled: row.listings === 0,
                              onSelect: () => {
                                setMoveError(null);
                                setModal({ kind: "move", row });
                              },
                            },
                            { label: t("Delete"), danger: true, onSelect: () => setModal({ kind: "delete", row }) },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {modal?.kind === "create" && (
        <CreateOrganisationDialog
          name=""
          countries={countries}
          submitLabel="Create organisation"
          onCreated={(page) => {
            setModal(null);
            toast(t("{name} created. Opportunities can now be posted as it.", { name: page.name }));
            void reload();
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "edit" && (
        <CreateOrganisationDialog
          key={modal.row.id}
          name={modal.row.name}
          countries={countries}
          organisation={modal.row}
          onUpdated={(next) => {
            setRows((list) => list.map((r) => (r.id === next.id ? next : r)).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })));
            setModal(null);
            toast(t("{name} updated.", { name: next.name }));
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "move" && (
        <FormModal
          title={t("Move opportunities from {name}", { name: modal.row.name })}
          description={t("All {count} opportunities posted as {name} will show the page you choose as their poster instead. Use this to merge two pages for the same organisation, then delete the spare one.", {
            count: modal.row.listings,
            name: modal.row.name,
          })}
          submitLabel="Move opportunities"
          busy={busy}
          error={moveError}
          onSubmit={(data) => void move(modal.row, data)}
          onClose={() => setModal(null)}
        >
          <Field label="Move them to">
            {(id, describedBy) => <SelectBox id={id} name="toPageId" defaultValue="" describedBy={describedBy} options={[{ value: "", label: t("Choose a page") }, ...targets(modal.row)]} />}
          </Field>
        </FormModal>
      )}
      {modal?.kind === "delete" && (
        <ReasonDialog
          title={t("Delete {name}?", { name: modal.row.name })}
          description={
            modal.row.listings > 0
              ? t("{name} still has {count} opportunities. Move them to another page or remove them first; then the organisation can be deleted.", { name: modal.row.name, count: modal.row.listings })
              : "This deletes the organisation’s page with its posts and followers. It can’t be undone."
          }
          confirmLabel="Delete organisation"
          tone="danger"
          reasonField="none"
          onClose={() => setModal(null)}
          onConfirm={async () => {
            const row = modal.row;
            // On failure the dialog stays open with the API's reason (for example, listings that still use the page).
            await api(`/admin/opportunities/organisations/${row.id}`, { method: "DELETE" });
            setRows((list) => list.filter((r) => r.id !== row.id));
            setModal(null);
            toast(t("{name} deleted.", { name: row.name }));
          }}
        />
      )}
    </section>
  );
}
