<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A band of the account ladder: the accounts up to `upTo`, each at `monthly`.
 */
class AccountBand extends JsonSerializableType
{
    /**
     * @var int $monthly What each account of the band costs a month, in cents excluding tax.
     */
    #[JsonProperty('monthly')]
    public int $monthly;

    /**
     * @var ?int $upTo The last account the band holds, counted from a billing account's first. Null for no end.
     */
    #[JsonProperty('upTo')]
    public ?int $upTo;

    /**
     * @param array{
     *   monthly: int,
     *   upTo?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->monthly = $values['monthly'];
        $this->upTo = $values['upTo'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
