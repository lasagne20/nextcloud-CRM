<?php

namespace OCA\CRM\Controller;

use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\DataResponse;
use OCP\IConfig;
use OCP\IRequest;

class SettingsController extends Controller {
    private IConfig $config;

    /**
     * Clés de configuration exportables/importables. Les clés techniques
     * (enabled, installed_version, types...) en sont exclues : elles sont
     * gérées par le serveur Nextcloud et ne doivent jamais être écrasées.
     */
    private const EXPORTABLE_KEYS = [
        'config',
        'config_path',
        'vault_path',
        'sync_contacts_global_enabled',
        'sync_contacts_global_class',
        'sync_contacts_global_mapping',
        'sync_contacts_global_filter',
        'sync_contacts_configs',
        'sync_calendar_global_enabled',
        'sync_calendar_global_class',
        'sync_calendar_global_mapping',
        'sync_calendar_global_filter',
        'sync_calendar_array_properties',
        'sync_calendar_configs',
        'animation_configs',
    ];

    public function __construct(string $appName, IRequest $request, IConfig $config) {
        parent::__construct($appName, $request);
        $this->config = $config;
    }

    /**
     * @AdminRequired
     * @CSRFCheck
     */
    public function save(array $config): DataResponse {
        $this->config->setAppValue($this->appName, 'config', json_encode($config));
        return new DataResponse(['status' => 'ok']);
    }

    /**
     * @AdminRequired
     * @CSRFCheck
     */
    public function saveGeneralSettings(string $config_path, string $vault_path): DataResponse {
        $this->config->setAppValue($this->appName, 'config_path', $config_path);
        $this->config->setAppValue($this->appName, 'vault_path', $vault_path);
        return new DataResponse(['status' => 'ok', 'message' => 'Paramètres enregistrés avec succès']);
    }

    /**
     * @AdminRequired
     * @NoCSRFRequired
     */
    public function getGeneralSettings(): DataResponse {
        return new DataResponse([
            'config_path' => $this->config->getAppValue($this->appName, 'config_path', '/apps/crm/config'),
            'vault_path' => $this->config->getAppValue($this->appName, 'vault_path', 'vault')
        ]);
    }

    /**
     * @AdminRequired
     * @CSRFCheck
     */
    public function saveSyncSettings(): DataResponse {
        try {
            // Lire le JSON depuis le body de la requête (Nextcloud lit php://input en premier)
            $jsonBody = $this->getJsonBody();
            $params = json_decode($jsonBody ?? '', true);

            if ($params === null) {
                // Fallback: essayer les paramètres POST standards
                $params = $this->request->getParams();
            }
            
            $sync_contacts_global_enabled = $params['sync_contacts_global_enabled'] ?? false;
            $sync_contacts_global_class = $params['sync_contacts_global_class'] ?? 'Personne';
            $sync_contacts_global_mapping = $params['sync_contacts_global_mapping'] ?? '{}';
            $sync_contacts_global_filter = $params['sync_contacts_global_filter'] ?? '{}';
            
            $sync_calendar_global_enabled = $params['sync_calendar_global_enabled'] ?? false;
            $sync_calendar_global_class = $params['sync_calendar_global_class'] ?? 'Action';
            $sync_calendar_global_mapping = $params['sync_calendar_global_mapping'] ?? '{}';
            $sync_calendar_global_filter = $params['sync_calendar_global_filter'] ?? '{}';
            
            $this->config->setAppValue($this->appName, 'sync_contacts_global_enabled', $sync_contacts_global_enabled ? '1' : '0');
            $this->config->setAppValue($this->appName, 'sync_contacts_global_class', $sync_contacts_global_class);
            $this->config->setAppValue($this->appName, 'sync_contacts_global_mapping', $sync_contacts_global_mapping);
            $this->config->setAppValue($this->appName, 'sync_contacts_global_filter', $sync_contacts_global_filter);
            
            $this->config->setAppValue($this->appName, 'sync_calendar_global_enabled', $sync_calendar_global_enabled ? '1' : '0');
            $this->config->setAppValue($this->appName, 'sync_calendar_global_class', $sync_calendar_global_class);
            $this->config->setAppValue($this->appName, 'sync_calendar_global_mapping', $sync_calendar_global_mapping);
            $this->config->setAppValue($this->appName, 'sync_calendar_global_filter', $sync_calendar_global_filter);
            
            // Ces clés contiennent l'état complet des configs. Si le client ne
            // les envoie pas (champ absent du DOM, données initiales illisibles),
            // la valeur par défaut ne doit JAMAIS écraser la valeur existante.
            if (isset($params['sync_contacts_configs'])) {
                $this->config->setAppValue($this->appName, 'sync_contacts_configs', $params['sync_contacts_configs']);
            }
            if (isset($params['sync_calendar_configs'])) {
                $this->config->setAppValue($this->appName, 'sync_calendar_configs', $params['sync_calendar_configs']);
            }
            if (isset($params['sync_calendar_array_properties'])) {
                $this->config->setAppValue($this->appName, 'sync_calendar_array_properties', $params['sync_calendar_array_properties']);
            }
            
            return new DataResponse(['status' => 'ok', 'message' => 'Paramètres de synchronisation enregistrés avec succès']);
        } catch (\Exception $e) {
            return new DataResponse(['error' => $e->getMessage()], 500);
        }
    }

