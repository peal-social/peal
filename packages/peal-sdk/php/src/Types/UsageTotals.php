<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A period's usage, added up.
 */
class UsageTotals extends JsonSerializableType
{
    /**
     * @var int $assistantImages The days' `assistantImages` added up.
     */
    #[JsonProperty('assistantImages')]
    public int $assistantImages;

    /**
     * @var ?int $billableAccountDays The days' `billableAccounts` added up: the account-days per-account pricing bills over the period. Null when no day has them.
     */
    #[JsonProperty('billableAccountDays')]
    public ?int $billableAccountDays;

    /**
     * @var array<PlatformPosts> $byPlatform The period's posts, by platform.
     */
    #[JsonProperty('byPlatform'), ArrayType([PlatformPosts::class])]
    public array $byPlatform;

    /**
     * @var int $channelDays The days' `channels` added up, the days without a snapshot left out.
     */
    #[JsonProperty('channelDays')]
    public int $channelDays;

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
     * @var array<MeteredPosts> $meteredPosts The posts of each calendar month (UTC) the period touches, whole, on each platform that bills the server per post.
     */
    #[JsonProperty('meteredPosts'), ArrayType([MeteredPosts::class])]
    public array $meteredPosts;

    /**
     * @var int $outboundMessages The days' `outboundMessages` added up.
     */
    #[JsonProperty('outboundMessages')]
    public int $outboundMessages;

    /**
     * @var int $publishedPosts The days' `publishedPosts` added up.
     */
    #[JsonProperty('publishedPosts')]
    public int $publishedPosts;

    /**
     * @param array{
     *   assistantImages: int,
     *   byPlatform: array<PlatformPosts>,
     *   channelDays: int,
     *   daysCounted: int,
     *   managedAds: int,
     *   meteredPosts: array<MeteredPosts>,
     *   outboundMessages: int,
     *   publishedPosts: int,
     *   billableAccountDays?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->assistantImages = $values['assistantImages'];
        $this->billableAccountDays = $values['billableAccountDays'] ?? null;
        $this->byPlatform = $values['byPlatform'];
        $this->channelDays = $values['channelDays'];
        $this->daysCounted = $values['daysCounted'];
        $this->managedAds = $values['managedAds'];
        $this->meteredPosts = $values['meteredPosts'];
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
