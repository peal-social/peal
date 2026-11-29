<?php

namespace Peal\Ads\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class AdAccountsToConnect extends JsonSerializableType
{
    /**
     * @var array<string> $externalIds The ids at the network of the accounts to connect, as `reachableAccounts` answers them (`externalId`): 1 to 25.
     */
    #[JsonProperty('externalIds'), ArrayType(['string'])]
    public array $externalIds;

    /**
     * @param array{
     *   externalIds: array<string>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->externalIds = $values['externalIds'];
    }
}
