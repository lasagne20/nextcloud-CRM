/**
 * Tests de MultiSyncSettingsManager (src/settings/MultiSyncSettings.ts)
 *
 * Couvre : initialisation depuis les data attributes, autosave (champs globaux
 * + configs), concurrence des sauvegardes, payload envoyé au backend,
 * échappement HTML (CSP/XSS), mise à jour/suppression des configs, statut.
 */
import { MultiSyncSettingsManager } from '../../src/settings/MultiSyncSettings';

// ─── Types / helpers de données ────────────────────────────────────────────────

interface SyncConfig {
	id: string;
	enabled: boolean;
	user_id: string;
	addressbook?: string;
	calendar?: string;
	metadata_filter: Record<string, string>;
}

function contactConfig(id: string, overrides: Partial<SyncConfig> = {}): SyncConfig {
	return {
		id,
		enabled: true,
		user_id: 'alice',
		addressbook: 'contacts',
		metadata_filter: {},
		...overrides,
	};
}

function calendarConfig(id: string, overrides: Partial<SyncConfig> = {}): SyncConfig {
	return {
		id,
		enabled: true,
		user_id: 'alice',
		calendar: 'personal',
		metadata_filter: {},
		...overrides,
	};
}

/**
 * Reconstruit le DOM en miroir du vrai template templates/admin-settings-multi.php.
 * Les IDs globaux sont les IDs réels du template (sync_contacts_global_*, pluriel).
 */
function setupDOM(opts: {
	users?: string[];
	contactConfigs?: SyncConfig[];
	calendarConfigs?: SyncConfig[];
	rawContactsAttr?: string;
	calendarArrayProperties?: string;
	withGlobalFields?: boolean;
} = {}): void {
	const withGlobals = opts.withGlobalFields ?? true;
	document.body.innerHTML = `
		<div id="crm-admin-settings">
			${withGlobals ? `
			<input type="checkbox" id="sync_contacts_global_enabled" />
			<input type="text" id="sync_contacts_global_class" value="Personne" />
			<textarea id="sync_contacts_global_mapping">{"email":"EMAIL"}</textarea>
			<textarea id="sync_contacts_global_filter">{}</textarea>
			<input type="checkbox" id="sync_calendar_global_enabled" checked />
			<input type="text" id="sync_calendar_global_class" value="Action" />
			<textarea id="sync_calendar_global_mapping">{}</textarea>
			<textarea id="sync_calendar_global_filter">{}</textarea>
			` : ''}
			<div id="contacts-configs-container"></div>
			<div id="calendar-configs-container"></div>
			<button type="button" id="add-contact-config">Ajouter contact</button>
			<button type="button" id="add-calendar-config">Ajouter calendrier</button>
			<button type="button" id="crm-save-sync-settings">💾 Sauvegarder</button>
			<button type="button" id="crm-export-config">📤 Exporter</button>
			<button type="button" id="crm-import-config">📥 Importer</button>
			<input type="file" id="crm-import-config-file" accept="application/json,.json" style="display: none;" />
			<span id="crm-sync-save-status"></span>
		</div>
	`;

	const crmElement = document.getElementById('crm-admin-settings')!;
	const dataset = (crmElement as HTMLElement & { dataset: DOMStringMap }).dataset;
	dataset.users = JSON.stringify(opts.users ?? ['admin', 'alice']);
	dataset.contactsConfigs = opts.rawContactsAttr ?? JSON.stringify(opts.contactConfigs ?? []);
	dataset.calendarConfigs = JSON.stringify(opts.calendarConfigs ?? []);
	if (opts.calendarArrayProperties !== undefined) {
		dataset.calendarArrayProperties = opts.calendarArrayProperties;
	}
}

function getManager(): MultiSyncSettingsManager {
	return new MultiSyncSettingsManager();
}

function lastFetchBody(): Record<string, any> {
	const calls = (global.fetch as jest.Mock).mock.calls;
	const body = calls[calls.length - 1]?.[1]?.body as string;
	return JSON.parse(body);
}

