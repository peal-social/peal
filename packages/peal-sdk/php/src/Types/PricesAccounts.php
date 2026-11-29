<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The graduated ladder of connected accounts, from a billing account's first.
 */
class PricesAccounts extends JsonSerializableType
{
    /**
     * @var array<AccountBand> $bands The ladder's bands, from the first account.
     */
    #[JsonProperty('bands'), ArrayType([AccountBand::class])]
    public array $bands;

    /**
     * @param array{
     *   bands: array<AccountBand>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->bands = $values['bands'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
