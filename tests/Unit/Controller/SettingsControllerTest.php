<?php

declare(strict_types=1);

namespace OCA\CRM\Tests\Unit\Controller;

use OCA\CRM\Controller\SettingsController;
use OCA\CRM\Tests\TestCase;
use OCP\AppFramework\Http\DataResponse;
use OCP\IConfig;
use OCP\IRequest;

class SettingsControllerTest extends TestCase
{
    private SettingsController $controller;
    private \PHPUnit\Framework\MockObject\MockObject $request;
    private \PHPUnit\Framework\MockObject\MockObject $config;

    protected function setUp(): void
    {
        parent::setUp();

        $this->request = $this->createMock(IRequest::class);
        $this->config = $this->createMock(IConfig::class);

        $this->controller = new SettingsController(
            'crm',
            $this->request,
            $this->config
        );
    }

    public function testSave(): void
    {
        $configData = ['setting1' => 'value1', 'setting2' => 'value2'];
        
        $this->config->expects($this->once())
            ->method('setAppValue')
            ->with('crm', 'config', json_encode($configData));

        $result = $this->controller->save($configData);

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());
        
        $data = $result->getData();
        $this->assertArrayHasKey('status', $data);
        $this->assertEquals('ok', $data['status']);
    }

    public function testSaveGeneralSettings(): void
    {
        $configPath = '/apps/crm/config';
        $vaultPath = 'vault';

        $this->config->expects($this->exactly(2))
            ->method('setAppValue')
            ->willReturnCallback(function ($app, $key, $value) use ($configPath, $vaultPath) {
                $this->assertEquals('crm', $app);
                if ($key === 'config_path') {
                    $this->assertEquals($configPath, $value);
                } elseif ($key === 'vault_path') {
                    $this->assertEquals($vaultPath, $value);
                }
            });

        $result = $this->controller->saveGeneralSettings($configPath, $vaultPath);

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());
        
        $data = $result->getData();
        $this->assertArrayHasKey('status', $data);
        $this->assertEquals('ok', $data['status']);
        $this->assertArrayHasKey('message', $data);
        $this->assertEquals('Paramètres enregistrés avec succès', $data['message']);
    }

    public function testGetGeneralSettings(): void
    {
        $this->config->method('getAppValue')
            ->willReturnCallback(function ($app, $key, $default) {
                $this->assertEquals('crm', $app);
                if ($key === 'config_path') {
                    return '/custom/config/path';
                } elseif ($key === 'vault_path') {
                    return 'custom_vault';
                }
                return $default;
            });

        $result = $this->controller->getGeneralSettings();

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());
        
        $data = $result->getData();
        $this->assertArrayHasKey('config_path', $data);
        $this->assertArrayHasKey('vault_path', $data);
        $this->assertEquals('/custom/config/path', $data['config_path']);
        $this->assertEquals('custom_vault', $data['vault_path']);
    }

    public function testGetGeneralSettingsWithDefaults(): void
    {
        $this->config->method('getAppValue')
            ->willReturnCallback(function ($app, $key, $default) {
                return $default; // Return default values
            });

        $result = $this->controller->getGeneralSettings();

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());
        
        $data = $result->getData();
        $this->assertEquals('/apps/crm/config', $data['config_path']);
        $this->assertEquals('vault', $data['vault_path']);
    }

    public function testSaveSyncSettings(): void
    {
        $this->config->expects($this->any())
            ->method('setAppValue')
            ->willReturnCallback(function ($app, $key, $value) {
                $this->assertEquals('crm', $app);
                
                // Test boolean conversions
                if (in_array($key, ['sync_contacts_global_enabled', 'sync_calendar_global_enabled'])) {
                    $this->assertContains($value, ['0', '1']);
                }
            });

        $result = $this->controller->saveSyncSettings(
            true,
            'Personne',
            '{"field": "value"}',
            '{"active": true}',
            '[{"id": 1}]',
            false,
            'Action',
            '{"field": "value2"}',
            '{"active": false}',
            '[{"id": 2}]'
        );

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());
        
        $data = $result->getData();
        $this->assertArrayHasKey('status', $data);
        $this->assertEquals('ok', $data['status']);
        $this->assertArrayHasKey('message', $data);
        $this->assertEquals('Paramètres de synchronisation enregistrés avec succès', $data['message']);
    }

    public function testSaveSyncSettingsWithDefaults(): void
    {
        $this->config->expects($this->any())
            ->method('setAppValue');

        $result = $this->controller->saveSyncSettings();

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());
    }

    public function testListMdFiles(): void
    {
        // listMdFiles() dépend de \OC::$SERVERROOT (classe du serveur Nextcloud,
        // absente en test unitaire) : à tester en intégration, dans un serveur.
        $this->markTestSkipped('listMdFiles requiert un serveur Nextcloud (OC::$SERVERROOT)');
    }

    public function testSaveSyncSettingsReadsJsonBodyAndPersistsConfigKeys(): void
    {
        $contactsConfigs = '[{"id":"contact_1","enabled":true,"user_id":"bob"}]';
        $calendarConfigs = '[{"id":"calendar_1","enabled":false,"user_id":"bob"}]';
        $arrayProperties = '{"Événements":{"class":"Action","items":"events"}}';

        $body = json_encode([
            'sync_contacts_global_enabled' => true,
            'sync_contacts_global_class' => 'Personne',
            'sync_contacts_global_mapping' => '{"email":"EMAIL"}',
            'sync_contacts_global_filter' => '{}',
            'sync_contacts_configs' => $contactsConfigs,
            'sync_calendar_global_enabled' => false,
            'sync_calendar_global_class' => 'Action',
            'sync_calendar_global_mapping' => '{}',
            'sync_calendar_array_properties' => $arrayProperties,
            'sync_calendar_global_filter' => '{}',
            'sync_calendar_configs' => $calendarConfigs,
        ], JSON_UNESCAPED_UNICODE);

        $this->request->method('getParams')->willReturn([]);
        $controller = $this->makeControllerWithJsonBody($body);

        $persisted = [];
        $this->config->method('setAppValue')
            ->willReturnCallback(function (string $app, string $key, string $value) use (&$persisted) {
                $this->assertEquals('crm', $app);
                $persisted[$key] = $value;
            });

        $result = $controller->saveSyncSettings();

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());

        // Réglages globaux persistés
        $this->assertSame('1', $persisted['sync_contacts_global_enabled']);
        $this->assertSame('Personne', $persisted['sync_contacts_global_class']);
        $this->assertSame('0', $persisted['sync_calendar_global_enabled']);
        // Configs persistées telles quelles
        $this->assertSame($contactsConfigs, $persisted['sync_contacts_configs']);
        $this->assertSame($calendarConfigs, $persisted['sync_calendar_configs']);
        $this->assertSame($arrayProperties, $persisted['sync_calendar_array_properties']);
    }

    public function testSaveSyncSettingsDoesNotOverwriteMissingConfigKeys(): void
    {
        // Un client qui n'envoie pas les clés de configs (champ absent du DOM,
        // données initiales illisibles) ne doit PAS écraser les valeurs serveur
        // avec les valeurs par défaut ('[]' / '{}').
        $body = json_encode([
            'sync_contacts_global_enabled' => true,
            'sync_contacts_global_class' => 'Personne',
            'sync_contacts_global_mapping' => '{}',
            'sync_contacts_global_filter' => '{}',
            'sync_calendar_global_enabled' => false,
            'sync_calendar_global_class' => 'Action',
            'sync_calendar_global_mapping' => '{}',
            'sync_calendar_global_filter' => '{}',
        ]);

        $this->request->method('getParams')->willReturn([]);
        $controller = $this->makeControllerWithJsonBody($body);

        $persisted = [];
        $this->config->method('setAppValue')
            ->willReturnCallback(function (string $app, string $key, string $value) use (&$persisted) {
                $persisted[$key] = $value;
            });

        $result = $controller->saveSyncSettings();

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());

        $this->assertArrayNotHasKey('sync_contacts_configs', $persisted);
        $this->assertArrayNotHasKey('sync_calendar_configs', $persisted);
        $this->assertArrayNotHasKey('sync_calendar_array_properties', $persisted);
    }

    public function testSaveSyncSettingsFallsBackToFormParams(): void
    {
        // Body illisible → fallback sur les paramètres POST classiques
        $this->request->method('getParams')->willReturn([
            'sync_contacts_global_enabled' => '1',
            'sync_contacts_global_class' => 'Personne',
            'sync_contacts_configs' => '["cfg"]',
        ]);
        $controller = $this->makeControllerWithJsonBody('pas du json');

        $persisted = [];
        $this->config->method('setAppValue')
            ->willReturnCallback(function (string $app, string $key, string $value) use (&$persisted) {
                $persisted[$key] = $value;
            });

        $result = $controller->saveSyncSettings();

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());
        $this->assertSame('1', $persisted['sync_contacts_global_enabled']);
        $this->assertSame('["cfg"]', $persisted['sync_contacts_configs']);
    }

    public function testExportConfigReturnsOnlyExportableKeys(): void
    {
        // Les valeurs servies par getAppValue pour les clés exportables
        $values = [
            'config' => '{"theme":"dark"}',
            'config_path' => '/apps/crm/config',
            'vault_path' => 'vault',
            'sync_contacts_global_class' => 'Personne',
            'sync_contacts_configs' => '[{"id":"contact_1"}]',
            'sync_calendar_array_properties' => '{"events":{"class":"Action"}}',
            'animation_configs' => '[]',
        ];

        $this->config->method('getAppValue')
            ->willReturnCallback(function (string $app, string $key, string $default = '') use ($values) {
                $this->assertEquals('crm', $app);
                if ($key === 'installed_version') {
                    return '0.1.6';
                }
                // Clé exportable sans valeur : '' → omise de l'export
                return $values[$key] ?? '';
            });

        $result = $this->controller->exportConfig();

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());

        $data = $result->getData();
        $this->assertEquals('crm', $data['app']);
        $this->assertEquals('0.1.6', $data['version']);
        $this->assertArrayHasKey('exported_at', $data);

        $config = $data['config'];
        $this->assertSame($values['config'], $config['config']);
        $this->assertSame($values['config_path'], $config['config_path']);
        $this->assertSame($values['sync_contacts_configs'], $config['sync_contacts_configs']);
        // Clés techniques jamais exportées, même si le serveur les possède
        $this->assertArrayNotHasKey('enabled', $config);
        $this->assertArrayNotHasKey('installed_version', $config);
        $this->assertArrayNotHasKey('types', $config);
        // Clés exportables sans valeur : omises
        $this->assertArrayNotHasKey('sync_contacts_global_filter', $config);
    }

    public function testImportConfigPersistsKnownKeysAndIgnoresUnknown(): void
    {
        $body = json_encode([
            'app' => 'crm',
            'version' => '0.1.6',
            'config' => [
                'config_path' => '/imported/path',
                'sync_contacts_global_class' => 'Personne',
                'unknown_key' => 'whatever',
                'another_unknown' => 'x',
            ],
        ]);

        $controller = $this->makeControllerWithJsonBody($body);

        $persisted = [];
        $this->config->method('setAppValue')
            ->willReturnCallback(function (string $app, string $key, string $value) use (&$persisted) {
                $this->assertEquals('crm', $app);
                $persisted[$key] = $value;
            });

        $result = $controller->importConfig();

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(200, $result->getStatus());

        $data = $result->getData();
        $this->assertEquals('ok', $data['status']);
        $this->assertSame(2, $data['imported']);
        $this->assertEquals(['unknown_key', 'another_unknown'], $data['ignored']);

        $this->assertSame('/imported/path', $persisted['config_path']);
        $this->assertSame('Personne', $persisted['sync_contacts_global_class']);
        $this->assertArrayNotHasKey('unknown_key', $persisted);
    }

    public function testImportConfigRejectsMissingConfigObject(): void
    {
        $controller = $this->makeControllerWithJsonBody(json_encode(['foo' => 'bar']));

        $this->config->expects($this->never())->method('setAppValue');

        $result = $controller->importConfig();

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(400, $result->getStatus());
        $this->assertArrayHasKey('error', $result->getData());
    }

    public function testImportConfigRejectsNonScalarValue(): void
    {
        $body = json_encode([
            'config' => [
                'sync_contacts_global_class' => ['not', 'a', 'scalar'],
            ],
        ]);
        $controller = $this->makeControllerWithJsonBody($body);

        $this->config->expects($this->never())->method('setAppValue');

        $result = $controller->importConfig();

        $this->assertInstanceOf(DataResponse::class, $result);
        $this->assertEquals(400, $result->getStatus());
        $this->assertArrayHasKey('error', $result->getData());
    }

    /**
     * Contrôleur avec un body JSON injecté, car OCP\IRequest n'expose pas
     * getContent() (méthode de l'implémentation concrète du serveur).
     */
    private function makeControllerWithJsonBody(?string $jsonBody): SettingsController
    {
        $controller = $this->getMockBuilder(SettingsController::class)
            ->setConstructorArgs(['crm', $this->request, $this->config])
            ->onlyMethods(['getJsonBody'])
            ->getMock();
        $controller->method('getJsonBody')->willReturn($jsonBody);
        return $controller;
    }
}