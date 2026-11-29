<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The price of each unit past a meter's allowance.
 */
class PricesMeters extends JsonSerializableType
{
    /**
     * @var UnitPrice $assistantImages The price of the writing assistant's images past the allowance.
     */
    #[JsonProperty('assistantImages')]
    public UnitPrice $assistantImages;

    /**
     * @var UnitPrice $assistantRequests The price of the writing assistant's requests past the allowance.
     */
    #[JsonProperty('assistantRequests')]
    public UnitPrice $assistantRequests;

    /**
     * @var UnitPrice $managedAds The price of managed ads past the allowance.
     */
    #[JsonProperty('managedAds')]
    public UnitPrice $managedAds;

    /**
     * @var UnitPrice $outboundMessages The price of inbox messages sent past the allowance.
     */
    #[JsonProperty('outboundMessages')]
    public UnitPrice $outboundMessages;

    /**
     * @var UnitPrice $xApi The price of X's API calls past the allowance.
     */
    #[JsonProperty('xApi')]
    public UnitPrice $xApi;

    /**
     * @param array{
     *   assistantImages: UnitPrice,
     *   assistantRequests: UnitPrice,
     *   managedAds: UnitPrice,
     *   outboundMessages: UnitPrice,
     *   xApi: UnitPrice,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->assistantImages = $values['assistantImages'];
        $this->assistantRequests = $values['assistantRequests'];
        $this->managedAds = $values['managedAds'];
        $this->outboundMessages = $values['outboundMessages'];
        $this->xApi = $values['xApi'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
