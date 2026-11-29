<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a plan allows a workspace, limit by limit.
 */
class PlanAllowances extends JsonSerializableType
{
    /**
     * @var ?int $assistantRequests How many requests the writing assistant takes a day (UTC). Null for no limit.
     */
    #[JsonProperty('assistantRequests')]
    public ?int $assistantRequests;

    /**
     * @var ?int $channels How many channels may be connected. Null for no limit.
     */
    #[JsonProperty('channels')]
    public ?int $channels;

    /**
     * @var ?int $mediaStorage How many bytes of media may be stored, uploads in progress included. Null for no limit.
     */
    #[JsonProperty('mediaStorage')]
    public ?int $mediaStorage;

    /**
     * @var ?int $members How many members the workspace may have, pending invitations counted when inviting. Null for no limit.
     */
    #[JsonProperty('members')]
    public ?int $members;

    /**
     * @var ?int $scheduledPosts How many posts may go out in a calendar month (UTC). Null for no limit.
     */
    #[JsonProperty('scheduledPosts')]
    public ?int $scheduledPosts;

    /**
     * @param array{
     *   assistantRequests?: ?int,
     *   channels?: ?int,
     *   mediaStorage?: ?int,
     *   members?: ?int,
     *   scheduledPosts?: ?int,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->assistantRequests = $values['assistantRequests'] ?? null;
        $this->channels = $values['channels'] ?? null;
        $this->mediaStorage = $values['mediaStorage'] ?? null;
        $this->members = $values['members'] ?? null;
        $this->scheduledPosts = $values['scheduledPosts'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
