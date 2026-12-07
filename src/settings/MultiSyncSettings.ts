interface SyncConfig {
    id: string;
    enabled: boolean;
    user_id: string;
    addressbook?: string;
    calendar?: string;
    metadata_filter: Record<string, string>;
}

export class MultiSyncSettingsManager {
    private contactConfigs: SyncConfig[] = [];
    private calendarConfigs: SyncConfig[] = [];
    private users: string[] = [];
    private autoSaveTimeout: NodeJS.Timeout | null = null;
    private isAutoSaving = false;
    private saveQueuedDuringSave = false;
    private idCounter = 0;
    /** Vrai si les configs serveur étaient illisibles : toute sauvegarde est bloquée */
    private configsLoadFailed = false;
    /** Valeur serveur de sync_calendar_array_properties, au cas où aucun champ
     *  du DOM ne permet de l'éditer (ne doit jamais être écrasée par défaut) */
    private calendarArrayPropertiesFallback: string | undefined;

    constructor() {
        // Attendre que le DOM soit prêt
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => this.initializeWithData());
        } else {
            this.initializeWithData();
        }
    }

    private initializeWithData(): void {
        // Récupérer les données depuis les attributs data-
        const crmElement = document.getElementById('crm-admin-settings');

        if (!crmElement) {
            console.error('Élément crm-admin-settings non trouvé !');
            this.users = ['admin'];
            return;
        }

        // Chaque attribut est parsé indépendamment : une donnée corrompue ne
        // doit ni fausser les autres, ni permettre d'écraser le serveur.
        this.users = this.parseJsonArray(crmElement.dataset.users);
        if (this.users.length === 0) {
            this.users = ['admin'];
        }

        this.contactConfigs = this.parseJsonArray(crmElement.dataset.contactsConfigs);
        this.calendarConfigs = this.parseJsonArray(crmElement.dataset.calendarConfigs);

        this.calendarArrayPropertiesFallback = crmElement.dataset.calendarArrayProperties;

        if (this.configsLoadFailed) {
            // Sauvegarder maintenant reviendrait à envoyer des configs vides et
            // à détruire celles du serveur : on bloque et on prévient.
            console.error('Configs existantes illisibles : sauvegarde désactivée.');
            const statusSpan = document.getElementById('crm-sync-save-status');
            if (statusSpan) {
                this.showStatus('❌ Configurations existantes illisibles — sauvegarde désactivée, rechargez la page', 'error', statusSpan);
            }
            const saveBtn = document.getElementById('crm-save-sync-settings') as HTMLButtonElement | null;
            if (saveBtn) {
                saveBtn.disabled = true;
            }
        }

        // Initialiser l'interface
        this.initializeInterface();
        this.setupAutoSave();
    }

    private parseJsonArray(raw: string | undefined): any[] {
        if (!raw) {
            return [];
        }
        try {
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) {
                throw new Error('Attendu : un tableau JSON');
            }
            return parsed;
        } catch (e) {
            console.error('Erreur parsing données initiales:', e);
            this.configsLoadFailed = true;
            return [];
        }
    }

    private initializeInterface(): void {
        this.renderContactConfigs();
        this.renderCalendarConfigs();
        this.setupEventListeners();
    }

    private setupEventListeners(): void {
        // Boutons d'ajout de configuration
        document.getElementById('add-contact-config')?.addEventListener('click', () => this.addContactConfig());
        document.getElementById('add-calendar-config')?.addEventListener('click', () => this.addCalendarConfig());

        // Bouton de sauvegarde manuel
        document.getElementById('crm-save-sync-settings')?.addEventListener('click', () => this.saveSyncSettings());

        // Export / import de la configuration complète
        document.getElementById('crm-export-config')?.addEventListener('click', () => this.exportConfig());
        document.getElementById('crm-import-config')?.addEventListener('click', () => {
            (document.getElementById('crm-import-config-file') as HTMLInputElement | null)?.click();
        });
        document.getElementById('crm-import-config-file')?.addEventListener('change', (event) => {
            this.handleImportFile(event);
        });
    }

    /**
     * Télécharge un export JSON de la configuration serveur. Le fichier est
     * généré côté navigateur depuis la réponse de l'API (pas de innerHTML).
     */
    private async exportConfig(): Promise<void> {
        const exportBtn = document.getElementById('crm-export-config') as HTMLButtonElement | null;
        try {
            if (exportBtn) {
                exportBtn.disabled = true;
            }
            this.showFeedback('📤 Export en cours...', 'info');

            const url = (window as any).OC.generateUrl('/apps/crm/settings/export');
            const response = await fetch(url, {
                method: 'GET',
                headers: {
                    'requesttoken': (window as any).OC.requestToken
                }
            });
            if (!response.ok) {
                throw new Error(`Erreur HTTP: ${response.status}`);
            }

            const payload = await response.json();
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
            const objectUrl = URL.createObjectURL(blob);

            const link = document.createElement('a');
            link.href = objectUrl;
            const date = new Date().toISOString().slice(0, 10);
            link.download = `crm-config-${date}.json`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(objectUrl);

            this.showFeedback('✅ Configuration exportée', 'success');
        } catch (error) {
            console.error('Erreur export:', error);
            this.showFeedback('❌ Erreur lors de l\'export', 'error');
        } finally {
            if (exportBtn) {
                exportBtn.disabled = false;
            }
        }
    }

    /** Lit le fichier choisi et l'envoie à l'API d'import */
    private async handleImportFile(event: Event): Promise<void> {
        const input = event.target as HTMLInputElement;
        const file = input?.files?.[0];
        if (!file) {
            return;
        }

        const importBtn = document.getElementById('crm-import-config') as HTMLButtonElement | null;
        try {
            if (importBtn) {
                importBtn.disabled = true;
            }
            this.showFeedback('⏳ Import en cours...', 'info');

            const content = await file.text();
            let payload: unknown;
            try {
                payload = JSON.parse(content);
            } catch (e) {
                this.showFeedback('❌ Fichier JSON invalide', 'error');
                return;
            }

            const url = (window as any).OC.generateUrl('/apps/crm/settings/import');
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'requesttoken': (window as any).OC.requestToken
                },
                body: JSON.stringify(payload)
            });
            if (!response.ok) {
                throw new Error(`Erreur HTTP: ${response.status}`);
            }

            const result = await response.json();
            // Le backend renvoie la liste des clés inconnues ignorées
            const ignoredCount = Array.isArray(result.ignored) ? result.ignored.length : 0;
            const ignoredPart = ignoredCount > 0 ? `, ${ignoredCount} clé(s) inconnue(s) ignorée(s)` : '';
            this.showFeedback(`✅ ${result.imported} réglage(s) importé(s)${ignoredPart} — rechargement...`, 'success');

            // Les valeurs importées ne sont pas dans le DOM courant : recharger
            // pour que l'interface reflète l'état serveur.
            setTimeout(() => this.reloadPage(), 1500);
        } catch (error) {
            console.error('Erreur import:', error);
            this.showFeedback('❌ Erreur lors de l\'import', 'error');
        } finally {
            if (importBtn) {
                importBtn.disabled = false;
            }
            // Permet de re-sélectionner le même fichier ensuite
            if (input) {
                input.value = '';
            }
        }
    }

    /** Isolée pour être stubbable dans les tests (location.reload n'existe pas en jsdom) */
    protected reloadPage(): void {
        window.location.reload();
    }

    private setupAutoSave(): void {
        // IDs réels du template admin-settings-multi.php (pluriel : sync_contacts_*)
        const globalFields = [
            'sync_contacts_global_enabled',
            'sync_contacts_global_class',
            'sync_contacts_global_mapping',
            'sync_contacts_global_filter',
            'sync_calendar_global_enabled',
            'sync_calendar_global_class',
            'sync_calendar_global_mapping',
            'sync_calendar_global_filter'
        ];

        globalFields.forEach(fieldId => {
            const field = document.getElementById(fieldId);
            if (field) {
                field.addEventListener('input', () => this.autoSaveAfterDelay());
                field.addEventListener('change', () => this.autoSaveAfterDelay());
            }
        });
    }

    private autoSaveAfterDelay(): void {
        if (this.autoSaveTimeout) {
            clearTimeout(this.autoSaveTimeout);
        }

        this.autoSaveTimeout = setTimeout(() => {
            this.saveSyncSettings(true);
        }, 1000);
    }

    /** IDs uniques même en cas de double-clic dans la même milliseconde */
    private generateId(prefix: string): string {
        this.idCounter += 1;
        return `${prefix}_${Date.now()}_${this.idCounter}_${Math.random().toString(36).slice(2, 8)}`;
    }

    private addContactConfig(): void {
        const newConfig: SyncConfig = {
            id: this.generateId('contact'),
            enabled: true,
            user_id: this.users[0] || 'admin',
            addressbook: 'contacts',
            metadata_filter: {}
        };

        this.contactConfigs.push(newConfig);
        this.renderContactConfigs();
    }

    private addCalendarConfig(): void {
        const newConfig: SyncConfig = {
            id: this.generateId('calendar'),
            enabled: true,
            user_id: this.users[0] || 'admin',
            calendar: 'personal',
            metadata_filter: {}
        };

        this.calendarConfigs.push(newConfig);
        this.renderCalendarConfigs();
    }

    private renderContactConfigs(): void {
        const container = document.getElementById('contacts-configs-container');
        if (!container) return;

        container.innerHTML = '';

        this.contactConfigs.forEach((config, index) => {
            const configEl = this.createConfigElement(config, index, 'contact');
            container.appendChild(configEl);
        });
    }

    private renderCalendarConfigs(): void {
        const container = document.getElementById('calendar-configs-container');
        if (!container) return;

        container.innerHTML = '';

        this.calendarConfigs.forEach((config, index) => {
            const configEl = this.createConfigElement(config, index, 'calendar');
            container.appendChild(configEl);
        });
    }

    private createFieldGroup(labelText: string): HTMLElement {
        const group = document.createElement('div');
        group.className = 'field-group';
        const label = document.createElement('label');
        label.textContent = labelText;
        group.appendChild(label);
        return group;
    }

    /**
     * Construit l'UI d'une config via les API DOM (pas de innerHTML avec
     * interpolation) : les valeurs ne peuvent pas casser les attributs ni
     * injecter de HTML, et les callbacks sont attachés par addEventListener,
     * compatible avec la CSP de Nextcloud (pas de handlers inline).
     */
    private createConfigElement(config: SyncConfig, index: number, type: 'contact' | 'calendar'): HTMLElement {
        const div = document.createElement('div');
        div.className = 'config-item';

        // En-tête : case activé + bouton supprimer
        const header = document.createElement('div');
        header.className = 'config-header';

        const headerLabel = document.createElement('label');

        const enabledCheckbox = document.createElement('input');
        enabledCheckbox.type = 'checkbox';
        enabledCheckbox.checked = config.enabled;
        enabledCheckbox.addEventListener('change', () => {
            this.updateConfigEnabled(config.id, type, enabledCheckbox.checked);
        });
        headerLabel.appendChild(enabledCheckbox);
        headerLabel.appendChild(document.createTextNode(`Configuration ${type} #${index + 1}`));

        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'icon-delete';
        deleteButton.textContent = 'Supprimer';
        deleteButton.addEventListener('click', () => this.removeConfig(config.id, type));

        header.appendChild(headerLabel);
        header.appendChild(deleteButton);

        // Champs
        const fields = document.createElement('div');
        fields.className = 'config-fields';

        const userGroup = this.createFieldGroup('Utilisateur :');
        const userSelect = document.createElement('select');
        const userChoices = this.users.length > 0 ? this.users : ['admin'];
        userChoices.forEach(user => {
            const option = document.createElement('option');
            option.value = user;
            option.textContent = user;
            option.selected = user === config.user_id;
            userSelect.appendChild(option);
        });
        userSelect.addEventListener('change', () => this.updateConfigUser(config.id, type, userSelect.value));
        userGroup.appendChild(userSelect);

        const targetGroup = this.createFieldGroup(type === 'contact' ? 'Carnet d\'adresses :' : 'Calendrier :');
        const targetInput = document.createElement('input');
        targetInput.type = 'text';
        targetInput.value = type === 'contact' ? (config.addressbook || 'contacts') : (config.calendar || 'personal');
        targetInput.addEventListener('change', () => this.updateConfigTarget(config.id, type, targetInput.value));
        targetGroup.appendChild(targetInput);

        const filterGroup = this.createFieldGroup('Filtre métadonnées (JSON) :');
        const filterTextarea = document.createElement('textarea');
        filterTextarea.placeholder = '{"champ": "valeur"}';
        filterTextarea.value = JSON.stringify(config.metadata_filter, null, 2);
        filterTextarea.addEventListener('change', () => this.updateConfigFilter(config.id, type, filterTextarea.value));
        filterGroup.appendChild(filterTextarea);

        fields.appendChild(userGroup);
        fields.appendChild(targetGroup);
        fields.appendChild(filterGroup);

        div.appendChild(header);
        div.appendChild(fields);
        return div;
    }

    // Méthodes publiques pour les callbacks
    removeConfig(id: string, type: 'contact' | 'calendar'): void {
        const configs = type === 'contact' ? this.contactConfigs : this.calendarConfigs;
        const index = configs.findIndex(c => c.id === id);
        if (index === -1) return;

        configs.splice(index, 1);
        if (type === 'contact') {
            this.renderContactConfigs();
        } else {
            this.renderCalendarConfigs();
        }
        this.autoSaveAfterDelay();
    }

    updateConfigEnabled(id: string, type: 'contact' | 'calendar', enabled: boolean): void {
        const configs = type === 'contact' ? this.contactConfigs : this.calendarConfigs;
        const config = configs.find(c => c.id === id);
        if (config) {
            config.enabled = enabled;
            this.autoSaveAfterDelay();
        }
    }

    updateConfigUser(id: string, type: 'contact' | 'calendar', userId: string): void {
        const configs = type === 'contact' ? this.contactConfigs : this.calendarConfigs;
        const config = configs.find(c => c.id === id);
        if (config) {
            config.user_id = userId;
            this.autoSaveAfterDelay();
        }
    }

    updateConfigTarget(id: string, type: 'contact' | 'calendar', target: string): void {
        const configs = type === 'contact' ? this.contactConfigs : this.calendarConfigs;
        const config = configs.find(c => c.id === id);
        if (config) {
            if (type === 'contact') {
                config.addressbook = target;
            } else {
                config.calendar = target;
            }
            this.autoSaveAfterDelay();
        }
    }

    updateConfigFilter(id: string, type: 'contact' | 'calendar', filterJson: string): void {
        const configs = type === 'contact' ? this.contactConfigs : this.calendarConfigs;
        const config = configs.find(c => c.id === id);
        if (!config) return;

        let filter: unknown;
        try {
            filter = JSON.parse(filterJson || '{}');
        } catch (e) {
            console.error('Erreur parsing filter:', e);
            this.showFeedback('❌ JSON du filtre invalide — valeur précédente conservée', 'error');
            return;
        }

        // Un JSON valide mais non-objet ([1,2], null, 42...) n'est pas un
        // Record<string, string> : le backend attend un objet.
        if (typeof filter !== 'object' || filter === null || Array.isArray(filter)) {
            this.showFeedback('❌ Le filtre doit être un objet JSON — valeur précédente conservée', 'error');
            return;
        }

        config.metadata_filter = filter as Record<string, string>;
        this.autoSaveAfterDelay();
    }

    private showFeedback(message: string, type: 'success' | 'error' | 'info'): void {
        const statusSpan = document.getElementById('crm-sync-save-status');
        if (statusSpan) {
            this.showStatus(message, type, statusSpan);
        }
    }

    private async saveSyncSettings(isAutoSave: boolean = false): Promise<void> {
        // Données initiales illisibles : persister maintenant détruirait les
        // configs du serveur (elles seraient écrasées par l'état vide).
        if (this.configsLoadFailed) {
            return;
        }

        // Une seule requête à la fois : les réponses qui se croisent rendraient
        // la dernière version arrivée au serveur imprévisible. On met en file
        // d'attente une re-sauvegarde après la requête en vol.
        if (this.isAutoSaving) {
            this.saveQueuedDuringSave = true;
            if (!isAutoSave) {
                this.showFeedback('⏳ Une sauvegarde est déjà en cours — la vôtre suit immédiatement', 'info');
            }
            return;
        }

        // Le contenu d'un autosave en attente serait périmé : on l'annule.
        if (this.autoSaveTimeout) {
            clearTimeout(this.autoSaveTimeout);
            this.autoSaveTimeout = null;
        }

        const saveBtn = document.getElementById('crm-save-sync-settings') as HTMLButtonElement | null;
        const statusSpan = document.getElementById('crm-sync-save-status') as HTMLSpanElement | null;

        this.isAutoSaving = true;
        try {
            if (!isAutoSave && saveBtn) {
                saveBtn.disabled = true;
                saveBtn.textContent = '⏳ Enregistrement...';
            } else if (isAutoSave && statusSpan) {
                this.showStatus('💾 Sauvegarde automatique...', 'info', statusSpan);
            }

            // Récupérer toutes les valeurs des champs globaux
            const globalSettings: Record<string, string | boolean> = {
                sync_contacts_global_enabled: (document.getElementById('sync_contacts_global_enabled') as HTMLInputElement)?.checked || false,
                sync_contacts_global_class: (document.getElementById('sync_contacts_global_class') as HTMLInputElement)?.value || 'Personne',
                sync_contacts_global_mapping: (document.getElementById('sync_contacts_global_mapping') as HTMLTextAreaElement)?.value || '{}',
                sync_contacts_global_filter: (document.getElementById('sync_contacts_global_filter') as HTMLTextAreaElement)?.value || '{}',

                sync_calendar_global_enabled: (document.getElementById('sync_calendar_global_enabled') as HTMLInputElement)?.checked || false,
                sync_calendar_global_class: (document.getElementById('sync_calendar_global_class') as HTMLInputElement)?.value || 'Action',
                sync_calendar_global_mapping: (document.getElementById('sync_calendar_global_mapping') as HTMLTextAreaElement)?.value || '{}',
                sync_calendar_global_filter: (document.getElementById('sync_calendar_global_filter') as HTMLTextAreaElement)?.value || '{}',

                sync_contacts_configs: JSON.stringify(this.contactConfigs),
                sync_calendar_configs: JSON.stringify(this.calendarConfigs)
            };

            // sync_calendar_array_properties : si aucun champ du DOM ne permet
            // de l'éditer, on renvoie la valeur serveur telle quelle (ou on
            // l'omet : le backend ne doit jamais l'écraser par défaut).
            const arrayPropertiesField = document.getElementById('crm-sync-calendar-array-properties') as HTMLTextAreaElement | null;
            const arrayPropertiesRaw = arrayPropertiesField?.value ?? this.calendarArrayPropertiesFallback;
            if (arrayPropertiesRaw !== undefined) {
                globalSettings.sync_calendar_array_properties = arrayPropertiesRaw;
            }

            // Requête vers l'API
            const url = (window as any).OC.generateUrl('/apps/crm/settings/sync');
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'requesttoken': (window as any).OC.requestToken
                },
                body: JSON.stringify(globalSettings)
            });

            if (response.ok) {
                await response.json();
                if (statusSpan) {
                    const message = isAutoSave ? '✅ Sauvé automatiquement' : '✅ Configuration sauvegardée !';
                    this.showStatus(message, 'success', statusSpan);
                }
            } else {
                throw new Error(`Erreur HTTP: ${response.status}`);
            }

        } catch (error) {
            console.error('Erreur sauvegarde:', error);
            const statusSpan = document.getElementById('crm-sync-save-status') as HTMLSpanElement | null;
            if (statusSpan) {
                this.showStatus('❌ Erreur lors de la sauvegarde', 'error', statusSpan);
            }
        } finally {
            this.isAutoSaving = false;
            if (!isAutoSave && saveBtn) {
                saveBtn.disabled = false;
                saveBtn.textContent = '💾 Sauvegarder';
            }
            if (this.saveQueuedDuringSave) {
                this.saveQueuedDuringSave = false;
                void this.saveSyncSettings(true);
            }
        }
    }

    private showStatus(message: string, type: 'success' | 'error' | 'info', statusElement: HTMLElement): void {
        statusElement.textContent = message;
        // Préserve les classes CSS existantes du span (ex. 'save-status')
        statusElement.classList.remove('success', 'error', 'info');
        statusElement.classList.add(type);

        setTimeout(() => {
            if (type === 'success' || type === 'info') {
                statusElement.textContent = '';
                statusElement.classList.remove(type);
            }
        }, type === 'info' ? 3000 : 5000);
    }
}

// Rendre accessible globalement (rétrocompatibilité ; la classe n'en dépend plus)
(window as any).multiSyncApp = new MultiSyncSettingsManager();
