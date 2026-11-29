<?php

namespace Peal\Approvals\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ResolveApprovalsRequest extends JsonSerializableType
{
    /**
     * @var bool $resolved `true` resolves the thread, `false` reopens it.
     */
    #[JsonProperty('resolved')]
    public bool $resolved;

    /**
     * @param array{
     *   resolved: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->resolved = $values['resolved'];
    }
}
