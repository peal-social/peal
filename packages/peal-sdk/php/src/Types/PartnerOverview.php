<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A partner account, with what it holds.
 */
class PartnerOverview extends JsonSerializableType
{
    /**
     * @var Partner $partner The partner account.
     */
    #[JsonProperty('partner')]
    public Partner $partner;

    /**
     * @var PartnerUsage $usage What the partner account holds.
     */
    #[JsonProperty('usage')]
    public PartnerUsage $usage;

    /**
     * @param array{
     *   partner: Partner,
     *   usage: PartnerUsage,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->partner = $values['partner'];
        $this->usage = $values['usage'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
