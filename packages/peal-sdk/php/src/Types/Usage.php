<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How much of each limit the workspace uses now.
 */
class Usage extends JsonSerializableType
{
    /**
     * @var PeriodUsage $assistantRequests The writing assistant's requests today (UTC).
     */
    #[JsonProperty('assistantRequests')]
    public PeriodUsage $assistantRequests;

    /**
     * @var int $channels The channels connected.
     */
    #[JsonProperty('channels')]
    public int $channels;

    /**
     * @var int $mediaStorage The bytes of media stored, uploads in progress included.
     */
    #[JsonProperty('mediaStorage')]
    public int $mediaStorage;

    /**
     * @var int $members The workspace's members.
     */
    #[JsonProperty('members')]
    public int $members;

    /**
     * @var PeriodUsage $scheduledPosts The posts going out this month (UTC).
     */
    #[JsonProperty('scheduledPosts')]
    public PeriodUsage $scheduledPosts;

    /**
     * @param array{
     *   assistantRequests: PeriodUsage,
     *   channels: int,
     *   mediaStorage: int,
     *   members: int,
     *   scheduledPosts: PeriodUsage,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->assistantRequests = $values['assistantRequests'];
        $this->channels = $values['channels'];
        $this->mediaStorage = $values['mediaStorage'];
        $this->members = $values['members'];
        $this->scheduledPosts = $values['scheduledPosts'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
