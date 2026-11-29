<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Whose plan a workspace's channels count against, when not its own.
 */
class UsageSharing extends JsonSerializableType
{
    /**
     * @var string $partnerWorkspaceId The id of the partner's home workspace, whose plan this workspace is on.
     */
    #[JsonProperty('partnerWorkspaceId')]
    public string $partnerWorkspaceId;

    /**
     * @param array{
     *   partnerWorkspaceId: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->partnerWorkspaceId = $values['partnerWorkspaceId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
