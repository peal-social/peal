<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * An invitation to join the workspace, still waiting for an answer.
 */
class Invitation extends JsonSerializableType
{
    /**
     * @var DateTime $createdAt When the invitation was sent, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $email The address the invitation was sent to.
     */
    #[JsonProperty('email')]
    public string $email;

    /**
     * @var DateTime $expiresAt When the invitation's link stops working, in UTC (ISO 8601). An invitation past it stays pending until it is sent again or revoked.
     */
    #[JsonProperty('expiresAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $expiresAt;

    /**
     * @var string $id The invitation's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $inviterId The user id of the member who sent the invitation.
     */
    #[JsonProperty('inviterId')]
    public string $inviterId;

    /**
     * @var string $role The role the invitee gets on joining: `owner`, `admin`, `editor`, `contributor` or `viewer`.
     */
    #[JsonProperty('role')]
    public string $role;

    /**
     * @param array{
     *   createdAt: DateTime,
     *   email: string,
     *   expiresAt: DateTime,
     *   id: string,
     *   inviterId: string,
     *   role: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->createdAt = $values['createdAt'];
        $this->email = $values['email'];
        $this->expiresAt = $values['expiresAt'];
        $this->id = $values['id'];
        $this->inviterId = $values['inviterId'];
        $this->role = $values['role'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
