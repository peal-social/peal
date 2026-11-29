<?php

namespace Peal\Inbox\Messages\Requests;

use Peal\Core\Json\JsonSerializableType;

class GetConversationMessagesRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor The `nextCursor` of the previous page, for older messages. Left out, the latest.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many messages to answer, from 1 to 100. 100 when left out.
     */
    public ?string $limit;

    /**
     * @param array{
     *   cursor?: ?string,
     *   limit?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
    }
}
