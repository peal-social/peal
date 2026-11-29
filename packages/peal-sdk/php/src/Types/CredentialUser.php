<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class CredentialUser extends JsonSerializableType
{
    /**
     * @var ?CredentialApplication $application The OAuth client the token was issued to. Null in a session of the person's own.
     */
    #[JsonProperty('application')]
    public ?CredentialApplication $application;

    /**
     * @var ?string $impersonatedBy The user id of the staff member acting as the person, in a session they opened as them. Null otherwise.
     */
    #[JsonProperty('impersonatedBy')]
    public ?string $impersonatedBy;

    /**
     * @var string $userId The person's user id.
     */
    #[JsonProperty('userId')]
    public string $userId;

    /**
     * @param array{
     *   userId: string,
     *   application?: ?CredentialApplication,
     *   impersonatedBy?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->application = $values['application'] ?? null;
        $this->impersonatedBy = $values['impersonatedBy'] ?? null;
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
