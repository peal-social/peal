<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The partner account as a whole: its workspaces share one plan and one channel count.
 */
class PartnerHealthAccount extends JsonSerializableType
{
    /**
     * @var ?bool $overPlan Whether the partner's workspaces schedule and publish nothing, as they hold more channels together than the plan allows (with no customer yet, the home workspace's own standing). Null on a server that does not bill.
     */
    #[JsonProperty('overPlan')]
    public ?bool $overPlan;

    /**
     * @param array{
     *   overPlan?: ?bool,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->overPlan = $values['overPlan'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
