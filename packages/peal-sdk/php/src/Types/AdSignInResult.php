<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A sign-in to an ad network, completed, and the ad accounts it reaches.
 */
class AdSignInResult extends JsonSerializableType
{
    /**
     * @var array<ReachableAdAccount> $accounts The ad accounts the sign-in reaches. None is connected yet.
     */
    #[JsonProperty('accounts'), ArrayType([ReachableAdAccount::class])]
    public array $accounts;

    /**
     * @var AdConnection $connection The sign-in.
     */
    #[JsonProperty('connection')]
    public AdConnection $connection;

    /**
     * @param array{
     *   accounts: array<ReachableAdAccount>,
     *   connection: AdConnection,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->accounts = $values['accounts'];
        $this->connection = $values['connection'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
