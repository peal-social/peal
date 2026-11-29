<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Each meter's allowances and ceiling.
 */
class RateCardMeters extends JsonSerializableType
{
    /**
     * @var MeterTerms $assistantImages The terms of the writing assistant's images.
     */
    #[JsonProperty('assistantImages')]
    public MeterTerms $assistantImages;

    /**
     * @var MeterTerms $assistantRequests The terms of the writing assistant's requests.
     */
    #[JsonProperty('assistantRequests')]
    public MeterTerms $assistantRequests;

    /**
     * @var MeterTerms $managedAds The terms of managed ads.
     */
    #[JsonProperty('managedAds')]
    public MeterTerms $managedAds;

    /**
     * @var MeterTerms $outboundMessages The terms of inbox messages sent.
     */
    #[JsonProperty('outboundMessages')]
    public MeterTerms $outboundMessages;

    /**
     * @var MeterTerms $xApi The terms of X's API calls.
     */
    #[JsonProperty('xApi')]
    public MeterTerms $xApi;

    /**
     * @param array{
     *   assistantImages: MeterTerms,
     *   assistantRequests: MeterTerms,
     *   managedAds: MeterTerms,
     *   outboundMessages: MeterTerms,
     *   xApi: MeterTerms,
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
