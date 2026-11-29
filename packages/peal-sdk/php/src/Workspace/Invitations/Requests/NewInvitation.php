<?php

namespace Peal\Workspace\Invitations\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\Role;

class NewInvitation extends JsonSerializableType
{
    /**
     * @var string $email The address to invite, 254 characters at most. Peal emails the invitation's link there.
     */
    #[JsonProperty('email')]
    public string $email;

    /**
     * @var value-of<Role> $role The role the invitee gets on joining. Only owners invite owners.
     */
    #[JsonProperty('role')]
    public string $role;

    /**
     * @param array{
     *   email: string,
     *   role: value-of<Role>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->email = $values['email'];
        $this->role = $values['role'];
    }
}
