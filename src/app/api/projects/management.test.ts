// @vitest-environment node
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import * as routes from './route';
import * as members from '../cast/[id]/route';
import { createProject, listProjects } from '@/lib/projectStore';
import { createMember, readRoster } from '@/lib/castStore';
import { listScreenTests, readScreenTestFile, saveScreenTest } from '@/lib/screenTestStore';
let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'eng007-api-')); vi.stubEnv('DIRECTOR_DATA_DIR', root); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });
const request = (body: unknown, url = 'http://x/api/projects') => new Request(url, { method: 'POST', body: JSON.stringify(body) });
it('renames and deletes projects through the API', async () => {
  const project = await createProject('Film');
  expect((await routes.PATCH(request({ id: project.id, name: 'New film' }))).status).toBe(200);
  expect((await listProjects()).projects[1].name).toBe('New film');
  expect((await routes.DELETE(request({ id: project.id }))).status).toBe(200);
  expect((await listProjects()).projects).toHaveLength(1);
});
it('returns 400 for invalid bodies and 404 for unknown projects', async () => {
  for (const body of [null, {}, { id: 'default', name: 1 }, { id: 'default', name: '' }]) expect((await routes.PATCH(request(body))).status).toBe(400);
  expect((await routes.PATCH(request({ id: 'missing', name: 'Film' }))).status).toBe(404);
  expect((await routes.DELETE(request({ id: 'missing' }))).status).toBe(404);
  expect((await routes.DELETE(request({}))).status).toBe(400);
  expect((await routes.PATCH(new Request('http://x/api/projects', { method: 'PATCH', body: '{' }))).status).toBe(400);
});
it('copies and moves members with destination URLs', async () => {
  await listProjects();
  const target = await createProject('Target');
  const member = await createMember('default', 'Asha');
  const ctx = { params: Promise.resolve({ id: member.id }) };
  const url = `http://x/api/cast/${member.id}?project=default`;
  const copy = await members.POST(request({ targetProjectId: target.id, mode: 'copy' }, url), ctx);
  expect(copy.status).toBe(201);
  expect((await copy.json()).name).toBe('Asha');
  expect(await readRoster('default')).toHaveLength(1);
  expect((await members.POST(request({ targetProjectId: target.id, mode: 'move' }, url), ctx)).status).toBe(201);
  expect(await readRoster('default')).toEqual([]);
  expect(await readRoster(target.id)).toHaveLength(2);
});
it('switches projects without renaming when the body also names a project', async () => {
  const film = await createProject('Film');
  await createProject('Other');
  const switched = await routes.PATCH(request({ activeId: film.id, id: 'default', name: 'Hijacked' }));
  expect(switched.status).toBe(200);
  expect(await switched.json()).toMatchObject({ id: film.id, name: 'Film' });
  expect((await listProjects()).activeId).toBe(film.id);
  expect((await listProjects()).projects.map(p => p.name)).toEqual(['Default', 'Film', 'Other']);

  const missing = await routes.PATCH(request({ activeId: 'no-such-project' }));
  expect(missing.status).toBe(404);
  expect((await missing.json()).error).toMatch(/not found/i);
  const after = await listProjects();
  expect(after.activeId).toBe(film.id);
  expect(after.projects.map(p => p.name)).toEqual(['Default', 'Film', 'Other']);
});

it('rejects invalid transfer requests', async () => {
  await listProjects();
  const member = await createMember('default', 'Asha');
  const ctx = { params: Promise.resolve({ id: member.id }) };
  const url = `http://x/api/cast/${member.id}?project=default`;
  for (const body of [null, {}, { targetProjectId: 'default', mode: 'copy' }, { targetProjectId: 'default', mode: 'bad' }]) expect((await members.POST(request(body, url), ctx)).status).toBe(400);
  expect((await members.POST(request({ targetProjectId: 'missing', mode: 'move' }, url), ctx)).status).toBe(404);
});
it('deleting a project removes its screen tests', async () => {
  await listProjects();
  const film = await createProject('Film');
  const image = 'data:image/png;base64,eA==';
  const meta = { prompt: 'p', model: 'm', inputs: { kind: 'edit' as const, cast: [], image: true } };
  const gone = [(await saveScreenTest(film.id, image, 0.01, meta)).file, (await saveScreenTest('default', image, 0.01, meta)).file];
  const other = await createProject('Other');
  const kept = await saveScreenTest(other.id, image, 0.01, meta);
  for (const id of [film.id, 'default']) {
    expect((await routes.DELETE(request({ id }))).status).toBe(200);
    expect(await listScreenTests(id)).toEqual([]);
  }
  const files = (await readdir(root, { recursive: true })).map((f) => path.basename(f));
  for (const file of gone) expect(files).not.toContain(file);
  expect(await listScreenTests(other.id)).toEqual([kept]);
  expect((await readScreenTestFile(other.id, kept.file)).toString()).toBe('x');
});
