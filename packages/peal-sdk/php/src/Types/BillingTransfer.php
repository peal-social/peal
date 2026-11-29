<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * An offer to hand a workspace to another payer, not yet taken.
 */
class BillingTransfer extends JsonSerializableType
{
    /**
     * @var DateTime $expiresAt When the offer lapses, 7 days after it was made, in UTC (ISO 8601).
     */
    #[JsonProperty('expiresAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $expiresAt;

    /**
     * @var DateTime $offeredAt When the offer was made, in UTC (ISO 8601).
     */
    #[JsonProperty('offeredAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $offeredAt;

    /**
     * @var string $offeredBy The user id of the payer who made the offer.
     */
    #[JsonProperty('offeredBy')]
    public string $offeredBy;

    /**
     * @var string $toUserId The user id of the other owner of the workspace, who becomes its payer by accepting.
     */
    #[JsonProperty('toUserId')]
    public string $toUserId;

    /**
     * @param array{
     *   expiresAt: DateTime,
     *   offeredAt: DateTime,
     *   offeredBy: string,
     *   toUserId: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->expiresAt = $values['expiresAt'];
        $this->offeredAt = $values['offeredAt'];
        $this->offeredBy = $values['offeredBy'];
        $this->toUserId = $values['toUserId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
