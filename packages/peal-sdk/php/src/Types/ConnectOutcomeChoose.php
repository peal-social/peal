<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

class ConnectOutcomeChoose extends JsonSerializableType
{
    /**
     * @var array<ChoosableAccount> $accounts The accounts the sign-in reached, to choose among.
     */
    #[JsonProperty('accounts'), ArrayType([ChoosableAccount::class])]
    public array $accounts;

    /**
     * @var ?value-of<ChannelConnection> $connection The way in the sign-in took, on platforms that have several: a new sign-in for another list of accounts starts with it. Null on other platforms.
     */
    #[JsonProperty('connection')]
    public ?string $connection;

    /**
     * @var DateTime $expiresAt When the choice can no longer be made, in UTC (ISO 8601).
     */
    #[JsonProperty('expiresAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $expiresAt;

    /**
     * @var string $selection Names this choice: send it back to `channels.chooseAccounts` with the accounts chosen.
     */
    #[JsonProperty('selection')]
    public string $selection;

    /**
     * @param array{
     *   accounts: array<ChoosableAccount>,
     *   expiresAt: DateTime,
     *   selection: string,
     *   connection?: ?value-of<ChannelConnection>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->accounts = $values['accounts'];
        $this->connection = $values['connection'] ?? null;
        $this->expiresAt = $values['expiresAt'];
        $this->selection = $values['selection'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
