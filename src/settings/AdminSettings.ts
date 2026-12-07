

export class GeneralSettingsManager {
    private saveBtn: HTMLButtonElement;
    private configPathInput: HTMLInputElement;
    private vaultPathInput: HTMLInputElement;
    private statusSpan: HTMLSpanElement;

    constructor() {
        this.saveBtn = document.getElementById('crm-save-settings') as HTMLButtonElement;
        this.configPathInput = document.getElementById('crm-config-path') as HTMLInputElement;
        this.vaultPathInput = document.getElementById('crm-vault-path') as HTMLInputElement;
        this.statusSpan = document.getElementById('crm-save-status') as HTMLSpanElement;

        console.log('🔧 GeneralSettingsManager initialized');
        console.log('  - saveBtn:', this.saveBtn);
        console.log('  - configPathInput:', this.configPathInput);
        console.log('  - vaultPathInput:', this.vaultPathInput);
        console.log('  - statusSpan:', this.statusSpan);

        if (this.saveBtn) {
            this.saveBtn.addEventListener('click', () => this.saveSettings());
            console.log('✅ Click listener attached to save button');
        } else {
            console.error('❌ Save button not found!');
        }
    }

    private async saveSettings() {
        console.log('💾 saveSettings called');
        const configPath = this.configPathInput.value.trim();
        const vaultPath = this.vaultPathInput.value.trim();

        console.log('  - configPath:', configPath);
        console.log('  - vaultPath:', vaultPath);

        if (!configPath || !vaultPath) {
            this.showStatus('Veuillez remplir tous les champs', 'error');
            return;
        }

        try {
            this.saveBtn.disabled = true;
            this.saveBtn.textContent = '⏳ Enregistrement...';

            const url = (window as any).OC.generateUrl('/apps/crm/settings/general');
            console.log('📡 Sending request to:', url);
            
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'requesttoken': (window as any).OC.requestToken
                },
                body: JSON.stringify({
                    config_path: configPath,
                    vault_path: vaultPath
                })
            });

            console.log('📥 Response status:', response.status);

            if (!response.ok) {
                const errorText = await response.text();
                console.error('❌ Response error:', errorText);
                throw new Error('Erreur lors de l\'enregistrement');
            }

            const data = await response.json();
            console.log('✅ Response data:', data);
            this.showStatus(data.message || 'Paramètres enregistrés !', 'success');
            
            // Informer l'utilisateur qu'un rechargement peut être nécessaire
            setTimeout(() => {
                this.showStatus('⚠️ Rechargez la page CRM pour appliquer les changements', 'error');
            }, 2000);

        } catch (error) {
            console.error('Erreur:', error);
            this.showStatus('Erreur lors de l\'enregistrement', 'error');
        } finally {
            this.saveBtn.disabled = false;
            this.saveBtn.textContent = '💾 Enregistrer les paramètres';
        }
    }

    private showStatus(message: string, type: 'success' | 'error') {
        this.statusSpan.textContent = message;
        this.statusSpan.className = type;
        
        setTimeout(() => {
            if (type === 'success') {
                this.statusSpan.textContent = '';
                this.statusSpan.className = '';
            }
        }, 5000);
    }
}

// La synchronisation contacts/calendrier est entièrement gérée par MultiSyncSettings.ts
// qui écoute #crm-save-sync-settings et envoie les bons champs au backend.

document.addEventListener('DOMContentLoaded', () => {
    console.log("✅ CRM admin.ts chargé");
    new GeneralSettingsManager();
});
