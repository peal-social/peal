<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How many of the API keys a member made would stop working if they were removed or given another role. Keys made before Peal recorded their maker are not counted, as they stay.
 */
class ApiKeysAtStake extends JsonSerializableType
{
    /**
     * @var int $removal How many would stop working if the member were removed.
     */
    #[JsonProperty('removal')]
    public int $removal;

    /**
     * @var ApiKeysAtStakeRoles $roles By role, how many would stop working if the member's role became that one: a key whose permissions the new role does not hold is revoked.
     */
    #[JsonProperty('roles')]
    public ApiKeysAtStakeRoles $roles;

    /**
     * @param array{
     *   removal: int,
     *   roles: ApiKeysAtStakeRoles,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->removal = $values['removal'];
        $this->roles = $values['roles'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
