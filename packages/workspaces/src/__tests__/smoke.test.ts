import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { IStoreAdapter } from '@fonderie/store';
import type { IWorkspace, IMember, IRole } from '../types';
import { NOTIFICATION_EVENT } from '@fonderie/events';
import { MESSAGE_KEYS } from '../config';

function makeStore(
	opts: {
		workspace?: IWorkspace | null;
		member?: IMember | null;
		workspaces?: IWorkspace[];
		roles?: IRole[];
		personalWorkspace?: IWorkspace | null;
	} = {},
): IStoreAdapter {
	const stub: IStoreAdapter = {
		query: async <T = unknown>(sql: string): Promise<T[]> => {
			// withWorkspace's one read: the workspace + membership + system roles.
			if (sql.includes('AS "isMember"')) {
				if (!opts.workspace) return [] as T[];
				return [{ ...opts.workspace, isMember: !!opts.member, systemRoles: [] }] as T[];
			}

			// findWorkspacesByUserId: the member's workspaces, oldest first.
			if (sql.includes('fonderie_workspaces w') && sql.includes('ORDER BY w.created_at')) {
				return (opts.workspaces ?? []) as T[];
			}

			// findWorkspaceById: the row with its default branch's profile joined.
			if (sql.includes('fonderie_workspaces w') && sql.includes('WHERE w.id = $1')) {
				if (!opts.workspace) return [] as T[];
				return [opts.workspace] as T[];
			}

			if (sql.includes('fonderie_role_user_workspaces') && sql.includes('LIMIT 1')) {
				if (!opts.member) return [] as T[];
				return [opts.member] as T[];
			}

			if (sql.includes('fonderie_roles') && sql.includes('is_system = true') && sql.includes('LIMIT 1')) {
				return [
					{ id: 'role-system-admin', name: 'ADMIN', isSystem: true, active: true, description: 'System administrator', workspaceId: null },
				] as unknown as T[];
			}

			if (sql.includes('fonderie_roles') && sql.includes('ORDER BY')) {
				return (opts.roles ?? []) as T[];
			}

			// findPersonalWorkspace: SELECT ... WHERE owner_id = $1 AND is_personal = true
			if (sql.includes('fonderie_workspaces') && sql.includes('is_personal = true')) {
				if (!opts.personalWorkspace) return [] as T[];
				return [opts.personalWorkspace] as T[];
			}

			// createPersonalWorkspace: INSERT ... ON CONFLICT (owner_id) WHERE is_personal = true
			if (sql.includes('INSERT INTO fonderie_workspaces') && sql.includes('ON CONFLICT (owner_id)')) {
				if (!opts.personalWorkspace) return [] as T[];
				return [opts.personalWorkspace] as T[];
			}

			// INSERT INTO fonderie_workspaces → createWorkspace
			if (sql.includes('INSERT INTO fonderie_workspaces')) {
				if (!opts.workspace) return [] as T[];
				return [opts.workspace] as T[];
			}

			// INSERT INTO fonderie_roles → createRole
			if (sql.includes('INSERT INTO fonderie_roles')) {
				const wsId = opts.personalWorkspace?.id ?? opts.workspace?.id ?? 'ws-1';
				return [
					{
						id: 'role-1',
						name: 'ADMIN',
						isSystem: false,
						active: true,
						description: null,
						workspaceId: wsId,
					},
				] as unknown as T[];
			}

			// INSERT INTO fonderie_role_user_workspaces → addMember (void)
			if (sql.includes('INSERT INTO fonderie_role_user_workspaces')) {
				return [] as T[];
			}

			// UPDATE fonderie_workspaces → updateWorkspace
			if (sql.includes('UPDATE fonderie_workspaces') && sql.includes('RETURNING')) {
				if (!opts.workspace) return [] as T[];
				return [opts.workspace] as T[];
			}

			return [] as T[];
		},
		transaction: async (fn) => fn(stub),
	};
	return stub;
}

const WS: IWorkspace = {
	id: 'ws-1',
	name: 'Acme',
	slug: 'acme',
	type: 'ORGANIZATION',
	description: null,
	plan: 'free',
	ownerId: 'user-1',
	isPersonal: false,
	motto: null,
	phone: null,
	businessType: null,
	address: null,
	legalName: null,
	email: null,
	website: null,
	logoUrl: null,
	taxRegistrations: null,
	languages: null,
	archivedAt: null,
	archivedBy: null,
	createdAt: new Date().toISOString(),
	updatedAt: null,
};

const MEMBER: IMember = {
	userId: 'user-1',
	workspaceId: 'ws-1',
	roleId: 'r-1',
	roleName: 'ADMIN',
	firstName: null,
	lastName: null,
	email: null,
	profileImageUrl: null,
	confirmed: true,
	createdAt: new Date().toISOString(),
};

// ── findWorkspaceById ────────────────────────────────────────────

test('findWorkspaceById: returns workspace when found', async () => {
	const { findWorkspaceById } = await import('../services/workspaces');
	const result = await findWorkspaceById('ws-1', makeStore({ workspace: WS }));
	assert.equal(result?.id, 'ws-1');
	assert.equal(result?.name, 'Acme');
	assert.equal(result?.type, 'ORGANIZATION');
});

test('findWorkspaceById: returns null when not found', async () => {
	const { findWorkspaceById } = await import('../services/workspaces');
	const result = await findWorkspaceById('ws-missing', makeStore({ workspace: null }));
	assert.equal(result, null);
});

// ── getMember ────────────────────────────────────────────────────

test('getMember: returns member when found', async () => {
	const { getMember } = await import('../services/members');
	const result = await getMember('user-1', 'ws-1', makeStore({ member: MEMBER }));
	assert.equal(result?.roleName, 'ADMIN');
	assert.equal(result?.confirmed, true);
});

test('getMember: returns null when not a member', async () => {
	const { getMember } = await import('../services/members');
	const result = await getMember('user-2', 'ws-1', makeStore({ member: null }));
	assert.equal(result, null);
});

// ── listWorkspaceRoles ───────────────────────────────────────────

test('listWorkspaceRoles: returns roles for workspace', async () => {
	const { listWorkspaceRoles } = await import('../services/roles');
	const roles: IRole[] = [
		{
			id: 'r-1',
			name: 'ADMIN',
			isSystem: false,
			active: true,
			description: null,
			workspaceId: 'ws-1',
		},
		{
			id: 'r-2',
			name: 'GUEST',
			isSystem: true,
			active: true,
			description: null,
			workspaceId: null,
		},
	];
	const result = await listWorkspaceRoles('ws-1', makeStore({ roles }));
	assert.equal(result.length, 2);
});

// ── toWorkspaceDTO ───────────────────────────────────────────────

