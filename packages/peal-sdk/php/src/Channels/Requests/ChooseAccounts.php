<?php

namespace Peal\Channels\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class ChooseAccounts extends JsonSerializableType
{
    /**
     * @var array<string> $accountIds The `accountId` of each account to connect, from 1 to 100 of those the sign-in listed.
     */
    #[JsonProperty('accountIds'), ArrayType(['string'])]
    public array $accountIds;

    /**
     * @var string $selection The `selection` the completed sign-in answered.
     */
    #[JsonProperty('selection')]
    public string $selection;

    /**
     * @param array{
     *   accountIds: array<string>,
     *   selection: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->accountIds = $values['accountIds'];
        $this->selection = $values['selection'];
    }
}
