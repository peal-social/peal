<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A day (UTC) of a workspace's usage: what it held when the daily snapshot ran, shortly after the day ended (00:11 UTC, or up to 12 hours later), and what happened that day. What the snapshot counts is null for a day the server took no snapshot of.
 */
class UsageDay extends JsonSerializableType
{
    /**
     * @var int $assistantImages The images the writing assistant made with the server's model that day, counted on a server that bills (0 elsewhere). A workspace's own image provider is not counted.
     */
    #[JsonProperty('assistantImages')]
    public int $assistantImages;

    /**
     * @var ?int $assistantRequests The requests sent to the writing assistant that day, as the daily snapshot copied them. Null for a day without a snapshot, today's included.
     */
    #[JsonProperty('assistantRequests')]
    public ?int $assistantRequests;

    /**
     * @var ?int $billableAccounts For the workspace that bills its billing account, on a server that bills per account: the accounts the day bills, the most connected at once that day across the account's workspaces (0 on the 31st, which is free). Null for any other workspace, and for a day not counted.
     */
    #[JsonProperty('billableAccounts')]
    public ?int $billableAccounts;

    /**
     * @var array<PlatformPosts> $byPlatform The day's posts, by platform.
     */
    #[JsonProperty('byPlatform'), ArrayType([PlatformPosts::class])]
    public array $byPlatform;

    /**
     * @var ?int $channels The channels the workspace itself had connected when the day's snapshot ran. Null for a day without a snapshot.
     */
    #[JsonProperty('channels')]
    public ?int $channels;

    /**
     * @var DateTime $day The day, in UTC.
     */
    #[JsonProperty('day'), Date(Date::TYPE_DATE)]
    public DateTime $day;

    /**
     * @var ?int $mediaStorage The bytes of media stored when the day's snapshot ran. Null for a day without a snapshot.
     */
    #[JsonProperty('mediaStorage')]
    public ?int $mediaStorage;

    /**
     * @var ?int $members The workspace's members when the day's snapshot ran. Null for a day without a snapshot.
     */
    #[JsonProperty('members')]
    public ?int $members;

    /**
     * @var int $outboundMessages The inbox messages the workspace sent that day, comment replies included, counted on a server that bills (0 elsewhere). A message that never went out is not counted.
     */
    #[JsonProperty('outboundMessages')]
    public int $outboundMessages;

    /**
     * @var int $publishedPosts The posts that went out that day, one per channel. A thread is one.
     */
    #[JsonProperty('publishedPosts')]
    public int $publishedPosts;

    /**
     * @param array{
     *   assistantImages: int,
     *   byPlatform: array<PlatformPosts>,
     *   day: DateTime,
     *   outboundMessages: int,
     *   publishedPosts: int,
     *   assistantRequests?: ?int,
     *   billableAccounts?: ?int,
     *   channels?: ?int,
     *   mediaStorage?: ?int,
     *   members?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->assistantImages = $values['assistantImages'];
        $this->assistantRequests = $values['assistantRequests'] ?? null;
        $this->billableAccounts = $values['billableAccounts'] ?? null;
        $this->byPlatform = $values['byPlatform'];
        $this->channels = $values['channels'] ?? null;
        $this->day = $values['day'];
        $this->mediaStorage = $values['mediaStorage'] ?? null;
        $this->members = $values['members'] ?? null;
        $this->outboundMessages = $values['outboundMessages'];
        $this->publishedPosts = $values['publishedPosts'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
