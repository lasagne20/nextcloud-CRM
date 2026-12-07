<?php

declare(strict_types=1);

// Stubs des classes internes du serveur Nextcloud (namespace OC\) qui ne sont
// pas fournies par le package nextcloud/ocp mais référencées par des
// interfaces OCP (ex. OCP\Files\IRootFolder extends OC\Hooks\Emitter).
// En production, ces classes viennent du serveur Nextcloud lui-même ;
// en test unitaire, une interface vide suffit pour mocker.

namespace OC\Hooks;

interface Emitter {
}
