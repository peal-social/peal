<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;

class UnpublishTargetPostsRequest extends JsonSerializableType
{
    /**
     * @var ?string $wait How many seconds to wait for the outcome before answering, from 0 to 60. Left out, it answers at once.
     */
    public ?string $wait;

    /**
     * @param array{
     *   wait?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->wait = $values['wait'] ?? null;
    }
}
