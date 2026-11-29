<?php

namespace Peal\Inbox\Messages\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Inbox\Messages\Types\ListConversationsMessagesRequestUnread;

class ListConversationsMessagesRequest extends JsonSerializableType
{
    /**
     * @var ?string $channelId Lists only the conversations of this channel.
     */
    public ?string $channelId;

    /**
     * @var ?string $cursor The `nextCursor` of the previous page, for the next one. Left out, the first page.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many conversations to answer, from 1 to 100. 30 when left out.
     */
    public ?string $limit;

    /**
     * @var ?value-of<ListConversationsMessagesRequestUnread> $unread `true` lists only the conversations someone wrote in since a member last read them.
     */
    public ?string $unread;

    /**
     * @param array{
     *   channelId?: ?string,
     *   cursor?: ?string,
     *   limit?: ?string,
     *   unread?: ?value-of<ListConversationsMessagesRequestUnread>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->channelId = $values['channelId'] ?? null;
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->unread = $values['unread'] ?? null;
    }
}
