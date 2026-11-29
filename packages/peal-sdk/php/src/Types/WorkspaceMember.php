<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * Someone who belongs to the workspace, with their role there.
 */
class WorkspaceMember extends JsonSerializableType
{
    /**
     * @var ?ApiKeysAtStake $apiKeysAtStake What removing the member or changing their role would revoke of the API keys they made. Only a reader who may manage members (member:update) gets it.
     */
    #[JsonProperty('apiKeysAtStake')]
    public ?ApiKeysAtStake $apiKeysAtStake;

    /**
     * @var string $email The member's email address.
     */
    #[JsonProperty('email')]
    public string $email;

    /**
     * @var DateTime $joinedAt When the member joined the workspace, in UTC (ISO 8601).
     */
    #[JsonProperty('joinedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $joinedAt;

    /**
     * @var string $name The member's name.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var string $role The member's role in the workspace: `owner`, `admin`, `editor`, `contributor` or `viewer`.
     */
    #[JsonProperty('role')]
    public string $role;

    /**
     * @var ?bool $twoStepEnabled Whether the member's account has two-step verification on. Only a reader who may manage members (member:update) gets it.
     */
    #[JsonProperty('twoStepEnabled')]
    public ?bool $twoStepEnabled;

    /**
     * @var string $userId The id of the member's user account.
     */
    #[JsonProperty('userId')]
    public string $userId;

    /**
     * @param array{
     *   email: string,
     *   joinedAt: DateTime,
     *   name: string,
     *   role: string,
     *   userId: string,
     *   apiKeysAtStake?: ?ApiKeysAtStake,
     *   twoStepEnabled?: ?bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->apiKeysAtStake = $values['apiKeysAtStake'] ?? null;
        $this->email = $values['email'];
        $this->joinedAt = $values['joinedAt'];
        $this->name = $values['name'];
        $this->role = $values['role'];
        $this->twoStepEnabled = $values['twoStepEnabled'] ?? null;
        $this->userId = $values['userId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
