<?php

namespace Peal\Automations\Queues\Requests;

use Peal\Core\Json\JsonSerializableType;

class SlotsQueuesRequest extends JsonSerializableType
{
    /**
     * @var ?string $count How many slots to list, from 1 to 50. 10 when left out.
     */
    public ?string $count;

    /**
     * @param array{
     *   count?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->count = $values['count'] ?? null;
    }
}