test('toWorkspaceDTO: maps all fields correctly', async () => {
	const { toWorkspaceDTO } = await import('../dtos/workspace');
	const dto = toWorkspaceDTO(WS);
	assert.equal(dto.id, 'ws-1');
	assert.equal(dto.type, 'ORGANIZATION');
	assert.equal(dto.isArchived, false);
	assert.equal(dto.archivedAt, '');
});

// ── WorkspacesModule shape ───────────────────────────────────────

test('WorkspacesModule: satisfies IFonderieModule interface', async () => {
	const { WorkspacesModule } = await import('../module');
	const mod = new WorkspacesModule(makeStore({}));
	assert.equal(mod.name, '@fonderie/workspaces');
	assert.ok(typeof mod.install === 'function');
});

test('buildWorkspaceRoutes: config.routes overrides path (e.g. PUT /workspaces/:id)', async () => {
	const { buildWorkspaceRoutes } = await import('../routes');
	const routes = buildWorkspaceRoutes(makeStore({}), {
		// client-style: update via a path id (wsCtx resolves :id natively)
		routes: { updateWorkspace: '/workspaces/:id' },
	});
	const has = (m: string, p: string) => routes.some(([mm, pp]) => mm === m && pp === p);
	assert.ok(has('PUT', '/workspaces/:id'), 'updateWorkspace path overridden to /workspaces/:id');
	assert.ok(!has('PUT', '/workspaces'), 'default update path replaced');
	// unset routes keep defaults
	assert.ok(has('GET', '/workspaces/:id'), 'getWorkspace keeps default');
	assert.ok(has('POST', '/workspaces'), 'createWorkspace keeps default');
});

test('WorkspacesModule: does NOT hard-depend on billing (boots without it)', async () => {
	const { WorkspacesModule } = await import('../module');
	const mod = new WorkspacesModule(makeStore({}));
	// FonderieApp.boot() topoSort throws if a listed dep is not registered.
	// billing is optional (seat limits via ctx.meta['billing']); only auth is hard.
	assert.deepEqual(mod.deps, ['@fonderie/auth']);
	assert.ok(!mod.deps.includes('@fonderie/billing'), 'billing must not be a hard dependency');
});

// ── Ctx helper ───────────────────────────────────────────────────

function makeCtx(
	opts: {
		user?: { id: string; email: string } | null;
		workspace?: IWorkspace | null;
		params?: Record<string, string>;
		header?: Record<string, string>;
		body?: Record<string, unknown>;
	} = {},
): any {
	return {
		user: 'user' in opts ? opts.user : null,
		workspace: 'workspace' in opts ? opts.workspace : null,
		tenant: null,
		meta: {
			body: opts.body ?? {},
			params: opts.params ?? {},
		},
		request: new Request('http://localhost/', {
			headers: opts.header ?? {},
		}),
	};
}

// ── withWorkspace ────────────────────────────────────

test('workspaceContext: calls next when no workspace ID in request', async () => {
	const { withWorkspace } = await import('../middlewares/workspace-context');
	const middleware = withWorkspace(makeStore({ workspace: WS }));
	let called = false;
	await middleware(makeCtx({ user: { id: 'user-1', email: 'a@b.com' } }), async () => {
		called = true;
		return Response.json({});
	});
	assert.ok(called);
});

test('workspaceContext: 404 when workspace not found', async () => {
	const { withWorkspace } = await import('../middlewares/workspace-context');
	const middleware = withWorkspace(makeStore({ workspace: null }));
	const response = await middleware(
		makeCtx({
			header: { 'x-workspace-id': 'ws-missing' },
			user: { id: 'user-1', email: 'a@b.com' },
		}),
		async () => Response.json({}),
	);
	assert.equal(response?.status, 404);
});

test('workspaceContext: 403 when user is not a member', async () => {
	const { withWorkspace } = await import('../middlewares/workspace-context');
	const middleware = withWorkspace(makeStore({ workspace: WS, member: null }));
	const response = await middleware(
		makeCtx({ header: { 'x-workspace-id': 'ws-1' }, user: { id: 'stranger', email: 'x@b.com' } }),
		async () => Response.json({}),
	);
	assert.equal(response?.status, 403);
});

test('workspaceContext: resolves workspace and calls next when member found', async () => {
	const { withWorkspace } = await import('../middlewares/workspace-context');
	const middleware = withWorkspace(makeStore({ workspace: WS, member: MEMBER }));
	let called = false;
	await middleware(
		makeCtx({ header: { 'x-workspace-id': 'ws-1' }, user: { id: 'user-1', email: 'a@b.com' } }),
		async () => {
			called = true;
			return Response.json({});
		},
	);
	assert.ok(called);
});

// ── workspaceController ───────────────────────────────────────────

test('listWorkspaces: 401 when not authenticated', async () => {
	const { workspaceController } = await import('../controllers/workspace.controller');
	const ctrl = workspaceController(makeStore({ workspaces: [WS] }), {});
	const response = await ctrl.list(makeCtx({ user: null }));
	assert.equal(response.status, 401);
});

test('listWorkspaces: 200 with workspaces array', async () => {
	const { workspaceController } = await import('../controllers/workspace.controller');
	const ctrl = workspaceController(makeStore({ workspaces: [WS] }), {});
	const response = await ctrl.list(makeCtx({ user: { id: 'user-1', email: 'a@b.com' } }));
	assert.equal(response.status, 200);
	const body = (await response.json()) as any;
	assert.equal(body.reason, 'WORKSPACES_FETCHED');
	assert.ok(Array.isArray(body.result.workspaces));
	assert.equal(body.result.workspaces.length, 1);
	assert.equal(body.result.workspaces[0].id, 'ws-1');
});

test('createWorkspace: 422 when name is missing', async () => {
	const { workspaceController } = await import('../controllers/workspace.controller');
	const ctrl = workspaceController(makeStore({ workspace: WS }), {});
	const response = await ctrl.create(
		makeCtx({ user: { id: 'user-1', email: 'a@b.com' }, body: {} }),
	);
	assert.equal(response.status, 422);
});

test('createWorkspace: 201 with workspace DTO', async () => {
	const { workspaceController } = await import('../controllers/workspace.controller');
	const ctrl = workspaceController(makeStore({ workspace: WS }), {});
	const response = await ctrl.create(
		makeCtx({
			user: { id: 'user-1', email: 'a@b.com' },
			body: { name: 'Acme Corp' },
		}),
	);
	assert.equal(response.status, 201);
	const body = (await response.json()) as any;
	assert.equal(body.reason, 'WORKSPACE_CREATED');
	assert.ok(body.result.workspace);
	assert.equal(body.result.workspace.id, 'ws-1');
	assert.equal(body.result.workspace.name, 'Acme');
	assert.ok(typeof body.result.workspace.isArchived === 'boolean');
});

