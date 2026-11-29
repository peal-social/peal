<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class PostWarningQueueChannelsDropped extends JsonSerializableType
{
    /**
     * @var array<string> $channelIds The ids of the channels left out, which are no longer connected.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public array $channelIds;

    /**
     * @var string $queueId The id of the queue they belong to.
     */
    #[JsonProperty('queueId')]
    public string $queueId;

    /**
     * @var string $queueName The queue's name.
     */
    #[JsonProperty('queueName')]
    public string $queueName;

    /**
     * @param array{
     *   channelIds: array<string>,
     *   queueId: string,
     *   queueName: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelIds = $values['channelIds'];
        $this->queueId = $values['queueId'];
        $this->queueName = $values['queueName'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
