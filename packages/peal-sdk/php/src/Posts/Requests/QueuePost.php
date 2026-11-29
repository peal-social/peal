<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class QueuePost extends JsonSerializableType
{
    /**
     * @var ?array<string> $channelIds The ids of the channels a draft goes to, one at least. Left out, the draft's own channels or, when it has none, the queue's and its channel set's. A scheduled post keeps its channels.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public ?array $channelIds;

    /**
     * @var ?string $queueId The id of the queue, as `automations.queues.list` answers it. Left out, the workspace's default queue.
     */
    #[JsonProperty('queueId')]
    public ?string $queueId;

    /**
     * @param array{
     *   channelIds?: ?array<string>,
     *   queueId?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->channelIds = $values['channelIds'] ?? null;
        $this->queueId = $values['queueId'] ?? null;
    }
}
