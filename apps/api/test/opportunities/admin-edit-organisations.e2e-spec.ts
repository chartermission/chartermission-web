import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AdminOpportunityEdit,
  AdminOpportunityPages,
  AdminOrganisationRow,
  AdminOrganisations,
  AdminPageRow,
  OpportunityDetail,
  OpportunityImportResult,
  PageRef,
} from '@chartermission/contracts';
import { createMember, createTestApp, s, type TestApp } from '../helpers.js';

/*
 * Admin console → Opportunities: editing any listing (GET /admin/opportunities/{id}/edit, PATCH
 * /admin/opportunities/{id}) and the organisation pages the team runs (list, edit, move listings to
 * another page, delete).
 */

type Member = Awaited<ReturnType<typeof createMember>>;

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const csvRow = (overrides: Record<string, string> = {}) => ({
  type: 'fellowship',
  title: 'Pan-African Policy Fellowship',
  organisation: 'Baobab Institute',
  summary: 'A year-long fellowship for early-career policy researchers.',
  description: 'The Baobab Institute fellowship supports early-career researchers working on trade and policy across the continent, with a stipend and mentoring.',
  remote_mode: 'remote',
  deadline: inDays(20),
  apply_link: 'https://baobab.example/apply',
  ...overrides,
});

/** The edit form's body: the listing as loaded, with changes. */
const bodyOf = (edit: AdminOpportunityEdit, changes: Record<string, unknown> = {}) => ({
  type: edit.type,
  title: edit.title,
  organisation: edit.organisation,
  summary: edit.summary,
  description: edit.description,
  remoteMode: edit.remoteMode,
  countryCode: edit.country?.code ?? null,
  city: edit.city,
  sectorId: edit.sectorId,
  deadline: edit.deadline,
  compensation: edit.compensation,
  moreInfoUrl: edit.moreInfoUrl,
  applyUrl: edit.applyUrl,
  ...changes,
});