async function flushAsync(): Promise<void> {
	for (let i = 0; i < 8; i++) {
		await Promise.resolve();
	}
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('MultiSyncSettingsManager', () => {
	beforeEach(() => {
		global.fetch = jest.fn();
	});

	afterEach(() => {
		document.body.innerHTML = '';
		jest.clearAllMocks();
		jest.restoreAllMocks();
		jest.useRealTimers();
	});

	// ── Initialisation ───────────────────────────────────────────────────────

	describe('Initialisation', () => {
		test('lit users et configs depuis les data attributes et rend les configs', () => {
			setupDOM({
				users: ['admin', 'alice'],
				contactConfigs: [contactConfig('contact_1', { user_id: 'alice' })],
				calendarConfigs: [calendarConfig('calendar_1')],
			});

			const mgr = getManager();

			expect((mgr as any).users).toEqual(['admin', 'alice']);
			expect((mgr as any).contactConfigs).toHaveLength(1);
			expect((mgr as any).calendarConfigs).toHaveLength(1);
			expect(document.querySelectorAll('#contacts-configs-container .config-item')).toHaveLength(1);
			expect(document.querySelectorAll('#calendar-configs-container .config-item')).toHaveLength(1);
		});

		test("sans #crm-admin-settings : ne crashe pas, fallback users=['admin']", () => {
			document.body.innerHTML = '<div id="app"></div>';

			const mgr = getManager();

			expect((mgr as any).users).toEqual(['admin']);
		});

		test('configs par défaut à [] quand les data attributes sont absents', () => {
			setupDOM();
			document.getElementById('crm-admin-settings')!.removeAttribute('data-contacts-configs');

			const mgr = getManager();

			expect((mgr as any).contactConfigs).toEqual([]);
		});

		test('JSON configs invalide : ne doit pas écraser la liste users déjà parsée', () => {
			// Chaque attribut est parsé indépendamment : une config corrompue
			// ne doit pas faire perdre la liste d'utilisateurs.
			setupDOM({
				users: ['admin', 'alice'],
				rawContactsAttr: 'JSON INVALIDE ICI',
			});

			const mgr = getManager();

			expect((mgr as any).users).toEqual(['admin', 'alice']);
		});

		test('JSON configs invalide : la sauvegarde est bloquée pour ne pas écraser le serveur', async () => {
			// Si les configs serveur sont illisibles, l'état local est vide :
			// l'autosave comme la sauvegarde manuelle enverraient '[]' et
			// détruiraient les configs réelles. La sauvegarde doit être bloquée.
			setupDOM({
				contactConfigs: [contactConfig('contact_1')],
				rawContactsAttr: 'JSON INVALIDE ICI',
			});
			const mgr = getManager();

			// Bouton désactivé et erreur visible
			expect((document.getElementById('crm-save-sync-settings') as HTMLButtonElement).disabled).toBe(true);
			expect(document.getElementById('crm-sync-save-status')!.textContent).toContain('illisibles');

			// Même un appel direct ne doit rien envoyer
			await (mgr as any).saveSyncSettings(false);
			await (mgr as any).saveSyncSettings(true);
			expect((global.fetch as jest.Mock)).not.toHaveBeenCalled();

			// L'autosave suite à une modification est également bloqué
			mgr.updateConfigUser('contact_1', 'contact', 'bob');
			jest.useFakeTimers();
			jest.advanceTimersByTime(1100);
			await flushAsync();
			expect((global.fetch as jest.Mock)).not.toHaveBeenCalled();
		});

		test('data attribute non-tableau (objet JSON) : traité comme configs illisibles, pas de crash', () => {
			setupDOM({ rawContactsAttr: '{"pas":"un tableau"}' });

			const mgr = getManager();

			expect((mgr as any).contactConfigs).toEqual([]);
			expect((mgr as any).configsLoadFailed).toBe(true);
		});
	});

	// ── Autosave ─────────────────────────────────────────────────────────────

	describe('Autosave', () => {
		beforeEach(() => {
			jest.useFakeTimers();
		});

		test('débounce : 3 modifications rapides de config = 1 seul POST', async () => {
			setupDOM({
				contactConfigs: [contactConfig('contact_1')],
			});
			const mgr = getManager();

			mgr.updateConfigUser('contact_1', 'contact', 'bob');
			mgr.updateConfigTarget('contact_1', 'contact', 'book2');
			mgr.updateConfigEnabled('contact_1', 'contact', false);
			expect((global.fetch as jest.Mock)).not.toHaveBeenCalled();

			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(1);
			const body = lastFetchBody();
			expect(body.sync_contacts_configs).toContain('"user_id":"bob"');
			expect(body.sync_contacts_configs).toContain('"addressbook":"book2"');
			expect(body.sync_contacts_configs).toContain('"enabled":false');
		});

		test("la saisie dans un champ global du template (sync_contacts_global_mapping) déclenche l'autosave", async () => {
			setupDOM({ contactConfigs: [] });
			getManager();

			const mapping = document.getElementById('sync_contacts_global_mapping') as HTMLTextAreaElement;
			mapping.value = '{"email":"EMAIL"}';
			mapping.dispatchEvent(new Event('input'));

			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(1);
			expect(lastFetchBody().sync_contacts_global_mapping).toBe('{"email":"EMAIL"}');
		});

		test("le changement de sync_contacts_global_enabled déclenche l'autosave", async () => {
			setupDOM({ contactConfigs: [] });
			getManager();

			const checkbox = document.getElementById('sync_contacts_global_enabled') as HTMLInputElement;
			checkbox.checked = true;
			checkbox.dispatchEvent(new Event('change'));

			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(1);
			expect(lastFetchBody().sync_contacts_global_enabled).toBe(true);
		});

		test("une modification de sync_calendar_global_class déclenche aussi l'autosave", async () => {
			setupDOM({ contactConfigs: [] });
			getManager();

			const input = document.getElementById('sync_calendar_global_class') as HTMLInputElement;
			input.value = 'Task';
			input.dispatchEvent(new Event('input'));

			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(1);
			expect(lastFetchBody().sync_calendar_global_class).toBe('Task');
		});

		test('une sauvegarde manuelle annule l\'autosave en attente (pas de double POST)', async () => {
			setupDOM({ contactConfigs: [contactConfig('contact_1')] });
			const mgr = getManager();

			// Programme un autosave
			mgr.updateConfigUser('contact_1', 'contact', 'bob');

			// Sauvegarde manuelle immédiatement après
			(document.getElementById('crm-save-sync-settings') as HTMLButtonElement).click();
			await flushAsync();

			// Le debounce expire APRÈS la sauvegarde manuelle : plus rien à envoyer
			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(1);
		});

		test('pas de requête autosave concurrente pendant qu\'une sauvegarde est en vol', async () => {
			setupDOM({ contactConfigs: [contactConfig('contact_1')] });
			const mgr = getManager();

			let resolveFetch!: (v: unknown) => void;
			(global.fetch as jest.Mock).mockReturnValue(new Promise(res => { resolveFetch = res; }));

			// Sauvegarde manuelle en vol (jamais résolue pour l'instant)
			(document.getElementById('crm-save-sync-settings') as HTMLButtonElement).click();
			await flushAsync();
			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(1);

			// Un autosave arrive pendant que le POST #1 est en vol : il est mis en file
			mgr.updateConfigUser('contact_1', 'contact', 'bob');
			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(1);

			// La sauvegarde en attente est rejouée quand la requête en vol se termine
			resolveFetch({ ok: true, json: async () => ({}) });
			await flushAsync();
			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(2);
			expect(lastFetchBody().sync_contacts_configs).toContain('"user_id":"bob"');
		});

		test('une sauvegarde manuelle pendant un autosave en vol est mise en file puis envoyée', async () => {
			setupDOM({ contactConfigs: [contactConfig('contact_1')] });
			const mgr = getManager();

			let resolveFetch!: (v: unknown) => void;
			(global.fetch as jest.Mock).mockReturnValue(new Promise(res => { resolveFetch = res; }));

			// Autosave en vol
			mgr.updateConfigUser('contact_1', 'contact', 'bob');
			jest.advanceTimersByTime(1100);
			await flushAsync();
			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(1);

			// Sauvegarde manuelle pendant le vol : mise en file, feedback affiché
			(document.getElementById('crm-save-sync-settings') as HTMLButtonElement).click();
			await flushAsync();
			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(1);
			expect(document.getElementById('crm-sync-save-status')!.textContent).toContain('déjà en cours');

			// Fin du POST #1 → la requête en file part avec l'état le plus récent
			resolveFetch({ ok: true, json: async () => ({}) });
			await flushAsync();
			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(2);
		});
	});

	// ── Sauvegarde ────────────────────────────────────────────────────────────

	describe('Sauvegarde', () => {
		test('POST /apps/crm/settings/sync avec toutes les clés attendues par le backend', async () => {
			setupDOM({
				contactConfigs: [contactConfig('contact_1', { user_id: 'bob' })],
				calendarConfigs: [calendarConfig('calendar_1')],
			});
			getManager();

			(document.getElementById('crm-save-sync-settings') as HTMLButtonElement).click();
			await flushAsync();

			expect((global.fetch as jest.Mock)).toHaveBeenCalledTimes(1);
			const [url, options] = (global.fetch as jest.Mock).mock.calls[0];
			expect(url).toBe('/apps/crm/settings/sync');
			expect(options.method).toBe('POST');
			expect(options.headers['requesttoken']).toBe('test-token');
			expect(options.headers['Content-Type']).toBe('application/json');

			const body = lastFetchBody();
			expect(body.sync_contacts_global_enabled).toBe(false);
			expect(body.sync_contacts_global_class).toBe('Personne');
			expect(body.sync_contacts_global_mapping).toBe('{"email":"EMAIL"}');
			expect(body.sync_calendar_global_enabled).toBe(true);
			expect(body.sync_calendar_global_class).toBe('Action');
			expect(body.sync_contacts_configs).toContain('"user_id":"bob"');
			expect(body.sync_calendar_configs).toContain('"calendar":"personal"');
		});

		test('ne doit pas écraser sync_calendar_array_properties si le champ est absent du DOM', async () => {
			// Aucun textarea #crm-sync-calendar-array-properties dans le template,
			// et pas de data attribute : la clé doit être omise du payload pour
			// que le backend ne l'écrase pas avec sa valeur par défaut.
			setupDOM({ contactConfigs: [] });
			getManager();

			(document.getElementById('crm-save-sync-settings') as HTMLButtonElement).click();
			await flushAsync();

			const body = lastFetchBody();
			expect(body).not.toHaveProperty('sync_calendar_array_properties');
		});

		test('préserve sync_calendar_array_properties depuis le data attribute quand le champ DOM est absent', async () => {
			setupDOM({
				contactConfigs: [],
				calendarArrayProperties: '{"Événements":{"class":"Action","items":"events"}}',
			});
			getManager();

			(document.getElementById('crm-save-sync-settings') as HTMLButtonElement).click();
			await flushAsync();

			const body = lastFetchBody();
			expect(body.sync_calendar_array_properties).toBe('{"Événements":{"class":"Action","items":"events"}}');
		});

		test('utilise la valeur du champ DOM #crm-sync-calendar-array-properties s\'il existe', async () => {
			setupDOM({ contactConfigs: [], calendarArrayProperties: '{"old":"value"}' });
			getManager();

			// Champ ajouté au DOM après coup (comme si le template l'exposait)
			const field = document.createElement('textarea');
			field.id = 'crm-sync-calendar-array-properties';
			field.value = '{"new":"value"}';
			document.getElementById('crm-admin-settings')!.appendChild(field);

			(document.getElementById('crm-save-sync-settings') as HTMLButtonElement).click();
			await flushAsync();

			expect(lastFetchBody().sync_calendar_array_properties).toBe('{"new":"value"}');
		});

		test('bouton désactivé pendant la sauvegarde puis réactivé', async () => {
			setupDOM({ contactConfigs: [] });
			getManager();

			let resolveFetch!: (v: unknown) => void;
			(global.fetch as jest.Mock).mockReturnValue(new Promise(res => { resolveFetch = res; }));

			const btn = document.getElementById('crm-save-sync-settings') as HTMLButtonElement;
			btn.click();
			await flushAsync();

			expect(btn.disabled).toBe(true);
			expect(btn.textContent).toContain('Enregistrement');

			resolveFetch({ ok: true, json: async () => ({}) });
			await flushAsync();

			expect(btn.disabled).toBe(false);
		});

		test('erreur HTTP : message d\'erreur affiché dans le span de statut', async () => {
			setupDOM({ contactConfigs: [] });
			getManager();

			(global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });

			(document.getElementById('crm-save-sync-settings') as HTMLButtonElement).click();
			await flushAsync();

			const status = document.getElementById('crm-sync-save-status')!;
			expect(status.textContent).toContain('Erreur');
			expect(status.classList.contains('error')).toBe(true);
		});

		test('réussite : message de succès affiché', async () => {
			setupDOM({ contactConfigs: [] });
			getManager();

			(global.fetch as jest.Mock).mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: 'ok' }) });

			(document.getElementById('crm-save-sync-settings') as HTMLButtonElement).click();
			await flushAsync();

			expect(document.getElementById('crm-sync-save-status')!.textContent)
				.toBe('✅ Configuration sauvegardée !');
		});
	});

	// ── Export / Import ─────────────────────────────────────────────────────

	describe('Export / Import', () => {
		/** Stub jsdom (absent) : URL.createObjectURL / revokeObjectURL */
		function stubObjectURL(): { createObjectURL: jest.Mock; revokeObjectURL: jest.Mock } {
			const createObjectURL = jest.fn(() => 'blob:mocked-url');
			const revokeObjectURL = jest.fn();
			(URL as any).createObjectURL = createObjectURL;
			(URL as any).revokeObjectURL = revokeObjectURL;
			return { createObjectURL, revokeObjectURL };
		}

		/** Faux fichier JSON : jsdom n'implémente pas File.text() */
		function fakeFile(content: string): File {
			return { text: () => Promise.resolve(content) } as unknown as File;
		}

		function setInputFile(file: File): void {
			const input = document.getElementById('crm-import-config-file') as HTMLInputElement;
			Object.defineProperty(input, 'files', { value: [file], configurable: true });
		}

		test('export : GET /apps/crm/settings/export et téléchargement crm-config-<date>.json', async () => {
			setupDOM({ contactConfigs: [] });
			const { createObjectURL, revokeObjectURL } = stubObjectURL();
			// Évite la "navigation" jsdom sur link.click()
			const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

			(global.fetch as jest.Mock).mockResolvedValue({
				ok: true,
				json: async () => ({ app: 'crm', version: '0.1.6', exported_at: 'now', config: { config_path: '/x' } }),
			});

			getManager();
			(document.getElementById('crm-export-config') as HTMLButtonElement).click();
			await flushAsync();

			expect(global.fetch).toHaveBeenCalledTimes(1);
			const [url, options] = (global.fetch as jest.Mock).mock.calls[0];
			expect(url).toBe('/apps/crm/settings/export');
			expect(options.method).toBe('GET');
			expect(options.headers['requesttoken']).toBe('test-token');

			expect(createObjectURL).toHaveBeenCalledTimes(1);
			expect(revokeObjectURL).toHaveBeenCalledWith('blob:mocked-url');
			expect(clickSpy).toHaveBeenCalledTimes(1);
			const link = clickSpy.mock.instances[0] as HTMLAnchorElement;
			expect(link.download).toMatch(/^crm-config-\d{4}-\d{2}-\d{2}\.json$/);
			expect(document.getElementById('crm-sync-save-status')!.textContent)
				.toBe('✅ Configuration exportée');
		});

		test('export : erreur HTTP → message d\'erreur, pas de téléchargement', async () => {
			setupDOM({ contactConfigs: [] });
			stubObjectURL();
			const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

			(global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });

			getManager();
			(document.getElementById('crm-export-config') as HTMLButtonElement).click();
			await flushAsync();

			expect(clickSpy).not.toHaveBeenCalled();
			expect(document.getElementById('crm-sync-save-status')!.textContent)
				.toContain('Erreur');
		});

		test('import : POST /apps/crm/settings/import avec le JSON du fichier puis rechargement', async () => {
			jest.useFakeTimers();
			setupDOM({ contactConfigs: [] });
			const payload = {
				app: 'crm',
				version: '0.1.6',
				config: { config_path: '/imported', sync_contacts_global_class: 'Personne' },
			};

			(global.fetch as jest.Mock).mockResolvedValue({
				ok: true,
				json: async () => ({ status: 'ok', imported: 2, ignored: [] }),
			});

			const mgr = getManager();
			const reloadSpy = jest.spyOn(mgr as any, 'reloadPage');

			setInputFile(fakeFile(JSON.stringify(payload)));
			(document.getElementById('crm-import-config-file') as HTMLInputElement)
				.dispatchEvent(new Event('change'));
			await flushAsync();

			expect(global.fetch).toHaveBeenCalledTimes(1);
			const [url, options] = (global.fetch as jest.Mock).mock.calls[0];
			expect(url).toBe('/apps/crm/settings/import');
			expect(options.method).toBe('POST');
			expect(options.headers['requesttoken']).toBe('test-token');
			expect(options.headers['Content-Type']).toBe('application/json');
			expect(JSON.parse(options.body)).toEqual(payload);

			const status = document.getElementById('crm-sync-save-status')!;
			expect(status.textContent).toContain('2 réglage(s) importé(s)');
			expect(status.textContent).not.toContain('ignorée');

			// Le rechargement est différé pour laisser le message s'afficher
			expect(reloadSpy).not.toHaveBeenCalled();
			jest.advanceTimersByTime(1600);
			expect(reloadSpy).toHaveBeenCalledTimes(1);
		});

		test('import : les clés inconnues ignorées sont signalées', async () => {
			jest.useFakeTimers();
			setupDOM({ contactConfigs: [] });

			(global.fetch as jest.Mock).mockResolvedValue({
				ok: true,
				json: async () => ({ status: 'ok', imported: 1, ignored: ['unknown_key'] }),
			});

			const mgr = getManager();
			jest.spyOn(mgr as any, 'reloadPage');

			setInputFile(fakeFile(JSON.stringify({ config: { config_path: '/x', unknown_key: 'y' } })));
			(document.getElementById('crm-import-config-file') as HTMLInputElement)
				.dispatchEvent(new Event('change'));
			await flushAsync();

			expect(document.getElementById('crm-sync-save-status')!.textContent)
				.toContain('1 clé(s) inconnue(s) ignorée(s)');
		});

		test('import : fichier JSON invalide → erreur, aucune requête', async () => {
			setupDOM({ contactConfigs: [] });
			getManager();

			setInputFile(fakeFile('ceci n’est pas du JSON'));
			(document.getElementById('crm-import-config-file') as HTMLInputElement)
				.dispatchEvent(new Event('change'));
			await flushAsync();

			expect(global.fetch).not.toHaveBeenCalled();
			expect(document.getElementById('crm-sync-save-status')!.textContent)
				.toContain('Fichier JSON invalide');
		});

		test('import : erreur HTTP → message d\'erreur, pas de rechargement', async () => {
			jest.useFakeTimers();
			setupDOM({ contactConfigs: [] });

			(global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 400, json: async () => ({}) });

			const mgr = getManager();
			const reloadSpy = jest.spyOn(mgr as any, 'reloadPage');

			setInputFile(fakeFile(JSON.stringify({ config: { config_path: '/x' } })));
			(document.getElementById('crm-import-config-file') as HTMLInputElement)
				.dispatchEvent(new Event('change'));
			await flushAsync();
			jest.advanceTimersByTime(2000);

			expect(reloadSpy).not.toHaveBeenCalled();
			expect(document.getElementById('crm-sync-save-status')!.textContent)
				.toContain('Erreur');
		});

		test('import : le champ file est réinitialisé (même fichier re-sélectionnable)', async () => {
			setupDOM({ contactConfigs: [] });

			(global.fetch as jest.Mock).mockResolvedValue({
				ok: true,
				json: async () => ({ status: 'ok', imported: 1, ignored: [] }),
			});

			const mgr = getManager();
			jest.spyOn(mgr as any, 'reloadPage').mockImplementation(() => {});

			const input = document.getElementById('crm-import-config-file') as HTMLInputElement;
			setInputFile(fakeFile(JSON.stringify({ config: { config_path: '/x' } })));
			input.dispatchEvent(new Event('change'));
			await flushAsync();

			// jsdom ne permet pas de lire input.value après un vrai pick :
			// on vérifie que la propriété est bien remise à zéro par le code.
			expect(input.value).toBe('');
		});
	});

	// ── Rendu / échappement / CSP ─────────────────────────────────────────────

	describe('Rendu et échappement', () => {
		test('rend une config contact avec ses champs', () => {
			setupDOM({
				users: ['admin', 'alice'],
				contactConfigs: [contactConfig('contact_1', { user_id: 'alice', addressbook: 'my book' })],
			});
			getManager();

			const container = document.getElementById('contacts-configs-container')!;
			const item = container.querySelector('.config-item') as HTMLElement;
			expect(item).not.toBeNull();
			expect((item.querySelector('select') as HTMLSelectElement).value).toBe('alice');
			const targetInput = item.querySelector<HTMLInputElement>('input[type="text"]');
			expect(targetInput?.value).toBe('my book');
			expect((item.querySelector('textarea') as HTMLTextAreaElement).value).toBe('{}');
		});

		test('une valeur de calendrier contenant des guillemets ne sort pas de l\'attribut value (XSS)', () => {
			setupDOM({
				calendarConfigs: [calendarConfig('calendar_1', {
					calendar: '"><img src=x onerror=window.__xss=1 data-injected=1>',
				})],
			});
			getManager();

			const container = document.getElementById('calendar-configs-container')!;
			expect(container.querySelector('[data-injected]')).toBeNull();
			expect((window as any).__xss).toBeUndefined();

			const targetInput = container.querySelector<HTMLInputElement>('input[type="text"]');
			expect(targetInput?.value).toBe('"><img src=x onerror=window.__xss=1 data-injected=1>');
		});

		test('le JSON du filtre contenant </textarea> ne sort pas du textarea (XSS)', () => {
			setupDOM({
				contactConfigs: [contactConfig('contact_1', {
					metadata_filter: { x: '</textarea><img src=x onerror=1 data-injected=1>' } as any,
				})],
			});
			getManager();

			const container = document.getElementById('contacts-configs-container')!;
			expect(container.querySelector('[data-injected]')).toBeNull();
			expect((container.querySelector('textarea') as HTMLTextAreaElement).value)
				.toBe(JSON.stringify({ x: '</textarea><img src=x onerror=1 data-injected=1>' }, null, 2));
		});

		test('un nom d\'utilisateur contenant des guillemets ne sort pas de l\'attribut value des <option>', () => {
			const evil = 'alice" onpointerover=alert(1) data-injected=1';
			setupDOM({
				users: ['admin', evil],
				contactConfigs: [contactConfig('contact_1', { user_id: evil })],
			});
			getManager();

			const container = document.getElementById('contacts-configs-container')!;
			const options = container.querySelectorAll('option');
			expect(options.length).toBeGreaterThan(1);
			expect(options[1].getAttribute('value')).toBe(evil);
			expect(options[1].hasAttribute('onpointerover')).toBe(false);
			expect(options[1].hasAttribute('data-injected')).toBe(false);
			expect(options[1].textContent).toBe(evil);
		});

		test('aucun handler d\'événement inline (compatibilité CSP Nextcloud)', () => {
			// Les attributs onclick/onchange sont bloqués par la CSP de
			// Nextcloud (script-src avec nonce, pas d'unsafe-inline) :
			// l'UI ne doit contenir AUCUN handler inline.
			setupDOM({
				contactConfigs: [contactConfig('contact_1')],
				calendarConfigs: [calendarConfig('calendar_1')],
			});
			getManager();

			const inline = document.querySelectorAll('[onclick],[onchange],[oninput],[onload],[onerror]');
			expect(inline.length).toBe(0);
		});

		test('les interactions du DOM sont câblées : case activé, select, input, textarea, suppression', async () => {
			jest.useFakeTimers();
			setupDOM({
				users: ['admin', 'alice'],
				contactConfigs: [contactConfig('contact_1')],
			});
			getManager();

			const container = document.getElementById('contacts-configs-container')!;
			const item = container.querySelector('.config-item') as HTMLElement;

			// Case "activé"
			const checkbox = item.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
			checkbox.checked = false;
			checkbox.dispatchEvent(new Event('change'));

			// Utilisateur
			const select = item.querySelector<HTMLSelectElement>('select')!;
			select.value = 'admin';
			select.dispatchEvent(new Event('change'));

			// Carnet d'adresses
			const input = item.querySelector<HTMLInputElement>('input[type="text"]')!;
			input.value = 'book-xyz';
			input.dispatchEvent(new Event('change'));

			// Filtre
			const textarea = item.querySelector<HTMLTextAreaElement>('textarea')!;
			textarea.value = '{"Classe":"Personne"}';
			textarea.dispatchEvent(new Event('change'));

			jest.advanceTimersByTime(1100);
			await flushAsync();

			const body = lastFetchBody();
			expect(body.sync_contacts_configs).toContain('"enabled":false');
			expect(body.sync_contacts_configs).toContain('"user_id":"admin"');
			expect(body.sync_contacts_configs).toContain('"addressbook":"book-xyz"');
			expect(body.sync_contacts_configs).toContain('"Classe":"Personne"');

			// Suppression via le bouton du DOM
			const deleteBtn = item.querySelector<HTMLButtonElement>('button.icon-delete')!;
			deleteBtn.click();
			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect(lastFetchBody().sync_contacts_configs).toBe('[]');
			expect(container.querySelectorAll('.config-item').length).toBe(0);
		});

		test('les boutons d\'ajout du DOM créent des configs rendues', () => {
			setupDOM({
				users: ['admin', 'alice'],
				contactConfigs: [contactConfig('contact_1')],
			});
			getManager();

			(document.getElementById('add-contact-config') as HTMLButtonElement).click();
			(document.getElementById('add-calendar-config') as HTMLButtonElement).click();

			expect(document.querySelectorAll('#contacts-configs-container .config-item')).toHaveLength(2);
			expect(document.querySelectorAll('#calendar-configs-container .config-item')).toHaveLength(1);
		});
	});

	// ── Mise à jour des configs ──────────────────────────────────────────────

	describe('Mise à jour des configs', () => {
		beforeEach(() => {
			jest.useFakeTimers();
		});

		test('updateConfigTarget met à jour addressbook/calendar', async () => {
			setupDOM({ contactConfigs: [contactConfig('contact_1')], calendarConfigs: [calendarConfig('calendar_1')] });
			const mgr = getManager();

			mgr.updateConfigTarget('contact_1', 'contact', 'book-x');
			mgr.updateConfigTarget('calendar_1', 'calendar', 'cal-y');
			jest.advanceTimersByTime(1100);
			await flushAsync();

			const body = lastFetchBody();
			expect(body.sync_contacts_configs).toContain('"addressbook":"book-x"');
			expect(body.sync_calendar_configs).toContain('"calendar":"cal-y"');
		});

		test('updateConfigFilter avec un objet JSON valide met à jour le filtre', async () => {
			setupDOM({ contactConfigs: [contactConfig('contact_1')] });
			const mgr = getManager();

			mgr.updateConfigFilter('contact_1', 'contact', '{"Classe":"Personne"}');
			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect((mgr as any).contactConfigs[0].metadata_filter).toEqual({ Classe: 'Personne' });
		});

		test('updateConfigFilter avec un JSON invalide conserve la valeur précédente, prévient, et ne sauvegarde pas', async () => {
			setupDOM({ contactConfigs: [contactConfig('contact_1', { metadata_filter: { old: 'value' } })] });
			const mgr = getManager();

			mgr.updateConfigFilter('contact_1', 'contact', '{pas du json');

			expect((mgr as any).contactConfigs[0].metadata_filter).toEqual({ old: 'value' });
			// Feedback utilisateur visible
			expect(document.getElementById('crm-sync-save-status')!.textContent).toContain('invalide');

			jest.advanceTimersByTime(1100);
			await flushAsync();
			expect((global.fetch as jest.Mock)).not.toHaveBeenCalled();
		});

		test('updateConfigFilter rejette un JSON valide mais non-objet (tableau)', async () => {
			setupDOM({ contactConfigs: [contactConfig('contact_1')] });
			const mgr = getManager();

			mgr.updateConfigFilter('contact_1', 'contact', '[1,2]');

			expect((mgr as any).contactConfigs[0].metadata_filter).toEqual({});
			expect(document.getElementById('crm-sync-save-status')!.textContent).toContain('objet JSON');

			jest.advanceTimersByTime(1100);
			await flushAsync();
			expect((global.fetch as jest.Mock)).not.toHaveBeenCalled();
		});

		test('updateConfigFilter rejette null', async () => {
			setupDOM({ contactConfigs: [contactConfig('contact_1')] });
			const mgr = getManager();

			mgr.updateConfigFilter('contact_1', 'contact', 'null');

			expect((mgr as any).contactConfigs[0].metadata_filter).toEqual({});
			jest.advanceTimersByTime(1100);
			await flushAsync();
			expect((global.fetch as jest.Mock)).not.toHaveBeenCalled();
		});

		test('updateConfigEnabled/User/Target avec un id inconnu : no-op sans autosave', async () => {
			setupDOM({ contactConfigs: [contactConfig('contact_1')] });
			const mgr = getManager();

			mgr.updateConfigEnabled('inconnu', 'contact', false);
			mgr.updateConfigUser('inconnu', 'contact', 'bob');
			mgr.updateConfigTarget('inconnu', 'contact', 'x');
			mgr.updateConfigFilter('inconnu', 'contact', '{"a":"b"}');

			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect((global.fetch as jest.Mock)).not.toHaveBeenCalled();
		});

		test('removeConfig supprime la bonne config et déclenche l\'autosave', async () => {
			setupDOM({
				contactConfigs: [contactConfig('contact_1'), contactConfig('contact_2')],
			});
			const mgr = getManager();

			mgr.removeConfig('contact_1', 'contact');
			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect((mgr as any).contactConfigs.map((c: SyncConfig) => c.id)).toEqual(['contact_2']);
			const body = lastFetchBody();
			expect(body.sync_contacts_configs).not.toContain('contact_1');
			expect(body.sync_contacts_configs).toContain('contact_2');
		});

		test('removeConfig avec un id inconnu : no-op sans autosave', async () => {
			setupDOM({ contactConfigs: [contactConfig('contact_1')] });
			const mgr = getManager();

			mgr.removeConfig('inconnu', 'contact');

			jest.advanceTimersByTime(1100);
			await flushAsync();

			expect((mgr as any).contactConfigs).toHaveLength(1);
			expect((global.fetch as jest.Mock)).not.toHaveBeenCalled();
		});

		test('removeConfig avec des IDs dupliqués ne supprime qu\'une seule config', () => {
			// Des données historiques peuvent contenir des doublons (ancien
			// format d'ID Date.now) : la suppression doit être chirurgicale.
			setupDOM({
				contactConfigs: [contactConfig('contact_dup'), contactConfig('contact_dup')],
			});
			const mgr = getManager();

			mgr.removeConfig('contact_dup', 'contact');

			expect((mgr as any).contactConfigs).toHaveLength(1);
		});

		test('deux ajouts successifs produisent des IDs distincts', () => {
			setupDOM({ contactConfigs: [] });
			const mgr = getManager();
			jest.spyOn(Date, 'now').mockReturnValue(1700000000000);

			(mgr as any).addContactConfig();
			(mgr as any).addContactConfig();
			(mgr as any).addCalendarConfig();
			(mgr as any).addCalendarConfig();

			const ids = [
				...(mgr as any).contactConfigs.map((c: SyncConfig) => c.id),
				...(mgr as any).calendarConfigs.map((c: SyncConfig) => c.id),
			];
			expect(new Set(ids).size).toBe(ids.length);
		});

		test('une nouvelle config contact vise le premier utilisateur de la liste', () => {
			setupDOM({ users: ['admin', 'alice'], contactConfigs: [] });
			const mgr = getManager();

			(mgr as any).addContactConfig();

			const config = (mgr as any).contactConfigs[0] as SyncConfig;
			expect(config.user_id).toBe('admin');
			expect(config.enabled).toBe(true);
			expect(config.addressbook).toBe('contacts');
		});

		test('une nouvelle config calendar vise le premier utilisateur et le calendrier personal', () => {
			setupDOM({ users: ['admin', 'alice'], calendarConfigs: [] });
			const mgr = getManager();

			(mgr as any).addCalendarConfig();

			const config = (mgr as any).calendarConfigs[0] as SyncConfig;
			expect(config.user_id).toBe('admin');
			expect(config.calendar).toBe('personal');
		});
	});

	// ── Statut ───────────────────────────────────────────────────────────────

	describe('Affichage du statut', () => {
		test('affiche le succès puis efface après 5 s', async () => {
			jest.useFakeTimers();
			setupDOM({ contactConfigs: [] });
			const mgr = getManager();
			const span = document.getElementById('crm-sync-save-status')!;

			(mgr as any).showStatus('✅ OK', 'success', span);

			expect(span.textContent).toBe('✅ OK');
			expect(span.classList.contains('success')).toBe(true);

			jest.advanceTimersByTime(5000);
			expect(span.textContent).toBe('');
			expect(span.classList.contains('success')).toBe(false);
		});

		test('showStatus préserve les classes CSS existantes du span', () => {
			setupDOM({ contactConfigs: [] });
			const mgr = getManager();
			const span = document.getElementById('crm-sync-save-status')!;
			span.className = 'save-status hidden';

			(mgr as any).showStatus('✅ OK', 'success', span);

			expect(span.classList.contains('save-status')).toBe(true);
			expect(span.classList.contains('hidden')).toBe(true);
			expect(span.classList.contains('success')).toBe(true);
		});

		test('un statut info s\'efface après 3 s', () => {
			jest.useFakeTimers();
			setupDOM({ contactConfigs: [] });
			const mgr = getManager();
			const span = document.getElementById('crm-sync-save-status')!;

			(mgr as any).showStatus('💾 En cours', 'info', span);
			expect(span.classList.contains('info')).toBe(true);

			jest.advanceTimersByTime(3000);
			expect(span.textContent).toBe('');
			expect(span.classList.contains('info')).toBe(false);
		});
	});
});