test('updateWorkspace: 200 with updated workspace DTO', async () => {
	const { workspaceController } = await import('../controllers/workspace.controller');
	const updated = { ...WS, name: 'Acme Updated' };
	const ctrl = workspaceController(makeStore({ workspace: updated }), {});
	const response = await ctrl.update(
		makeCtx({
			workspace: WS,
			body: { name: 'Acme Updated' },
		}),
	);
	assert.equal(response.status, 200);
	const body = (await response.json()) as any;
	assert.equal(body.reason, 'WORKSPACE_UPDATED');
	assert.equal(body.result.workspace.name, 'Acme Updated');
	assert.ok(typeof body.result.workspace.isArchived === 'boolean');
});

test('getWorkspace: 404 when workspace not on ctx', async () => {
	const { workspaceController } = await import('../controllers/workspace.controller');
	const ctrl = workspaceController(makeStore(), {});
	const response = await ctrl.get(makeCtx({ workspace: null }));
	assert.equal(response.status, 404);
});

test('getWorkspace: 200 with workspace DTO', async () => {
	const { workspaceController } = await import('../controllers/workspace.controller');
	const ctrl = workspaceController(makeStore(), {});
	const response = await ctrl.get(makeCtx({ workspace: WS }));
	assert.equal(response.status, 200);
	const body = (await response.json()) as any;
	assert.equal(body.reason, 'WORKSPACE_FETCHED');
	assert.equal(body.result.workspace.id, 'ws-1');
	assert.equal(body.result.workspace.isArchived, false);
});

// ── Personal workspace guards ────────────────────────────────────

const PERSONAL_WS: IWorkspace = {
	...WS,
	id: 'ws-personal',
	slug: 'user-1-personal',
	type: 'PERSONAL',
	isPersonal: true,
};

test('archive: 403 FORBIDDEN on personal workspace', async () => {
	const { workspaceController } = await import('../controllers/workspace.controller');
	const ctrl = workspaceController(makeStore(), {});
	const response = await ctrl.archive(
		makeCtx({ workspace: PERSONAL_WS, user: { id: 'user-1', email: 'a@b.com' } }),
	);
	assert.equal(response.status, 403);
	const body = (await response.json()) as any;
	assert.equal(body.reason, 'FORBIDDEN');
});

test('create: 422 when type is PERSONAL', async () => {
	const { workspaceController } = await import('../controllers/workspace.controller');
	const ctrl = workspaceController(makeStore(), {});
	const response = await ctrl.create(
		makeCtx({
			user: { id: 'user-1', email: 'a@b.com' },
			body: { name: 'My WS', type: 'PERSONAL' },
		}),
	);
	assert.equal(response.status, 422);
	const body = (await response.json()) as any;
	assert.equal(body.reason, 'INVALID_PARAMETER');
});

test('invite: 403 FORBIDDEN on personal workspace', async () => {
	const { invitationController } = await import('../controllers/invitation.controller');
	const ctrl = invitationController(makeStore(), '7d');
	const response = await ctrl.invite(
		makeCtx({
			workspace: PERSONAL_WS,
			user: { id: 'user-1', email: 'a@b.com' },
			body: { email: 'guest@example.com' },
		}),
	);
	assert.equal(response.status, 403);
	const body = (await response.json()) as any;
	assert.equal(body.reason, 'FORBIDDEN');
});

test('member.remove: 403 FORBIDDEN on personal workspace', async () => {
	const { memberController } = await import('../controllers/member.controller');
	const ctrl = memberController(makeStore());
	const response = await ctrl.remove(
		makeCtx({
			workspace: PERSONAL_WS,
			user: { id: 'user-1', email: 'a@b.com' },
			params: { userId: 'user-2' },
		}),
	);
	assert.equal(response.status, 403);
	const body = (await response.json()) as any;
	assert.equal(body.reason, 'FORBIDDEN');
});

// ── DMZ fallback ─────────────────────────────────────────────────

test('workspaceContext DMZ: sets ctx.workspace to personal when no header and user has personal ws', async () => {
	const { withWorkspace } = await import('../middlewares/workspace-context');
	const middleware = withWorkspace(makeStore({ personalWorkspace: PERSONAL_WS }));
	const ctx = makeCtx({ user: { id: 'user-1', email: 'a@b.com' } });
	let wsAfter = null as IWorkspace | null;
	await middleware(ctx, async () => {
		wsAfter = ctx.workspace;
		return Response.json({});
	});
	assert.equal((wsAfter as IWorkspace | null)?.id, 'ws-personal');
});

test('workspaceContext DMZ: next is still called when no personal workspace found', async () => {
	const { withWorkspace } = await import('../middlewares/workspace-context');
	const middleware = withWorkspace(makeStore({ personalWorkspace: null }));
	let called = false;
	await middleware(makeCtx({ user: { id: 'user-1', email: 'a@b.com' } }), async () => {
		called = true;
		return Response.json({});
	});
	assert.ok(called);
});

// ── Personal workspace provisioning ──────────────────────────────

test('WorkspacesModule: provisions personal workspace on user.registered via bus', async () => {
	const { WorkspacesModule } = await import('../module');

	let registeredHandler: ((payload: any) => Promise<void>) | undefined;
	const fakeBus = {
		on: (type: string, handler: any) => {
			if (type === 'fonderie.user.registered') registeredHandler = handler;
		},
		emit: async () => {},
	} as any;

	const queriedSql: string[] = [];
	const innerStore = makeStore({ personalWorkspace: PERSONAL_WS });
	const makeTracking = (): IStoreAdapter => ({
		query: async <T = unknown>(sql: string, params?: unknown[]) => {
			queriedSql.push(sql);
			return innerStore.query<T>(sql, params);
		},
		transaction: async (fn) => fn(makeTracking()),
	});
	const trackedStore = makeTracking();

	const fakeApp = { use: () => {}, addRoute: () => {} } as any;
	const mod = new WorkspacesModule(trackedStore, {}, fakeBus);
	mod.install(fakeApp);

	assert.ok(
		typeof registeredHandler === 'function',
		'handler must be registered for user.registered',
	);

	await registeredHandler!({ userId: 'user-1', firstName: 'Jane', lastName: 'Doe' });

	assert.ok(
		queriedSql.some(
			(s) => s.includes('INSERT INTO fonderie_workspaces') && s.includes('is_personal'),
		),
		'should insert personal workspace',
	);
	assert.ok(
		queriedSql.some((s) => s.includes('fonderie_roles') && s.includes('is_system = true')),
		'should look up system ADMIN role',
	);
	assert.ok(
		queriedSql.some((s) => s.includes('INSERT INTO fonderie_role_user_workspaces')),
		'should add owner as member',
	);
});

