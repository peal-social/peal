<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a workspace's people read of its partner account: the account and what it holds, if it has one, and whether they may open one themselves.
 */
class PartnerStanding extends JsonSerializableType
{
    /**
     * @var bool $canOpen Whether the workspace's people may open a partner account themselves on this server.
     */
    #[JsonProperty('canOpen')]
    public bool $canOpen;

    /**
     * @var ?Partner $partner The workspace's partner account. Null when it has none.
     */
    #[JsonProperty('partner')]
    public ?Partner $partner;

    /**
     * @var ?PartnerUsage $usage What the partner account holds. Null when the workspace has none.
     */
    #[JsonProperty('usage')]
    public ?PartnerUsage $usage;

    /**
     * @param array{
     *   canOpen: bool,
     *   partner?: ?Partner,
     *   usage?: ?PartnerUsage,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->canOpen = $values['canOpen'];
        $this->partner = $values['partner'] ?? null;
        $this->usage = $values['usage'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
