import { GeneralSettingsManager } from '../../src/settings/AdminSettings';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function setupDOM(overrides: Partial<{
  configPath: string;
  vaultPath: string;
}> = {}) {
  document.body.innerHTML = `
    <button id="crm-save-settings">💾 Enregistrer la configuration générale</button>
    <input  id="crm-config-path" value="${overrides.configPath ?? '/apps/crm/config'}" />
    <input  id="crm-vault-path"  value="${overrides.vaultPath  ?? 'vault'}" />
    <span   id="crm-save-status"></span>
  `;
}

function mockFetchOk(body: object = { status: 'ok', message: 'Paramètres enregistrés avec succès' }) {
  (global.fetch as jest.Mock).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => body,
  });
}

function mockFetchError(status = 500) {
  (global.fetch as jest.Mock).mockResolvedValueOnce({
    ok: false,
    status,
    text: async () => 'Internal Server Error',
    json: async () => ({ error: 'Server error' }),
  });
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('GeneralSettingsManager', () => {
  beforeEach(() => {
    global.fetch = jest.fn();
    setupDOM();
  });

  afterEach(() => {
    document.body.innerHTML = '';
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  // ── Initialisation DOM ──────────────────────────────────────────────────────

  describe('Initialisation', () => {
    test('trouve tous les éléments DOM requis', () => {
      expect(() => new GeneralSettingsManager()).not.toThrow();
    });

    test('attache un listener de clic sur le bouton Save', () => {
      new GeneralSettingsManager();
      const btn = document.getElementById('crm-save-settings') as HTMLButtonElement;
      // Une fois instancié, le bouton doit avoir un listener — on vérifie via un clic
      // sans crash (fetch mock en place)
      mockFetchOk();
      expect(() => btn.click()).not.toThrow();
    });

    test('lit les valeurs initiales des inputs', () => {
      setupDOM({ configPath: '/custom/path', vaultPath: 'my-vault' });
      new GeneralSettingsManager();
      expect((document.getElementById('crm-config-path') as HTMLInputElement).value).toBe('/custom/path');
      expect((document.getElementById('crm-vault-path')  as HTMLInputElement).value).toBe('my-vault');
    });
  });

  // ── Validation ──────────────────────────────────────────────────────────────

  describe('Validation des champs', () => {
    test('affiche une erreur si config_path est vide', async () => {
      setupDOM({ configPath: '', vaultPath: 'vault' });
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      await Promise.resolve(); // flush microtasks

      const status = document.getElementById('crm-save-status') as HTMLSpanElement;
      expect(status.textContent).toBe('Veuillez remplir tous les champs');
      expect(status.className).toBe('error');
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test('affiche une erreur si vault_path est vide', async () => {
      setupDOM({ configPath: '/apps/crm/config', vaultPath: '' });
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      await Promise.resolve();

      const status = document.getElementById('crm-save-status') as HTMLSpanElement;
      expect(status.textContent).toBe('Veuillez remplir tous les champs');
      expect(status.className).toBe('error');
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test('ne bloque pas si les deux champs sont remplis', async () => {
      mockFetchOk();
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      await Promise.resolve();

      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
  });

  // ── Payload envoyé ──────────────────────────────────────────────────────────

  describe('Requête fetch', () => {
    test('envoie POST vers /apps/crm/settings/general', async () => {
      mockFetchOk();
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      // Attendre la fin de la promesse async
      await new Promise(r => setTimeout(r, 0));

      expect(global.fetch).toHaveBeenCalledWith(
        '/apps/crm/settings/general',
        expect.objectContaining({ method: 'POST' })
      );
    });

    test('inclut config_path et vault_path dans le body JSON', async () => {
      setupDOM({ configPath: '/my/config', vaultPath: 'my-vault' });
      mockFetchOk();
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      await new Promise(r => setTimeout(r, 0));

      const [, options] = (global.fetch as jest.Mock).mock.calls[0];
      const body = JSON.parse(options.body);
      expect(body.config_path).toBe('/my/config');
      expect(body.vault_path).toBe('my-vault');
    });

    test('envoie le CSRF token dans les headers', async () => {
      mockFetchOk();
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      await new Promise(r => setTimeout(r, 0));

      const [, options] = (global.fetch as jest.Mock).mock.calls[0];
      expect(options.headers['requesttoken']).toBe('test-token');
      expect(options.headers['Content-Type']).toBe('application/json');
    });

    test('trim les espaces dans les valeurs avant envoi', async () => {
      setupDOM({ configPath: '  /trimmed/path  ', vaultPath: '  trimmed-vault  ' });
      mockFetchOk();
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      await new Promise(r => setTimeout(r, 0));

      const [, options] = (global.fetch as jest.Mock).mock.calls[0];
      const body = JSON.parse(options.body);
      expect(body.config_path).toBe('/trimmed/path');
      expect(body.vault_path).toBe('trimmed-vault');
    });
  });

  // ── Chargement / désactivation du bouton ────────────────────────────────────

  describe('État du bouton pendant la sauvegarde', () => {
    test('désactive le bouton pendant la requête', async () => {
      let resolveFetch!: (v: any) => void;
      (global.fetch as jest.Mock).mockReturnValueOnce(new Promise(r => { resolveFetch = r; }));

      new GeneralSettingsManager();
      const btn = document.getElementById('crm-save-settings') as HTMLButtonElement;

      btn.click();
      await Promise.resolve(); // 1er tick : la promesse fetch est lancée

      expect(btn.disabled).toBe(true);
      expect(btn.textContent).toBe('⏳ Enregistrement...');

      // Résoudre la requête
      resolveFetch({ ok: true, status: 200, json: async () => ({ message: 'ok' }) });
      await new Promise(r => setTimeout(r, 0));
    });

    test('réactive le bouton après un succès', async () => {
      mockFetchOk();
      new GeneralSettingsManager();
      const btn = document.getElementById('crm-save-settings') as HTMLButtonElement;

      btn.click();
      await new Promise(r => setTimeout(r, 0));

      expect(btn.disabled).toBe(false);
      expect(btn.textContent).toBe('💾 Enregistrer les paramètres');
    });

    test('réactive le bouton après une erreur HTTP', async () => {
      mockFetchError(500);
      new GeneralSettingsManager();
      const btn = document.getElementById('crm-save-settings') as HTMLButtonElement;

      btn.click();
      await new Promise(r => setTimeout(r, 0));

      expect(btn.disabled).toBe(false);
    });
  });

  // ── Retour serveur ──────────────────────────────────────────────────────────

  describe('Affichage du statut', () => {
    test('affiche le message de succès retourné par le serveur', async () => {
      mockFetchOk({ status: 'ok', message: 'Paramètres enregistrés avec succès' });
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      await new Promise(r => setTimeout(r, 0));

      const status = document.getElementById('crm-save-status') as HTMLSpanElement;
      expect(status.textContent).toBe('Paramètres enregistrés avec succès');
      expect(status.className).toBe('success');
    });

    test('affiche un message générique si le serveur ne renvoie pas de message', async () => {
      mockFetchOk({ status: 'ok' }); // pas de champ message
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      await new Promise(r => setTimeout(r, 0));

      const status = document.getElementById('crm-save-status') as HTMLSpanElement;
      expect(status.textContent).toBe('Paramètres enregistrés !');
    });

    test('affiche une erreur en cas de réponse HTTP non-ok', async () => {
      mockFetchError(500);
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      await new Promise(r => setTimeout(r, 0));

      const status = document.getElementById('crm-save-status') as HTMLSpanElement;
      expect(status.textContent).toBe('Erreur lors de l\'enregistrement');
      expect(status.className).toBe('error');
    });

    test('affiche une erreur réseau (fetch rejeté)', async () => {
      (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('Network error'));
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();
      await new Promise(r => setTimeout(r, 0));

      const status = document.getElementById('crm-save-status') as HTMLSpanElement;
      expect(status.textContent).toBe('Erreur lors de l\'enregistrement');
      expect(status.className).toBe('error');
    });

    test('efface le message de succès après 5 secondes', async () => {
      jest.useFakeTimers();
      mockFetchOk();
      new GeneralSettingsManager();

      document.getElementById('crm-save-settings')!.click();

      // Vider la file des microtâches sans utiliser setTimeout (incompatible avec fakeTimers)
      for (let i = 0; i < 20; i++) await Promise.resolve();

      const status = document.getElementById('crm-save-status') as HTMLSpanElement;
      expect(status.className).toBe('success');

      // Avancer jusqu'à l'expiration du timer de nettoyage (5000 ms)
      jest.advanceTimersByTime(5000);
      await Promise.resolve(); // laisser les callbacks post-timer s'exécuter

      expect(status.textContent).toBe('');
      expect(status.className).toBe('');
    });
  });

  // ── Pas de doublon de listener (SyncSettingsManager supprimé) ───────────────

  describe('Absence de conflit SyncSettingsManager', () => {
    test('le bouton #crm-save-sync-settings n\'est pas écouté par AdminSettings.ts', () => {
      // On vérifie qu'aucun abonnement n'est enregistré sur ce bouton depuis AdminSettings
      document.body.innerHTML += '<button id="crm-save-sync-settings"></button>';
      new GeneralSettingsManager();

      const syncBtn = document.getElementById('crm-save-sync-settings') as HTMLButtonElement;
      const spy = jest.fn();
      // On remplace fetch par le spy pour détecter un appel non voulu
      (global.fetch as jest.Mock) = spy;

      syncBtn.click();
      expect(spy).not.toHaveBeenCalled();
    });
  });
});