test('WorkspacesModule: skips provisioning when personalWorkspace config is false', async () => {
	const { WorkspacesModule } = await import('../module');

	let registeredHandler: (() => void) | undefined;
	const fakeBus = {
		on: (t: string, h: any) => {
			if (t === 'fonderie.user.registered') registeredHandler = h;
		},
	} as any;

	const fakeApp = { use: () => {}, addRoute: () => {} } as any;
	const mod = new WorkspacesModule(makeStore(), { personalWorkspace: false }, fakeBus);
	mod.install(fakeApp);

	assert.equal(
		registeredHandler,
		undefined,
		'no handler should be registered when personalWorkspace is false',
	);
});

test('WorkspacesModule: idempotent — no error when personal workspace already exists', async () => {
	const { WorkspacesModule } = await import('../module');

	let registeredHandler: ((payload: any) => Promise<void>) | undefined;
	const fakeBus = {
		on: (type: string, handler: any) => {
			if (type === 'fonderie.user.registered') registeredHandler = handler;
		},
		emit: async () => {},
	} as any;

	// personalWorkspace: null simulates ON CONFLICT DO NOTHING returning no row
	const fakeApp = { use: () => {}, addRoute: () => {} } as any;
	const mod = new WorkspacesModule(makeStore({ personalWorkspace: null }), {}, fakeBus);
	mod.install(fakeApp);

	await assert.doesNotReject(() => registeredHandler!({ userId: 'user-1' }));
});

// ── Invitation NOTIFICATION_EVENT ────────────────────────────────

test('invite: emits NOTIFICATION_EVENT with workspaceInvitation payload', async () => {
	const { invitationController } = await import('../controllers/invitation.controller');

	const FAKE_INVITATION = {
		id: 'inv-1',
		workspaceId: 'ws-1',
		email: 'guest@example.com',
		roleId: 'r-1',
		token: 'tok-abc',
		pin: '654321',
		status: 'PENDING',
		expiresAt: new Date().toISOString(),
		createdAt: new Date().toISOString(),
	};

	const invStore: IStoreAdapter = {
		query: async <T = unknown>(sql: string): Promise<T[]> => {
			// r-1 is an assignable (workspace-local, non-system) role
			if (sql.includes('is_system = false') && sql.includes('ANY($1)'))
				return [{ id: 'r-1' }] as unknown as T[];
			if (sql.includes('fonderie_workspace_invitations'))
				return [FAKE_INVITATION] as unknown as T[];
			return [] as T[];
		},
		transaction: async (fn) => fn(invStore),
	};

	const emitted: { type: string; payload: unknown }[] = [];
	const fakeBus = {
		emit: async (type: string, payload: unknown) => {
			emitted.push({ type, payload });
		},
	} as any;

	const ctrl = invitationController(invStore, '7d', fakeBus);
	const response = await ctrl.invite(
		makeCtx({
			workspace: WS,
			user: { id: 'user-1', email: 'a@b.com' },
			body: { email: 'guest@example.com', roleId: 'r-1' },
		}),
	);

	assert.equal(response.status, 201);
	assert.equal(emitted.length, 1);
	assert.equal(emitted[0]?.type, NOTIFICATION_EVENT);
	const p = emitted[0]?.payload as any;
	assert.equal(p.type, MESSAGE_KEYS.workspaceInvitation);
	assert.equal(p.recipient.email, 'guest@example.com');
	assert.ok(typeof p.data.pin === 'string');
	assert.ok(typeof p.data.token === 'string');
});

// ── migration: importWorkspace / importMembership ────────────────

test('importWorkspace: preserves supplied identity, stringifies jsonb, omits rest', async () => {
	const { importWorkspace } = await import('../migrate');
	// Every query, in order: the insert comes first, then the default branch
	// (migration 011) is looked up / created for the imported workspace.
	const calls: Array<{ sql: string; params: unknown[] }> = [];
	const store: IStoreAdapter = {
		query: async <T = unknown>(q: string, p?: unknown[]): Promise<T[]> => {
			calls.push({ sql: q, params: p ?? [] });
			return [{ id: (p?.[0] as string) ?? 'gen' }] as unknown as T[];
		},
		transaction: async (fn) => fn(store),
	};
	const createdAt = new Date('2020-01-01T00:00:00Z');
	const res = await importWorkspace(store, {
		id: '22222222-2222-2222-2222-222222222222',
		name: 'Acme',
		slug: 'acme',
		ownerId: '11111111-1111-1111-1111-111111111111',
		settings: { theme: 'dark' },
		createdAt,
	});
	assert.equal(res.id, '22222222-2222-2222-2222-222222222222');
	const { sql, params } = calls[0]!;
	assert.match(sql, /INSERT INTO fonderie_workspaces \(id, name, slug, owner_id, settings, created_at\)/);
	assert.ok(calls.some((c) => c.sql.includes('fonderie_workspace_branches') && c.sql.includes('is_default')), 'looks up the default branch');
	assert.deepEqual(params, [
		'22222222-2222-2222-2222-222222222222',
		'Acme',
		'acme',
		'11111111-1111-1111-1111-111111111111',
		'{"theme":"dark"}', // jsonb stringified
		createdAt,
	]);
	assert.doesNotMatch(sql, /type|plan|is_personal|motto/);
});

