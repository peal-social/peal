<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * An ad of an ad account as last read from its network, with what it did over the report's days.
 */
class Ad extends JsonSerializableType
{
    /**
     * @var string $adSetExternalId The id at the network of the ad set the ad is in.
     */
    #[JsonProperty('adSetExternalId')]
    public string $adSetExternalId;

    /**
     * @var string $campaignExternalId The id at the network of the ad's campaign.
     */
    #[JsonProperty('campaignExternalId')]
    public string $campaignExternalId;

    /**
     * @var string $externalId The ad's id at its network.
     */
    #[JsonProperty('externalId')]
    public string $externalId;

    /**
     * @var string $name The ad's name at its network.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var ?string $postId The id of the workspace's own post the ad promotes; null when it promotes something else.
     */
    #[JsonProperty('postId')]
    public ?string $postId;

    /**
     * @var string $rawStatus The ad's status, as its network writes it.
     */
    #[JsonProperty('rawStatus')]
    public string $rawStatus;

    /**
     * @var value-of<AdObjectStatus> $status Whether the ad runs, in Peal's words.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var PaidTotals $totals What the ad did over the report's days.
     */
    #[JsonProperty('totals')]
    public PaidTotals $totals;

    /**
     * @param array{
     *   adSetExternalId: string,
     *   campaignExternalId: string,
     *   externalId: string,
     *   name: string,
     *   rawStatus: string,
     *   status: value-of<AdObjectStatus>,
     *   totals: PaidTotals,
     *   postId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->adSetExternalId = $values['adSetExternalId'];
        $this->campaignExternalId = $values['campaignExternalId'];
        $this->externalId = $values['externalId'];
        $this->name = $values['name'];
        $this->postId = $values['postId'] ?? null;
        $this->rawStatus = $values['rawStatus'];
        $this->status = $values['status'];
        $this->totals = $values['totals'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
