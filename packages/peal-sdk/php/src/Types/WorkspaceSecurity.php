<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a workspace requires of its members to reach it.
 */
class WorkspaceSecurity extends JsonSerializableType
{
    /**
     * @var ?int $membersWithoutTwoStep How many members' accounts do not have two-step verification on. Only a reader who may manage members (member:update) gets it.
     */
    #[JsonProperty('membersWithoutTwoStep')]
    public ?int $membersWithoutTwoStep;

    /**
     * @var bool $twoStepRequired Whether every member's account must have two-step verification on. A member without it is refused the workspace, in the web app, the command line and MCP clients, until they turn it on. API keys are not concerned.
     */
    #[JsonProperty('twoStepRequired')]
    public bool $twoStepRequired;

    /**
     * @param array{
     *   twoStepRequired: bool,
     *   membersWithoutTwoStep?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->membersWithoutTwoStep = $values['membersWithoutTwoStep'] ?? null;
        $this->twoStepRequired = $values['twoStepRequired'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
