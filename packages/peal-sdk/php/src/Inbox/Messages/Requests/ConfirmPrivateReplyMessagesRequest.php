<?php

namespace Peal\Inbox\Messages\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ConfirmPrivateReplyMessagesRequest extends JsonSerializableType
{
    /**
     * @var bool $went `true` when the private reply reached the person; `false` when it did not.
     */
    #[JsonProperty('went')]
    public bool $went;

    /**
     * @param array{
     *   went: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->went = $values['went'];
    }
}
