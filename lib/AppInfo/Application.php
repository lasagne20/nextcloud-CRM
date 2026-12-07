<?php

declare(strict_types=1);

namespace OCA\CRM\AppInfo;

use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;
use OCP\AppFramework\Http\Events\BeforeTemplateRenderedEvent;
use OCP\Files\Events\Node\NodeDeletedEvent;
use OCP\Files\Events\Node\NodeRenamedEvent;
use OCP\Files\Events\Node\NodeWrittenEvent;
use OCP\WorkflowEngine\Events\RegisterChecksEvent;

/**
 * CRM Application
 * 
 * Provides workflow filtering by markdown YAML frontmatter metadata
 */
class Application extends App implements IBootstrap {
    public const APP_ID = 'crm';

    public function __construct() {
        parent::__construct(self::APP_ID);
    }

    public function register(IRegistrationContext $context): void {
        // Register JavaScript to load the MarkdownMetadataCheck UI in workflow settings
        $context->registerEventListener(
            BeforeTemplateRenderedEvent::class,
            \OCA\CRM\Listener\LoadWorkflowScriptsListener::class
        );

        // Register Markdown file listener for contact/calendar synchronization
        $context->registerEventListener(
            NodeWrittenEvent::class,
            \OCA\CRM\Listener\MarkdownListener::class
        );

        // Suppression des événements calendaires quand le fichier .md disparaît
        $context->registerEventListener(
            NodeDeletedEvent::class,
            \OCA\CRM\Listener\MarkdownListener::class
        );

        // Le renommage ne doit pas rompre le suivi des événements créés
        $context->registerEventListener(
            NodeRenamedEvent::class,
            \OCA\CRM\Listener\MarkdownListener::class
        );

        // Register the "Markdown Metadata" workflow check via the official API
        // (no patch of the server's workflowengine is required)
        $context->registerEventListener(
            RegisterChecksEvent::class,
            \OCA\CRM\Listener\RegisterWorkflowChecksListener::class
        );
    }

    public function boot(IBootContext $context): void {
        // Application is ready
    }
}
