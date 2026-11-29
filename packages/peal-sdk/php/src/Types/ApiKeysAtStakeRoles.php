<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * By role, how many would stop working if the member's role became that one: a key whose permissions the new role does not hold is revoked.
 */
class ApiKeysAtStakeRoles extends JsonSerializableType
{
    /**
     * @var int $admin How many would stop working if the member became an admin.
     */
    #[JsonProperty('admin')]
    public int $admin;

    /**
     * @var int $contributor How many would stop working if the member became a contributor.
     */
    #[JsonProperty('contributor')]
    public int $contributor;

    /**
     * @var int $editor How many would stop working if the member became an editor.
     */
    #[JsonProperty('editor')]
    public int $editor;

    /**
     * @var int $owner How many would stop working if the member became an owner.
     */
    #[JsonProperty('owner')]
    public int $owner;

    /**
     * @var int $viewer How many would stop working if the member became a viewer.
     */
    #[JsonProperty('viewer')]
    public int $viewer;

    /**
     * @param array{
     *   admin: int,
     *   contributor: int,
     *   editor: int,
     *   owner: int,
     *   viewer: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->admin = $values['admin'];
        $this->contributor = $values['contributor'];
        $this->editor = $values['editor'];
        $this->owner = $values['owner'];
        $this->viewer = $values['viewer'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