test('importWorkspace: omitting id lets the table generate one', async () => {
	const { importWorkspace } = await import('../migrate');
	let sql = '';
	const store: IStoreAdapter = {
		query: async <T = unknown>(q: string): Promise<T[]> => {
			sql = q;
			return [{ id: 'gen-uuid' }] as unknown as T[];
		},
		transaction: async (fn) => fn(store),
	};
	const res = await importWorkspace(store, { name: 'X', slug: 'x', ownerId: 'u-1' });
	assert.equal(res.id, 'gen-uuid');
	assert.doesNotMatch(sql, /\(id,/);
});

test('importMembership: inserts the join replay-safely, confirmed defaults true', async () => {
	const { importMembership } = await import('../migrate');
	let sql = '';
	let params: unknown[] = [];
	const store: IStoreAdapter = {
		query: async <T = unknown>(q: string, p?: unknown[]): Promise<T[]> => {
			sql = q;
			params = p ?? [];
			return [] as unknown as T[];
		},
		transaction: async (fn) => fn(store),
	};
	await importMembership(store, {
		userId: '11111111-1111-1111-1111-111111111111',
		workspaceId: '22222222-2222-2222-2222-222222222222',
		roleId: 'role-admin',
	});
	assert.match(sql, /INSERT INTO fonderie_role_user_workspaces \(user_id, workspace_id, role_id, confirmed\)/);
	assert.match(sql, /ON CONFLICT \(user_id, workspace_id, role_id\) DO NOTHING/);
	assert.deepEqual(params, [
		'11111111-1111-1111-1111-111111111111',
		'22222222-2222-2222-2222-222222222222',
		'role-admin',
		true,
	]);
});

test('importRole: preserves id, scopes to workspace, omits defaults', async () => {
	const { importRole } = await import('../migrate');
	// Every query, in order: the insert comes first, then the default branch
	// (migration 011) is looked up / created for the imported workspace.
	const calls: Array<{ sql: string; params: unknown[] }> = [];
	const store: IStoreAdapter = {
		query: async <T = unknown>(q: string, p?: unknown[]): Promise<T[]> => {
			calls.push({ sql: q, params: p ?? [] });
			return [{ id: (p?.[0] as string) ?? 'gen' }] as unknown as T[];
		},
		transaction: async (fn) => fn(store),
	};
	const res = await importRole(store, {
		id: '33333333-3333-3333-3333-333333333333',
		name: 'Dispatcher',
		workspaceId: '22222222-2222-2222-2222-222222222222',
	});
	assert.equal(res.id, '33333333-3333-3333-3333-333333333333');
	const { sql, params } = calls[0]!;
	assert.match(sql, /INSERT INTO fonderie_roles \(id, name, workspace_id\)/);
	assert.deepEqual(params, [
		'33333333-3333-3333-3333-333333333333',
		'Dispatcher',
		'22222222-2222-2222-2222-222222222222',
	]);
	assert.doesNotMatch(sql, /is_system|active|description/);
});

// ── C3: cross-module erasure (memberships) ──────────────────────────────
import { deleteUserData as delUser } from '../retention';
import type { IStoreAdapter as IStoreC3 } from '@fonderie/store';

test('deleteUserData: removes a user\'s role/membership rows and returns count', async () => {
	let captured: { sql: string; params: unknown[] } | null = null;
	const store: IStoreC3 = {
		query: async <T = unknown>(sql: string, params?: unknown[]) => {
			captured = { sql, params: params ?? [] };
			return [{ user_id: 'u1' }, { user_id: 'u1' }] as unknown as T[];
		},
		transaction: async (fn) => fn(store),
	};
	const n = await delUser(store, 'u1');
	assert.equal(n, 2);
	assert.match(captured!.sql, /DELETE FROM fonderie_role_user_workspaces WHERE user_id = \$1/);
	assert.deepEqual(captured!.params, ['u1']);
});

// ── DTO date serialization ───────────────────────────────────────
// In production the pg driver returns TIMESTAMPTZ columns as Date objects
// (no setTypeParser override exists); stringOrEmpty turned every one of
// them into '' on the wire. These tests feed Dates — the real row shape —
// and pin the ISO-string contract the client types declare.

test('toWorkspaceDTO: serializes Date timestamps as ISO strings, not empty strings', async () => {
	const { toWorkspaceDTO } = await import('../dtos/workspace');
	const at = new Date('2026-09-05T10:00:00.000Z');
	const dto = toWorkspaceDTO({
		...WS,
		createdAt: at,
		updatedAt: at,
		archivedAt: at,
	} as never);
	assert.equal(dto.createdAt, '2026-09-05T10:00:00.000Z');
	assert.equal(dto.updatedAt, '2026-09-05T10:00:00.000Z');
	assert.equal(dto.archivedAt, '2026-09-05T10:00:00.000Z');
	assert.equal(dto.isArchived, true);
	// Non-archived: null stays an empty string, isArchived false.
	const live = toWorkspaceDTO({ ...WS, archivedAt: null } as never);
	assert.equal(live.archivedAt, '');
	assert.equal(live.isArchived, false);
});

test('toMemberDTO: serializes the Date join timestamp as an ISO string', async () => {
	const { toMemberDTO } = await import('../dtos/workspace');
	const dto = toMemberDTO({
		userId: 'u1',
		workspaceId: 'w1',
		roleId: 'r1',
		roleName: 'ADMIN',
		confirmed: true,
		createdAt: new Date('2026-09-05T10:00:00.000Z'),
	} as never);
	assert.equal(dto.createdAt, '2026-09-05T10:00:00.000Z');
});

test('toInvitationDTO: serializes Date expiry and creation as ISO strings', async () => {
	const { toInvitationDTO } = await import('../dtos/workspace');
	const dto = toInvitationDTO({
		id: 'i1',
		workspaceId: 'w1',
		email: 'a@b.com',
		roleId: 'r1',
		token: 't',
		status: 'PENDING',
		expiresAt: new Date('2026-09-12T10:00:00.000Z'),
		createdAt: new Date('2026-09-05T10:00:00.000Z'),
	} as never);
	assert.equal(dto.expiresAt, '2026-09-12T10:00:00.000Z');
	assert.equal(dto.createdAt, '2026-09-05T10:00:00.000Z');
});

// ── audit closeout: address schema + archivedBy ──────────────────

test('updateWorkspaceSchema: validates the REAL address fields (state/zip), strips unknowns', async () => {
	const { updateWorkspaceSchema } = await import('../schemas');
	const ok = updateWorkspaceSchema.safeParse({
		address: { line1: '1 Main', city: 'Montreal', state: 'QC', zip: 'H2X 1Y4', country: 'CA' },
	});
	assert.equal(ok.success, true);
	// The old schema validated region/postalCode — names nothing wrote —
	// while state/zip rode through .passthrough() unvalidated.
	const oversized = updateWorkspaceSchema.safeParse({ address: { state: 'x'.repeat(101) } });
	assert.equal(oversized.success, false);
	const stripped = updateWorkspaceSchema.parse({ address: { state: 'QC', region: 'legacy' } });
	assert.equal((stripped.address as Record<string, unknown>)['region'], undefined);
});

test('toWorkspaceDTO: exposes archivedBy alongside isArchived/archivedAt', async () => {
	const { toWorkspaceDTO } = await import('../dtos/workspace');
	const dto = toWorkspaceDTO({ ...WS, archivedBy: 'user-9' } as never);
	assert.equal(dto.archivedBy, 'user-9');
	const live = toWorkspaceDTO({ ...WS, archivedBy: null } as never);
	assert.equal(live.archivedBy, '');
});

// ── toMemberDTO identity (member-list rendering) ──

test('toMemberDTO: carries identity so a member list is renderable', async () => {
	const { toMemberDTO } = await import('../dtos/workspace');

	const dto = toMemberDTO({
		userId: 'u1',
		workspaceId: 'w1',
		roleId: 'r1',
		roleName: 'admin',
		confirmed: true,
		createdAt: '2026-01-01T00:00:00Z',
		firstName: 'Alex',
		lastName: 'Rivera',
		email: 'alex@example.com',
		profileImageUrl: 'https://cdn.example.com/a.png',
	});

	// These four were previously dropped, which left clients with nothing to
	// display but a user id. GET /workspaces/members is the only call a team
	// screen makes, so it has to carry them.
	assert.equal(dto.email, 'alex@example.com');
	assert.equal(dto.firstName, 'Alex');
	assert.equal(dto.lastName, 'Rivera');
	assert.equal(dto.profileImageUrl, 'https://cdn.example.com/a.png');

	assert.equal(dto.userId, 'u1');
	assert.equal(dto.roleName, 'admin');
	assert.equal(dto.confirmed, true);
});

test('toMemberDTO: a member with no profile becomes empty strings, never undefined', async () => {
	const { toMemberDTO } = await import('../dtos/workspace');

	// The users join is a LEFT JOIN, so every identity field can come back null.
	const dto = toMemberDTO({
		userId: 'u2',
		workspaceId: 'w1',
		roleId: 'r1',
		roleName: 'member',
		confirmed: false,
		createdAt: '2026-01-01T00:00:00Z',
		firstName: null,
		lastName: null,
		email: null,
		profileImageUrl: null,
	});

	assert.equal(dto.email, '');
	assert.equal(dto.firstName, '');
	assert.equal(dto.lastName, '');
	assert.equal(dto.profileImageUrl, '');
});

// ── Security: role-assignment privilege escalation (C2) ──────────────
// Any workspace member could hit POST /workspaces/members/:userId/roles with an
// arbitrary roleId. Assigning the seeded system ADMIN role would grant the
// super-role bypass; assigning a foreign workspace's role id is cross-tenant.
// addRoleToMember now only inserts for a same-workspace, non-system role.

// Captures the SQL + params of the single query a service issues, and lets the
// test choose what the "insert ... returning" yields (row = assigned).
function captureStore(rows: unknown[] = []) {
	const state = { sql: '', params: [] as unknown[] };
	const store = {
		query: async (sql: string, params?: unknown[]) => {
			state.sql = sql;
			state.params = params ?? [];
			return rows;
		},
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	return { store, state };
}

test('addRoleToMember: guarded insert is scoped to a workspace-local, non-system role', async () => {
	const { addRoleToMember } = await import('../services/members');
	const { store, state } = captureStore([{ user_id: 'user-2' }]);
	const assigned = await addRoleToMember('user-2', 'ws-1', 'r-local', store);
	assert.equal(assigned, 'assigned');
	assert.match(state.sql, /WHERE EXISTS/i);
	assert.match(state.sql, /is_system\s*=\s*false/i);
	assert.match(state.sql, /workspace_id\s*=\s*\$2/i);
	assert.deepEqual(state.params, ['user-2', 'ws-1', 'r-local']);
});

test('addRoleToMember: returns false when the role is not assignable (no row inserted)', async () => {
	const { addRoleToMember } = await import('../services/members');
	// A member (the lock finds their row), but EXISTS is false → no RETURNING row.
	const store = {
		query: async (sql: string) => (/FOR UPDATE/.test(sql) ? [{ roleId: 'r-guest' }] : []),
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	assert.equal(await addRoleToMember('user-2', 'ws-1', 'role-system-admin', store), 'invalid-role');
	// …and someone who is not (or no longer) a member gets no role at all.
	const { store: empty } = captureStore([]);
	assert.equal(await addRoleToMember('user-2', 'ws-1', 'r-local', empty), 'not-member');
});

test('member.addRole: 422 INVALID_ROLE when the role is a system/foreign role', async () => {
	const { memberController } = await import('../controllers/member.controller');
	// user-2 IS a member (the membership read answers); the guarded role
	// insert matches nothing because the role is not assignable.
	const store = {
		query: async (sql: string) => (/FOR UPDATE/.test(sql) ? [{ roleId: 'r-guest' }] : []),
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	const ctrl = memberController(store);
	const res = await ctrl.addRole(
		makeCtx({
			workspace: WS,
			user: { id: 'user-1', email: 'a@b.com' },
			params: { userId: 'user-2' },
			body: { roleId: 'role-system-admin' },
		}),
	);
	assert.equal(res.status, 422);
	const body = (await res.json()) as any;
	assert.equal(body.reason, 'INVALID_ROLE');
});

test('member.addRole: 200 ROLE_ASSIGNED when the role is assignable', async () => {
	const { memberController } = await import('../controllers/member.controller');
	const { store } = captureStore([{ user_id: 'user-2' }]);
	const ctrl = memberController(store);
	const res = await ctrl.addRole(
		makeCtx({
			workspace: WS,
			user: { id: 'user-1', email: 'a@b.com' },
			params: { userId: 'user-2' },
			body: { roleId: 'r-local' },
		}),
	);
	assert.equal(res.status, 200);
	const body = (await res.json()) as any;
	assert.equal(body.reason, 'ROLE_ASSIGNED');
});

// ── Security: role IDOR — cross-workspace read/mutate (C4) ───────────
// getRoleById and updateRole took only the role id, so a member of workspace A
// could read or rename/deactivate workspace B's roles. Both are now scoped.

test('getRoleById: lookup is scoped to workspace-or-system', async () => {
	const { getRoleById } = await import('../services/roles');
	const { store, state } = captureStore([]);
	const role = await getRoleById('r-foreign', 'ws-1', store);
	assert.equal(role, null);
	assert.match(state.sql, /workspace_id\s*=\s*\$2\s+OR\s+is_system\s*=\s*true/i);
	assert.deepEqual(state.params, ['r-foreign', 'ws-1']);
});

test('updateRole: mutation is scoped to workspace and refuses system roles', async () => {
	const { updateRole } = await import('../services/roles');
	const { store, state } = captureStore([]); // foreign/system role → no row updated
	const role = await updateRole('r-foreign', 'ws-1', { name: 'hijacked' }, store);
	assert.equal(role, null);
	assert.match(state.sql, /workspace_id\s*=\s*\$2/i);
	assert.match(state.sql, /is_system\s*=\s*false/i);
	assert.equal(state.params[0], 'r-foreign');
	assert.equal(state.params[1], 'ws-1');
});

// ── Security: invitation PIN binding + CSPRNG (H4) ───────────────────
// The 6-digit invitation PIN was minted with Math.random() and looked up
// globally — any authenticated user could brute-force ANY pending invitation
// and join arbitrary workspaces. The PIN now (a) comes from a CSPRNG and
// (b) only redeems an invitation addressed to the accepting user's email.

test('acceptInvitationByPin: lookup is bound to the accepting email', async () => {
	const { acceptInvitationByPin } = await import('../services/invitations');
	const captured: { sql: string; params: unknown[] }[] = [];
	const store = {
		query: async (sql: string, params?: unknown[]) => {
			captured.push({ sql, params: params ?? [] });
			return [];
		},
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;

	await assert.rejects(
		acceptInvitationByPin({ pin: '123456', userId: 'u-1', email: 'me@example.com' }, store),
		(err: unknown) => (err as { reason?: string }).reason === 'INVITATION_NOT_FOUND',
	);
	const lookup = captured[0]!;
	assert.match(lookup.sql, /WHERE pin = \$1/i);
	assert.deepEqual(lookup.params, ['123456']);
});

test("acceptInvitationByPin: a PIN for SOMEONE ELSE'S invitation redeems nothing", async () => {
	const { acceptInvitationByPin } = await import('../services/invitations');
	let redeemed = false;
	const store = {
		query: async (sql: string) => {
			if (sql.includes('WHERE pin = $1')) {
				return [{ id: 'inv-1', workspaceId: 'ws-1', roleId: 'r-1', email: 'victim@example.com', expiresAt: new Date(Date.now() + 60_000).toISOString() }];
			}
			if (sql.includes("SET status = 'ACCEPTED'")) redeemed = true;
			return [];
		},
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	await assert.rejects(
		acceptInvitationByPin({ pin: '123456', userId: 'u-1', email: 'attacker@example.com' }, store),
		(err: unknown) => (err as { reason?: string }).reason === 'INVITATION_NOT_FOUND',
	);
	assert.equal(redeemed, false);
});

test('generatePin path: createInvitation mints a CSPRNG 6-digit pin', async () => {
	const { createInvitation } = await import('../services/invitations');
	let pinParam = '';
	const store = {
		query: async (sql: string, params?: unknown[]) => {
			if (sql.includes('INSERT INTO fonderie_workspace_invitations')) {
				pinParam = params?.[4] as string;
				return [{ id: 'inv-1', pin: pinParam, token: params?.[3] }];
			}
			return [];
		},
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	await createInvitation({ workspaceId: 'ws-1', email: 'a@b.com', roleId: 'r-1' }, store);
	assert.match(pinParam, /^\d{6}$/, 'pin is 6 digits');
});

test('invitation.accept: token path admits accounts without an email', async () => {
	const { invitationController } = await import('../controllers/invitation.controller');
	const store = {
		query: async (sql: string) => {
			if (sql.includes('WHERE token = $1')) {
				return [{ id: 'inv-1', workspaceId: 'ws-1', roleId: 'r-1', status: 'PENDING', email: 'pat@example.com', expiresAt: new Date(Date.now() + 60_000).toISOString() }];
			}
			// accept-time role re-check: r-1 is an assignable workspace-local role
			if (sql.includes('FROM fonderie_roles') && sql.includes("name = 'GUEST'")) {
				return [{ id: 'r-1' }];
			}
			// the single-use claim wins
			if (sql.includes("SET status = 'ACCEPTED'")) return [{ id: 'inv-1' }];
			return [];
		},
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	const ctrl = invitationController(store, '7d');
	const res = await ctrl.accept(
		makeCtx({ user: { id: 'u-phone', email: null as never }, body: { token: 'a'.repeat(64) } }),
	);
	assert.equal(res.status, 200);
});

test('acceptInvitationByToken: refuses a role that is no longer assignable (system ADMIN / foreign)', async () => {
	const { acceptInvitationByToken } = await import('../services/invitations');
	const store = {
		query: async (sql: string) => {
			if (sql.includes('WHERE token = $1'))
				return [{ id: 'inv-1', workspaceId: 'ws-1', roleId: 'sys-admin', status: 'PENDING', email: 'u1@example.com', expiresAt: new Date(Date.now() + 60_000).toISOString() }];
			// The claim succeeds; the grant's assignability check matches nothing.
			if (sql.includes("SET status = 'ACCEPTED'")) return [{ workspaceId: 'ws-1', roleId: 'sys-admin' }];
			return [];
		},
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	await assert.rejects(
		acceptInvitationByToken('a'.repeat(64), 'u-1', store, { email: 'u1@example.com' }),
		(err: unknown) => (err as { reason?: string }).reason === 'INVITATION_ROLE_UNAVAILABLE',
	);
});

test('invitation.accept: PIN without an account email → 400, not a global redeem', async () => {
	const { invitationController } = await import('../controllers/invitation.controller');
	const store = {
		query: async () => [],
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	const ctrl = invitationController(store, '7d');
	const res = await ctrl.accept(
		makeCtx({ user: { id: 'u-phone', email: null as never }, body: { pin: '123456' } }),
	);
	assert.equal(res.status, 400);
});

test('invitation.accept: PIN from an UNVERIFIED address → 403, unless the app opts out', async () => {
	const { invitationController } = await import('../controllers/invitation.controller');
	const store = {
		query: async () => [],
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	const unverified = () => makeCtx({ user: { id: 'u-1', email: 'me@example.com', emailVerifiedAt: null } as never, body: { pin: '123456' } });
	const refused = await invitationController(store, '7d').accept(unverified());
	assert.equal(refused.status, 403);
	assert.equal(((await refused.json()) as { reason: string }).reason, 'EMAIL_NOT_VERIFIED');
	// Opted out, and verified: both reach the lookup (which finds nothing here).
	const optedOut = await invitationController(store, '7d', undefined, { invitationPinRequiresVerifiedEmail: false }).accept(unverified());
	assert.equal(optedOut.status, 404);
	const ok = await invitationController(store, '7d').accept(
		makeCtx({ user: { id: 'u-1', email: 'me@example.com', emailVerifiedAt: new Date() } as never, body: { pin: '123456' } }),
	);
	assert.equal(ok.status, 404);
});

// ── Security: last-owner removal guard (H5) ──────────────────────────

test('member.remove: 400 when removing the workspace owner', async () => {
	const { memberController } = await import('../controllers/member.controller');
	const ctrl = memberController(makeStore());
	const res = await ctrl.remove(
		makeCtx({
			workspace: WS, // ownerId: 'user-1'
			user: { id: 'user-2', email: 'b@c.com' },
			params: { userId: 'user-1' },
		}),
	);
	assert.equal(res.status, 400);
	const body = (await res.json()) as any;
	assert.equal(body.reason, 'INVALID_OPERATION');
});

// ── Security: invitation token must not leak through the API ─────────

test('toInvitationDTO: never exposes the accept token', async () => {
	const { toInvitationDTO } = await import('../dtos/workspace');
	const dto = toInvitationDTO({
		id: 'inv-1',
		workspaceId: 'ws-1',
		email: 'a@b.com',
		roleId: 'r-1',
		token: 'super-secret-bearer-token',
		pin: '123456',
		status: 'PENDING',
		expiresAt: new Date().toISOString(),
		createdAt: new Date().toISOString(),
	} as never);
	assert.equal(dto.token, '', 'the accept token is a bearer credential for the invitee only');
	assert.ok(!('pin' in dto), 'the pin never appears in the DTO');
});

// ── Security: manager gate on privileged workspace routes ────────────
// withWorkspace verifies MEMBERSHIP; privileged mutations additionally verify
// MANAGEMENT — the owner or a holder of an active system role. Plain members
// can no longer manage roles/members/invitations/settings.

function managerStore(hasSystemRole: boolean): IStoreAdapter {
	const stub = {
		query: async (sql: string) => {
			if (sql.includes('is_system') && sql.includes('fonderie_role_user_workspaces')) {
				return hasSystemRole ? [{ ok: 1 }] : [];
			}
			return [];
		},
		transaction: async (fn: (tx: unknown) => unknown) => fn(stub),
	};
	return stub as unknown as IStoreAdapter;
}

test('requireManager: owner passes without a role lookup', async () => {
	const { requireManager } = await import('../middlewares/require-manager');
	const mw = requireManager(managerStore(false), {});
	let called = false;
	const res = await mw(
		makeCtx({ workspace: WS, user: { id: 'user-1', email: 'a@b.com' } }), // WS.ownerId === 'user-1'
		async () => { called = true; return new Response(); },
	);
	assert.ok(called, 'owner is a manager');
	assert.notEqual(res.status, 403);
});

test('requireManager: active system-role holder passes', async () => {
	const { requireManager } = await import('../middlewares/require-manager');
	const mw = requireManager(managerStore(true), {});
	let called = false;
	await mw(
		makeCtx({ workspace: WS, user: { id: 'user-9', email: 'x@y.com' } }),
		async () => { called = true; return new Response(); },
	);
	assert.ok(called, 'system-role holder is a manager');
});

test('requireManager: plain member gets 403 MANAGER_REQUIRED', async () => {
	const { requireManager } = await import('../middlewares/require-manager');
	const mw = requireManager(managerStore(false), {});
	const res = await mw(
		makeCtx({ workspace: WS, user: { id: 'user-9', email: 'x@y.com' } }),
		async () => new Response(),
	);
	assert.equal(res.status, 403);
	const body = (await res.json()) as any;
	assert.equal(body.reason, 'MANAGER_REQUIRED');
});

test('requireManager: management "any-member" opts out of the gate', async () => {
	const { requireManager } = await import('../middlewares/require-manager');
	const mw = requireManager(managerStore(false), { management: 'any-member' });
	let called = false;
	await mw(
		makeCtx({ workspace: WS, user: { id: 'user-9', email: 'x@y.com' } }),
		async () => { called = true; return new Response(); },
	);
	assert.ok(called);
});

test('buildWorkspaceRoutes: privileged mutations carry the manager gate, reads do not', async () => {
	const { buildWorkspaceRoutes } = await import('../routes');
	const stub: any = { query: async () => [], transaction: async (fn: any) => fn(stub) };
	const routes = buildWorkspaceRoutes(stub, {});
	const chainLen = (method: string, path: string) =>
		routes.find(([m, p]) => m === method && p === path)!.length;
	// manager-gated mutations carry manager (+ validate) beyond their read siblings
	assert.equal(chainLen('POST', '/workspaces/roles'), chainLen('GET', '/workspaces/roles') + 4, 'createRole = listRoles + active (not archived) + manager + validate + trail');
	assert.ok(chainLen('DELETE', '/workspaces/members/:userId') > chainLen('GET', '/workspaces/members'), 'removeMember gated beyond list');
	assert.ok(chainLen('PUT', '/workspaces/settings') > chainLen('GET', '/workspaces/settings'), 'updateSettings gated beyond read');
});

// ── Security: GUEST (system role) must NOT be a manager ──────────────
// Both ADMIN and GUEST are seeded system roles, and every default invitation
// lands on GUEST — so the manager check must match the role NAME against the
// manager list (default ['ADMIN']), not just is_system.

test('requireManager: role lookup matches system-role NAMES against the manager list', async () => {
	const { requireManager } = await import('../middlewares/require-manager');
	const captured: { sql: string; params: unknown[] }[] = [];
	const store = {
		query: async (sql: string, params?: unknown[]) => {
			captured.push({ sql, params: params ?? [] });
			return []; // holder's roles don't match the list → not a manager
		},
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;

	const mw = requireManager(store, {});
	const res = await mw(
		makeCtx({ workspace: WS, user: { id: 'user-guest', email: 'g@x.com' } }),
		async () => new Response(),
	);
	assert.equal(res.status, 403, 'a non-matching system role (e.g. GUEST) is not a manager');
	const lookup = captured[0]!;
	assert.match(lookup.sql, /r\.name\s*=\s*ANY\(\$3\)/i, 'name-list match present');
	assert.match(lookup.sql, /is_system\s*=\s*true/i, 'still restricted to system roles');
	assert.deepEqual(lookup.params[2], ['ADMIN'], 'default manager list is ADMIN only');
});

test('requireManager: managerRoles config overrides the accepted names', async () => {
	const { requireManager } = await import('../middlewares/require-manager');
	let params: unknown[] = [];
	const store = {
		query: async (_sql: string, p?: unknown[]) => { params = p ?? []; return [{ ok: 1 }]; },
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	const mw = requireManager(store, { managerRoles: ['ADMIN', 'SUPERVISOR'] });
	let called = false;
	await mw(
		makeCtx({ workspace: WS, user: { id: 'user-9', email: 'x@y.com' } }),
		async () => { called = true; return new Response(); },
	);
	assert.ok(called);
	assert.deepEqual(params[2], ['ADMIN', 'SUPERVISOR']);
});

// ── Security: invitation roleId must obey the assignment rules (audit №2 M1) ──
// An explicit roleId flowed unvalidated into the membership INSERT on accept,
// bypassing addRoleToMember's workspace-local + non-system rule.

test('invitation.invite: 422 INVALID_ROLE for a system or foreign roleId', async () => {
	const { invitationController } = await import('../controllers/invitation.controller');
	const store = {
		query: async (sql: string) => {
			// validation query finds no assignable row for the requested id
			if (sql.includes('is_system = false') && sql.includes('ANY($1)')) return [];
			return [];
		},
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	const ctrl = invitationController(store, '7d');
	const res = await ctrl.invite(
		makeCtx({
			workspace: WS,
			user: { id: 'user-1', email: 'a@b.com' },
			body: { email: 'x@y.com', roleId: 'role-system-admin' },
		}),
	);
	assert.equal(res.status, 422);
	const body = (await res.json()) as any;
	assert.equal(body.reason, 'INVALID_ROLE');
});

test('invitation.invite: a workspace-local non-system roleId passes validation', async () => {
	const { invitationController } = await import('../controllers/invitation.controller');
	const store = {
		query: async (sql: string, params?: unknown[]) => {
			if (sql.includes('is_system = false') && sql.includes('ANY($1)')) return [{ id: 'r-local' }];
			if (sql.includes('INSERT INTO fonderie_workspace_invitations'))
				return [{ id: 'inv-1', token: 't', pin: '123456' }];
			return [];
		},
		transaction: async (fn: (tx: unknown) => unknown) => fn(store),
	} as unknown as IStoreAdapter;
	const ctrl = invitationController(store, '7d');
	const res = await ctrl.invite(
		makeCtx({
			workspace: WS,
			user: { id: 'user-1', email: 'a@b.com' },
			body: { email: 'x@y.com', roleId: 'r-local' },
		}),
	);
	assert.equal(res.status, 201);
});
