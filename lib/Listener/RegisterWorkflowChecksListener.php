<?php

declare(strict_types=1);

namespace OCA\CRM\Listener;

use OCA\CRM\Flow\MarkdownMetadataCheck;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\IL10N;
use OCP\WorkflowEngine\Events\RegisterChecksEvent;

/**
 * Enregistre le check "Markdown Metadata" auprès du moteur de workflow via
 * l'API officielle (RegisterChecksEvent, disponible depuis Nextcloud 18).
 * Aucune modification du code du serveur (patch de workflowengine/Manager.php)
 * n'est nécessaire.
 *
 * @template-implements IEventListener<RegisterChecksEvent>
 */
class RegisterWorkflowChecksListener implements IEventListener {
	private IL10N $l10n;

	public function __construct(IL10N $l10n) {
		$this->l10n = $l10n;
	}

	public function handle(Event $event): void {
		if (!($event instanceof RegisterChecksEvent)) {
			return;
		}

		$event->registerCheck(new MarkdownMetadataCheck($this->l10n));
	}
}
