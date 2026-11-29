<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * An account a sign-in reached, which the member may choose to connect: a Facebook Page, or an Instagram account linked to one.
 */
class ChoosableAccount extends JsonSerializableType
{
    /**
     * @var string $accountId The account's id on the platform. `channels.chooseAccounts` takes it in `accountIds`.
     */
    #[JsonProperty('accountId')]
    public string $accountId;

    /**
     * @var ?string $avatarUrl The address of the account's picture, as the platform serves it. Null when there is none.
     */
    #[JsonProperty('avatarUrl')]
    public ?string $avatarUrl;

    /**
     * @var bool $connected Whether the workspace has a channel for the account already. Choosing it reconnects that channel.
     */
    #[JsonProperty('connected')]
    public bool $connected;

    /**
     * @var ?string $displayName The account's name, when the platform shows one besides the handle. Null otherwise.
     */
    #[JsonProperty('displayName')]
    public ?string $displayName;

    /**
     * @var string $handle The account's handle on its platform.
     */
    #[JsonProperty('handle')]
    public string $handle;

    /**
     * @param array{
     *   accountId: string,
     *   connected: bool,
     *   handle: string,
     *   avatarUrl?: ?string,
     *   displayName?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->accountId = $values['accountId'];
        $this->avatarUrl = $values['avatarUrl'] ?? null;
        $this->connected = $values['connected'];
        $this->displayName = $values['displayName'] ?? null;
        $this->handle = $values['handle'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
