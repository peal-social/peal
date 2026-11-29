<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a workspace decided about its direct messages.
 */
class InboxMessageSettings extends JsonSerializableType
{
    /**
     * @var array<InboxMessageApplication> $applications The applications the owner let read and answer the workspace's direct messages.
     */
    #[JsonProperty('applications'), ArrayType([InboxMessageApplication::class])]
    public array $applications;

    /**
     * @var array<InboxMessageChannel> $channels The channels whose direct messages are on.
     */
    #[JsonProperty('channels'), ArrayType([InboxMessageChannel::class])]
    public array $channels;

    /**
     * @param array{
     *   applications: array<InboxMessageApplication>,
     *   channels: array<InboxMessageChannel>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->applications = $values['applications'];
        $this->channels = $values['channels'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
