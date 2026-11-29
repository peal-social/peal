<?php

namespace Peal\Inbox\Messages\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class SetConversationReadMessagesRequest extends JsonSerializableType
{
    /**
     * @var bool $read `true` marks the conversation read; `false` marks it unread again.
     */
    #[JsonProperty('read')]
    public bool $read;

    /**
     * @param array{
     *   read: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->read = $values['read'];
    }
}
