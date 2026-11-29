<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A published post's organic counts and paid numbers side by side, never summed: paid numbers are part of what a platform counts on the post.
 */
class PostAdPerformance extends JsonSerializableType
{
    /**
     * @var array<Boost> $boosts The post's boosts made through Peal.
     */
    #[JsonProperty('boosts'), ArrayType([Boost::class])]
    public array $boosts;

    /**
     * @var array<OrganicCounts> $organic The post's organic counts, one entry per channel it went out on. Empty for someone who may not read analytics.
     */
    #[JsonProperty('organic'), ArrayType([OrganicCounts::class])]
    public array $organic;

    /**
     * @var array<PostAdPerformancePaidItem> $paid What the ads that promote the post did, one entry per ad account, as amounts of different currencies never add.
     */
    #[JsonProperty('paid'), ArrayType([PostAdPerformancePaidItem::class])]
    public array $paid;

    /**
     * @param array{
     *   boosts: array<Boost>,
     *   organic: array<OrganicCounts>,
     *   paid: array<PostAdPerformancePaidItem>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->boosts = $values['boosts'];
        $this->organic = $values['organic'];
        $this->paid = $values['paid'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