describe('Admin console: editing opportunities and managing organisations', () => {
  let t: TestApp;
  let admin: Member;
  let mod: Member;
  let poster: Member;
  let official: AdminPageRow;
  let baobab: PageRef;
  let spare: PageRef;
  let imported: { id: string; slug: string };
  let second: { id: string; slug: string };
  let memberListing: OpportunityDetail;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await createMember(t, { name: 'Editing Admin', roles: ['platform_admin'], admin: true });
    mod = await createMember(t, { name: 'Moderator Only', roles: ['moderator'], admin: true });
    poster = await createMember(t, { name: 'Member Poster' });
    official = (await admin.post('/admin/pages', { name: 'Charter Mission', category: 'organisation', official: true }).expect(201)).body as AdminPageRow;
    baobab = (await admin.post('/admin/opportunities/organisations', { name: 'Baobab Institute', category: 'nonprofit' }).expect(201)).body as PageRef;
    spare = (await admin.post('/admin/opportunities/organisations', { name: 'Baobab Inst.', category: 'organisation' }).expect(201)).body as PageRef;
    const result = (
      await admin
        .post('/admin/opportunities/import', {
          pageId: official.id,
          shareToFeed: false,
          rows: [
            { row: 2, values: csvRow(), pageId: spare.id },
            { row: 3, values: csvRow({ title: 'Trade Data Analyst', type: 'employment' }), pageId: spare.id },
          ],
        })
        .expect(200)
    ).body as OpportunityImportResult;
    [imported, second] = result.created as [{ id: string; slug: string }, { id: string; slug: string }];
    memberListing = (
      await poster
        .post('/opportunities', {
          type: 'employment',
          title: 'Community Manager',
          organisation: 'Member Co',
          summary: 'Run our member community day to day.',
          description: 'We are hiring a community manager to run events, onboarding and our member newsletter across West Africa.',
          remoteMode: 'remote',
        })
        .expect(201)
    ).body as OpportunityDetail;
  });
  afterAll(() => t.close());

  it('loads the whole listing for the edit form; only opportunity managers may', async () => {
    await poster.get(`/admin/opportunities/${imported.id}/edit`).expect(403);
    await mod.get(`/admin/opportunities/${imported.id}/edit`).expect(403);
    await admin.get('/admin/opportunities/not-an-id/edit').expect(404);
    const edit = (await admin.get(`/admin/opportunities/${imported.id}/edit`).expect(200)).body as AdminOpportunityEdit;
    expect(edit).toMatchObject({
      id: imported.id,
      source: 'import',
      title: 'Pan-African Policy Fellowship',
      summary: 'A year-long fellowship for early-career policy researchers.',
      description: expect.stringContaining('supports early-career researchers'),
      applyUrl: 'https://baobab.example/apply',
      page: { id: spare.id },
      state: 'open',
    });
  });

  it('edits an imported listing: its details, its apply link and the page it is posted as', async () => {
    const edit = (await admin.get(`/admin/opportunities/${imported.id}/edit`).expect(200)).body as AdminOpportunityEdit;
    await mod.patch(`/admin/opportunities/${imported.id}`, bodyOf(edit)).expect(403);
    const bad = await admin.patch(`/admin/opportunities/${imported.id}`, bodyOf(edit, { title: 'Hi', remoteMode: 'hybrid', countryCode: null, applyUrl: 'not a link' })).expect(422);
    expect(Object.keys(bad.body.error.fields).sort()).toEqual(['applyUrl', 'countryCode', 'title']);
    await admin.patch(`/admin/opportunities/${imported.id}`, bodyOf(edit, { pageId: poster.id })).expect(422);

    const saved = (
      await admin
        .patch(
          `/admin/opportunities/${imported.id}`,
          bodyOf(edit, { title: 'Pan-African Policy Fellowship 2027', remoteMode: 'hybrid', countryCode: 'GH', city: 'Accra', compensation: 'USD 1,500 a month', applyUrl: 'fellows@baobab.example', pageId: baobab.id }),
        )
        .expect(200)
    ).body as AdminOpportunityEdit;
    expect(saved).toMatchObject({
      title: 'Pan-African Policy Fellowship 2027',
      remoteMode: 'hybrid',
      country: { code: 'GH' },
      city: 'Accra',
      compensation: 'USD 1,500 a month',
      applyUrl: 'mailto:fellows@baobab.example',
      page: { id: baobab.id, name: 'Baobab Institute' },
    });
    // Members see the change at once, on the same address.
    const seen = (await poster.get(`/opportunities/${imported.slug}`).expect(200)).body as OpportunityDetail;
    expect(seen).toMatchObject({ title: 'Pan-African Policy Fellowship 2027', page: { id: baobab.id }, applyUrl: 'mailto:fellows@baobab.example' });
    const [audit] = await t.db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.action, 'opportunity.updated'), eq(s.auditLog.targetId, imported.id)));
    expect(audit).toMatchObject({ actorId: admin.id });
    expect((audit!.after as { fields: string[] }).fields.sort()).toEqual(['applyUrl', 'city', 'compensation', 'countryCode', 'pageId', 'remoteMode', 'title']);
  });

  it('a deadline that has already passed may stay while other fields change; a new past date is refused', async () => {
    await t.db.update(s.opportunities).set({ deadline: inDays(-3) }).where(eq(s.opportunities.id, second.id));
    const edit = (await admin.get(`/admin/opportunities/${second.id}/edit`).expect(200)).body as AdminOpportunityEdit;
    expect(edit.state).toBe('expired');
    await admin.patch(`/admin/opportunities/${second.id}`, bodyOf(edit, { summary: 'Analyse trade data for the secretariat team.' })).expect(200);
    const refused = await admin.patch(`/admin/opportunities/${second.id}`, bodyOf(edit, { deadline: inDays(-1) })).expect(422);
    expect(refused.body.error.fields.deadline).toBeTruthy();
    const reopened = (await admin.patch(`/admin/opportunities/${second.id}`, bodyOf(edit, { deadline: inDays(30) })).expect(200)).body as AdminOpportunityEdit;
    expect(reopened.state).toBe('open');
  });

  it('edits a member’s listing too, but it keeps its poster', async () => {
    const edit = (await admin.get(`/admin/opportunities/${memberListing.id}/edit`).expect(200)).body as AdminOpportunityEdit;
    expect(edit).toMatchObject({ source: 'member', page: null, poster: { id: poster.id } });
    await admin.patch(`/admin/opportunities/${memberListing.id}`, bodyOf(edit, { pageId: baobab.id })).expect(422);
    const saved = (await admin.patch(`/admin/opportunities/${memberListing.id}`, bodyOf(edit, { organisation: 'Member Company Ltd' })).expect(200)).body as AdminOpportunityEdit;
    expect(saved).toMatchObject({ organisation: 'Member Company Ltd', page: null, poster: { id: poster.id } });
    // The member can still edit it afterwards.
    expect((await poster.get(`/opportunities/${memberListing.id}`).expect(200)).body.viewer.canManage).toBe(true);
  });

  it('lists the organisations the team runs with their listing counts, and edits one', async () => {
    await mod.get('/admin/opportunities/organisations').expect(403);
    const list = (await admin.get('/admin/opportunities/organisations').expect(200)).body as AdminOrganisations;
    // Charter Mission's own page isn't an organisation; the two team-run pages are, A–Z.
    expect(list.items.map((o) => o.name)).toEqual(['Baobab Inst.', 'Baobab Institute']);
    expect(list.items.find((o) => o.id === spare.id)).toMatchObject({ listings: 1, openListings: 1, status: 'active' });
    expect(list.items.find((o) => o.id === baobab.id)).toMatchObject({ listings: 1, openListings: 1, category: 'nonprofit' });

    await mod.patch(`/admin/opportunities/organisations/${baobab.id}`, { tagline: 'x' }).expect(403);
    await admin.patch(`/admin/opportunities/organisations/${official.id}`, { tagline: 'Not an organisation' }).expect(404);
    await admin.patch(`/admin/opportunities/organisations/${baobab.id}`, {}).expect(422);
    const clash = await admin.patch(`/admin/opportunities/organisations/${baobab.id}`, { name: 'baobab inst.' }).expect(422);
    expect(clash.body.error.fields.name).toContain('Baobab Inst.');
    await admin.patch(`/admin/opportunities/organisations/${baobab.id}`, { countryCode: 'QQ' }).expect(422);

    const [logo] = await t.db
      .insert(s.files)
      .values({ ownerId: admin.id, purpose: 'page_logo', mime: 'image/png', declaredMime: 'image/png', originalName: 'logo.png', sizeBytes: 100, storageKey: `uploads/page_logo/${admin.id}-baobab`, scanStatus: 'clean' })
      .returning();
    const saved = (
      await admin
        .patch(`/admin/opportunities/organisations/${baobab.id}`, { name: 'Baobab Policy Institute', website: 'https://baobab.example', countryCode: 'GH', city: 'Accra', tagline: 'Policy research for the continent', logoFileId: logo!.id })
        .expect(200)
    ).body as AdminOrganisationRow;
    expect(saved).toMatchObject({ name: 'Baobab Policy Institute', website: 'https://baobab.example', countryCode: 'GH', city: 'Accra', tagline: 'Policy research for the continent', listings: 1 });
    expect(saved.logoUrl).toContain(logo!.id);
    // The listing shows the page's new name; the "post as" list too.
    expect((await poster.get(`/opportunities/${imported.slug}`).expect(200)).body.page.name).toBe('Baobab Policy Institute');
    const postAs = (await admin.get('/admin/opportunities/pages').expect(200)).body as AdminOpportunityPages;
    expect(postAs.items.map((p) => p.name)).toContain('Baobab Policy Institute');
    // Taking the logo off.
    expect((await admin.patch(`/admin/opportunities/organisations/${baobab.id}`, { logoFileId: null }).expect(200)).body.logoUrl).toBeNull();
  });

  it('merges two pages for one organisation: moves the listings, then deletes the spare page', async () => {
    const stillUsed = await admin.delete(`/admin/opportunities/organisations/${spare.id}`).expect(409);
    expect(stillUsed.body.error.message).toContain('still has 1 opportunity');
    await mod.post(`/admin/opportunities/organisations/${spare.id}/move-listings`, { toPageId: baobab.id }).expect(403);
    await admin.post(`/admin/opportunities/organisations/${spare.id}/move-listings`, { toPageId: spare.id }).expect(422);
    await admin.post(`/admin/opportunities/organisations/${spare.id}/move-listings`, { toPageId: poster.id }).expect(422);
    const moved = (await admin.post(`/admin/opportunities/organisations/${spare.id}/move-listings`, { toPageId: baobab.id }).expect(200)).body;
    expect(moved).toEqual({ moved: 1 });
    expect((await poster.get(`/opportunities/${second.slug}`).expect(200)).body.page.id).toBe(baobab.id);

    await mod.delete(`/admin/opportunities/organisations/${spare.id}`).expect(403);
    await admin.delete(`/admin/opportunities/organisations/${official.id}`).expect(404);
    expect((await admin.delete(`/admin/opportunities/organisations/${spare.id}`).expect(200)).body).toEqual({ ok: true });
    const list = (await admin.get('/admin/opportunities/organisations').expect(200)).body as AdminOrganisations;
    expect(list.items.map((o) => ({ name: o.name, listings: o.listings }))).toEqual([{ name: 'Baobab Policy Institute', listings: 2 }]);
    await admin.get(`/pages/${spare.slug}`).expect(404);
  });
});
