<?php

namespace Peal\Ads\Requests;

use Peal\Core\Json\JsonSerializableType;
use DateTime;

class ListAdsAdsRequest extends JsonSerializableType
{
    /**
     * @var ?DateTime $from The first day, YYYY-MM-DD on the account's calendar. With `to`, at most 366 days, both included; the last 30 days when left out.
     */
    public ?DateTime $from;

    /**
     * @var ?DateTime $to The last day, YYYY-MM-DD on the account's calendar, included.
     */
    public ?DateTime $to;

    /**
     * @var ?string $campaignId Only the ads of this campaign: its id at the network, as `listCampaigns` answers it (`externalId`).
     */
    public ?string $campaignId;

    /**
     * @param array{
     *   from?: ?DateTime,
     *   to?: ?DateTime,
     *   campaignId?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->from = $values['from'] ?? null;
        $this->to = $values['to'] ?? null;
        $this->campaignId = $values['campaignId'] ?? null;
    }
}