    /**
     * @AdminRequired
     */
    public function listMdFiles(): DataResponse {
        $path = \OC::$SERVERROOT . '/data/md'; // adapte le chemin
        $files = [];

        if (is_dir($path)) {
            foreach (scandir($path) as $file) {
                if (substr($file, -3) === '.md') {
                    $files[] = $file;
                }
            }
        }

        return new DataResponse($files);
    }

    /**
     * @AdminRequired
     * @NoCSRFRequired
     */
    public function getUserCalendars(string $userId): DataResponse {
        try {
            /** @var \OCA\DAV\CalDAV\CalDavBackend $calDavBackend */
            $calDavBackend = \OC::$server->query(\OCA\DAV\CalDAV\CalDavBackend::class);
            
            // Récupérer tous les calendriers de l'utilisateur
            $calendars = $calDavBackend->getCalendarsForUser("principals/users/$userId");
            
            $calendarList = [];
            foreach ($calendars as $calendar) {
                $calendarList[] = [
                    'uri' => $calendar['uri'],
                    'name' => $calendar['{DAV:}displayname'] ?? $calendar['uri'],
                    'color' => $calendar['{http://apple.com/ns/ical/}calendar-color'] ?? '#0082c9'
                ];
            }
            
            return new DataResponse(['calendars' => $calendarList]);
        } catch (\Exception $e) {
            return new DataResponse(['error' => $e->getMessage()], 500);
        }
    }

    /**
     * Lit le body brut de la requête.
     *
     * OCP\IRequest n'expose pas getContent(), et sur Nextcloud >= 32 la
     * méthode de l'implémentation concrète (OC\AppFramework\Http\Request)
     * est protégée : method_exists() la détecte mais l'appel est une Erreur
     * fatale hors de sa portée. php://input est la voie fiable.
     * Elle est protégée pour rester stubbable en test unitaire.
     */
    protected function getJsonBody(): ?string {
        $raw = file_get_contents('php://input');
        return is_string($raw) && $raw !== '' ? $raw : null;
    }

    /**
     * Exporte la configuration de l'app (réglages uniquement) au format JSON,
     * réimportable via importConfig() ou `occ config:import`.
     *
     * @AdminRequired
     * @NoCSRFRequired
     */
    public function exportConfig(): DataResponse {
        $config = [];
        foreach (self::EXPORTABLE_KEYS as $key) {
            $value = $this->config->getAppValue($this->appName, $key);
            if ($value !== '') {
                $config[$key] = $value;
            }
        }

        return new DataResponse([
            'app' => $this->appName,
            'version' => $this->config->getAppValue($this->appName, 'installed_version', ''),
            'exported_at' => date('c'),
            'config' => $config,
        ]);
    }

    /**
     * Importe une configuration préalablement exportée (format de
     * exportConfig()). Seules les clés connues et les valeurs scalaires sont
     * acceptées ; les clés inconnues sont ignorées et signalées.
     *
     * @AdminRequired
     * @CSRFCheck
     */
    public function importConfig(): DataResponse {
        try {
            $jsonBody = $this->getJsonBody();
            $payload = $jsonBody !== null ? json_decode($jsonBody, true) : null;

            if (!is_array($payload) || !isset($payload['config']) || !is_array($payload['config'])) {
                return new DataResponse(['error' => 'Format invalide : objet "config" manquant'], 400);
            }

            $imported = 0;
            $ignored = [];
            foreach ($payload['config'] as $key => $value) {
                if (!in_array($key, self::EXPORTABLE_KEYS, true)) {
                    $ignored[] = $key;
                    continue;
                }
                if (!is_string($value) && !is_bool($value) && !is_numeric($value)) {
                    return new DataResponse(['error' => 'Valeur invalide pour la clé ' . $key], 400);
                }
                $this->config->setAppValue($this->appName, $key, (string)$value);
                $imported++;
            }

            return new DataResponse([
                'status' => 'ok',
                'imported' => $imported,
                'ignored' => $ignored,
            ]);
        } catch (\Exception $e) {
            return new DataResponse(['error' => $e->getMessage()], 500);
        }
    }

    /**
     * @AdminRequired
     * @CSRFCheck
     */
    public function saveAnimationConfigs(): DataResponse {
        try {
            // Lire le JSON depuis le body de la requête (php://input : le
            // getContent() de OC\Request est protégé, l'appel est fatal)
            $jsonBody = $this->getJsonBody();
            $params = json_decode($jsonBody, true);
            
            if ($params === null) {
                $params = $this->request->getParams();
            }
            
            $animation_configs = $params['animation_configs'] ?? '[]';
            
            // Valider le JSON
            $configs = json_decode($animation_configs, true);
            if ($configs === null && $animation_configs !== '[]') {
                return new DataResponse(['error' => 'JSON invalide'], 400);
            }
            
            // Sauvegarder uniquement les animation_configs
            $this->config->setAppValue($this->appName, 'animation_configs', $animation_configs);
            
            return new DataResponse([
                'status' => 'ok', 
                'message' => 'Configurations enregistrées avec succès',
                'count' => count($configs)
            ]);
        } catch (\Exception $e) {
            return new DataResponse(['error' => $e->getMessage()], 500);
        }
    }

}
