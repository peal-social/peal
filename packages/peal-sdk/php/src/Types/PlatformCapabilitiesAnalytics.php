<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What Peal reads of the posts and the account there.
 */
class PlatformCapabilitiesAnalytics extends JsonSerializableType
{
    /**
     * @var array<value-of<PlatformCapabilitiesAnalyticsAccountNumbersItem>> $accountNumbers The numbers of the account Peal reads day by day. Empty where it reads none; a number left out is one the platform does not give.
     */
    #[JsonProperty('accountNumbers'), ArrayType(['string'])]
    public array $accountNumbers;

    /**
     * @var bool $perPost Whether Peal reads the counts of each post published there: for a platform, on any of its channels; for a channel, on that one (a LinkedIn company page, not a profile).
     */
    #[JsonProperty('perPost')]
    public bool $perPost;

    /**
     * @var array<value-of<PlatformCapabilitiesAnalyticsPostCountsItem>> $postCounts The counts Peal reads of each post there. Empty where it reads none; a count left out is one the platform does not give.
     */
    #[JsonProperty('postCounts'), ArrayType(['string'])]
    public array $postCounts;

    /**
     * @param array{
     *   accountNumbers: array<value-of<PlatformCapabilitiesAnalyticsAccountNumbersItem>>,
     *   perPost: bool,
     *   postCounts: array<value-of<PlatformCapabilitiesAnalyticsPostCountsItem>>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->accountNumbers = $values['accountNumbers'];
        $this->perPost = $values['perPost'];
        $this->postCounts = $values['postCounts'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
