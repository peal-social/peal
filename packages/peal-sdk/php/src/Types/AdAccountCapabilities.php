<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What Peal reads and does on an ad account, as its network allows: a client hides what is false (the ads list, boosting and spending, reach, results).
 */
class AdAccountCapabilities extends JsonSerializableType
{
    /**
     * @var bool $ads Whether the account's ads are listed. False where the network's numbers are read by campaign (Google Ads): `listAds` answers none.
     */
    #[JsonProperty('ads')]
    public bool $ads;

    /**
     * @var bool $boosts Whether posts may be boosted on the account and its spending turned on. False on a network Peal only reads (Google Ads), whatever the server offers.
     */
    #[JsonProperty('boosts')]
    public bool $boosts;

    /**
     * @var bool $reach Whether the account's numbers carry reach. Where they do not, `reach` reads 0.
     */
    #[JsonProperty('reach')]
    public bool $reach;

    /**
     * @var bool $results Whether the account's numbers carry results. Where they do not, `results` is null.
     */
    #[JsonProperty('results')]
    public bool $results;

    /**
     * @param array{
     *   ads: bool,
     *   boosts: bool,
     *   reach: bool,
     *   results: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->ads = $values['ads'];
        $this->boosts = $values['boosts'];
        $this->reach = $values['reach'];
        $this->results = $values['results'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
