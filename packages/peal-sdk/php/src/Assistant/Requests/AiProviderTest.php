<?php

namespace Peal\Assistant\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class AiProviderTest extends JsonSerializableType
{
    /**
     * @var ?string $model The model to ask, on one line, 200 characters at most. Left out, the one the workspace's text is written with when this provider writes it, else the first Peal suggests.
     */
    #[JsonProperty('model')]
    public ?string $model;

    /**
     * @param array{
     *   model?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->model = $values['model'] ?? null;
    }
}
