<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * One workspace of a partner's usage report, its home workspace or one it owns for a customer, and what it used over the period.
 */
class TenantUsage extends JsonSerializableType
{
    /**
     * @var int $assistantImages The images the writing assistant made with the server's model over the period, on a server that bills (0 elsewhere).
     */
    #[JsonProperty('assistantImages')]
    public int $assistantImages;

    /**
     * @var int $assistantRequests The requests sent to the writing assistant over the period, as the daily snapshots copied them.
     */
    #[JsonProperty('assistantRequests')]
    public int $assistantRequests;

    /**
     * @var array<PlatformPosts> $byPlatform The period's posts, by platform.
     */
    #[JsonProperty('byPlatform'), ArrayType([PlatformPosts::class])]
    public array $byPlatform;

    /**
     * @var int $channelDays The period's days' `channels` added up, the days without a snapshot left out.
     */
    #[JsonProperty('channelDays')]
    public int $channelDays;

    /**
     * @var int $channels The channels the workspace itself has connected now.
     */
    #[JsonProperty('channels')]
    public int $channels;

    /**
     * @var int $daysCounted How many days `channelDays` counts.
     */
    #[JsonProperty('daysCounted')]
    public int $daysCounted;

    /**
     * @var int $managedAds The managed ads counted active over the period, on a server that bills (0 elsewhere): each ad counts once in a calendar month, on the day a sync first saw it delivering or in review.
     */
    #[JsonProperty('managedAds')]
    public int $managedAds;

    /**
     * @var ?string $externalId The partner's own id for its customer. Null for the home workspace and a workspace given none.
     */
    #[JsonProperty('externalId')]
    public ?string $externalId;

    /**
     * @var bool $home Whether this is the partner's home workspace, whose plan the others share.
     */
    #[JsonProperty('home')]
    public bool $home;

    /**
     * @var ?int $mediaStorage The bytes of media stored, as the period's latest snapshot found them. Null when no day of the period has one.
     */
    #[JsonProperty('mediaStorage')]
    public ?int $mediaStorage;

    /**
     * @var array<MeteredPosts> $meteredPosts The posts of each calendar month (UTC) the period touches, whole, on each platform that bills the server per post.
     */
    #[JsonProperty('meteredPosts'), ArrayType([MeteredPosts::class])]
    public array $meteredPosts;

    /**
     * @var string $name The workspace's name.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var int $outboundMessages The inbox messages sent over the period, comment replies included, on a server that bills (0 elsewhere).
     */
    #[JsonProperty('outboundMessages')]
    public int $outboundMessages;

    /**
     * @var int $publishedPosts The posts that went out over the period, one per channel.
     */
    #[JsonProperty('publishedPosts')]
    public int $publishedPosts;

    /**
     * @var string $workspaceId The workspace's id.
     */
    #[JsonProperty('workspaceId')]
    public string $workspaceId;

    /**
     * @param array{
     *   assistantImages: int,
     *   assistantRequests: int,
     *   byPlatform: array<PlatformPosts>,
     *   channelDays: int,
     *   channels: int,
     *   daysCounted: int,
     *   managedAds: int,
     *   home: bool,
     *   meteredPosts: array<MeteredPosts>,
     *   name: string,
     *   outboundMessages: int,
     *   publishedPosts: int,
     *   workspaceId: string,
     *   externalId?: ?string,
     *   mediaStorage?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->assistantImages = $values['assistantImages'];
        $this->assistantRequests = $values['assistantRequests'];
        $this->byPlatform = $values['byPlatform'];
        $this->channelDays = $values['channelDays'];
        $this->channels = $values['channels'];
        $this->daysCounted = $values['daysCounted'];
        $this->managedAds = $values['managedAds'];
        $this->externalId = $values['externalId'] ?? null;
        $this->home = $values['home'];
        $this->mediaStorage = $values['mediaStorage'] ?? null;
        $this->meteredPosts = $values['meteredPosts'];
        $this->name = $values['name'];
        $this->outboundMessages = $values['outboundMessages'];
        $this->publishedPosts = $values['publishedPosts'];
        $this->workspaceId = $values['workspaceId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
