<?php

declare(strict_types=1);

namespace OCA\CRM\Tests\Unit\Listener;

use OCA\CRM\Listener\MarkdownListener;
use OCA\CRM\Tests\TestCase;
use OCP\Files\IRootFolder;
use OCP\Files\Node;
use OCP\Files\Events\Node\NodeRenamedEvent;
use OCP\IConfig;
use OCP\IUserSession;
use Psr\Log\LoggerInterface;
use PHPUnit\Framework\MockObject\MockObject;

/**
 * Tests de la clé de fichier stable (id du frontmatter) et du calcul des
 * événements obsolètes (anti-doublons / anti-orphelins de la synchro calendrier).
 */
class MarkdownListenerEventIndexTest extends TestCase
{
    /** @var LoggerInterface|MockObject */
    private $logger;

    /** @var IRootFolder|MockObject */
    private $rootFolder;

    /** @var IUserSession|MockObject */
    private $userSession;

    /** @var IConfig|MockObject */
    private $config;

    /** @var MarkdownListener */
    private $listener;

    protected function setUp(): void
    {
        parent::setUp();

        $this->logger = $this->createMock(LoggerInterface::class);
        $this->rootFolder = $this->createMock(IRootFolder::class);
        $this->userSession = $this->createMock(IUserSession::class);
        $this->config = $this->createMock(IConfig::class);

        $this->listener = new MarkdownListener(
            $this->logger,
            $this->rootFolder,
            $this->userSession,
            $this->config
        );
    }

    // ── resolveFileKey : clé stable du fichier ─────────────────────────────

    public function testResolveFileKeyUsesFrontmatterId(): void
    {
        $this->assertSame(
            'action-2024-05',
            $this->listener->resolveFileKey(['id' => 'action-2024-05'], 'n-importe-quel-nom.md')
        );
    }

    public function testResolveFileKeyIsCaseInsensitiveOnKey(): void
    {
        // Id / ID / id : la même clé, insensible à la casse
        $this->assertSame('x1', $this->listener->resolveFileKey(['Id' => 'x1'], 'a.md'));
        $this->assertSame('x1', $this->listener->resolveFileKey(['ID' => 'x1'], 'a.md'));
    }

    public function testResolveFileKeyTrimsQuotesAndSpaces(): void
    {
        $this->assertSame('abc', $this->listener->resolveFileKey(['id' => " 'abc' "], 'a.md'));
    }

    public function testResolveFileKeySanitizesSpecialCharacters(): void
    {
        $this->assertSame(
            'projet_a_b',
            $this->listener->resolveFileKey(['id' => 'projet/a b'], 'a.md')
        );
    }

    public function testResolveFileKeyFallsBackToFilenameWithoutExtension(): void
    {
        $this->assertSame(
            'mon-fichier',
            $this->listener->resolveFileKey(['classe' => 'Action'], 'mon-fichier.md')
        );
    }

    public function testResolveFileKeyIdWinsOverFilename(): void
    {
        // Le fichier peut être renommé : c'est l'id qui fait foi
        $this->assertSame(
            'stable-id',
            $this->listener->resolveFileKey(['id' => 'stable-id'], 'autre-nom.md')
        );
    }

    // ── computeStaleUris : événements obsolètes ────────────────────────────

    public function testComputeStaleUrisWithoutPreviousEntry(): void
    {
        $this->assertSame(
            [],
            MarkdownListener::computeStaleUris(null, ['a.ics'])
        );
    }

    public function testComputeStaleUrisReturnsRemovedUrisOnly(): void
    {
        $entry = ['uris' => ['a.ics', 'b.ics', 'c.ics']];
        // b et c ne sont plus générés : à supprimer
        $this->assertSame(
            ['b.ics', 'c.ics'],
            MarkdownListener::computeStaleUris($entry, ['a.ics'])
        );
    }

    public function testComputeStaleUrisEmptyWhenEverythingRegenerated(): void
    {
        $entry = ['uris' => ['a.ics']];
        $this->assertSame(
            [],
            MarkdownListener::computeStaleUris($entry, ['a.ics'])
        );
    }

    public function testComputeStaleUrisAllUrisWhenSetBecomesEmpty(): void
    {
        // Tableau supprimé du fichier : tous les événements sont obsolètes
        $entry = ['uris' => ['a.ics', 'b.ics']];
        $this->assertSame(
            ['a.ics', 'b.ics'],
            MarkdownListener::computeStaleUris($entry, [])
        );
    }

    public function testComputeStaleUrisToleratesMalformedEntry(): void
    {
        $this->assertSame([], MarkdownListener::computeStaleUris(['foo' => 'bar'], ['a.ics']));
        $this->assertSame([], MarkdownListener::computeStaleUris([], ['a.ics']));
    }

    // ── Renommage : l'index suit le nouveau nom ─────────────────────────────

    public function testRenameUpdatesSourceNameInEventIndex(): void
    {
        $index = [
            'stable-id|config-1' => [
                'source_name' => 'ancien-nom.md',
                'calendar_id' => 42,
                'uris' => ['stable-id_0.ics'],
            ],
            'other-id|config-1' => [
                'source_name' => 'untouched.md',
                'calendar_id' => 42,
                'uris' => ['other.ics'],
            ],
        ];

        $this->config->method('getAppValue')
            ->with('crm', 'sync_calendar_event_index', '{}')
            ->willReturn(json_encode($index));

        $capture = null;
        $this->config->expects($this->once())
            ->method('setAppValue')
            ->willReturnCallback(function (string $app, string $key, string $value) use (&$capture) {
                $this->assertSame('crm', $app);
                $this->assertSame('sync_calendar_event_index', $key);
                $capture = json_decode($value, true);
            });

        $oldNode = $this->createMock(Node::class);
        $oldNode->method('getName')->willReturn('ancien-nom.md');
        $newNode = $this->createMock(Node::class);
        $newNode->method('getName')->willReturn('nouveau-nom.md');

        $this->listener->handle(new NodeRenamedEvent($oldNode, $newNode));

        $this->assertNotNull($capture);
        $this->assertSame('nouveau-nom.md', $capture['stable-id|config-1']['source_name']);
        // L'URI ne change pas au renommage : elle repose sur l'id
        $this->assertSame(['stable-id_0.ics'], $capture['stable-id|config-1']['uris']);
        $this->assertSame('untouched.md', $capture['other-id|config-1']['source_name']);
    }

    public function testRenameOfUntrackedFileDoesNothing(): void
    {
        $this->config->method('getAppValue')
            ->with('crm', 'sync_calendar_event_index', '{}')
            ->willReturn('{}');

        $this->config->expects($this->never())->method('setAppValue');

        $oldNode = $this->createMock(Node::class);
        $oldNode->method('getName')->willReturn('inconnu.md');
        $newNode = $this->createMock(Node::class);
        $newNode->method('getName')->willReturn('renomme.md');

        $this->listener->handle(new NodeRenamedEvent($oldNode, $newNode));
    }

    public function testRenameToNonMarkdownIsIgnored(): void
    {
        $this->config->expects($this->never())->method('setAppValue');

        $oldNode = $this->createMock(Node::class);
        $oldNode->method('getName')->willReturn('note.md');
        $newNode = $this->createMock(Node::class);
        $newNode->method('getName')->willReturn('note.txt');

        $this->listener->handle(new NodeRenamedEvent($oldNode, $newNode));
    }
}
