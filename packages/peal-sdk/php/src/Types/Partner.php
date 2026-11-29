<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

/**
 * A partner account, as its people and its keys read it.
 */
class Partner extends JsonSerializableType
{
    /**
     * @var ?string $accentColor The colour drawn as a line beside the logo on the hosted pages, as `#RRGGBB`. Null for Peal's own look.
     */
    #[JsonProperty('accentColor')]
    public ?string $accentColor;

    /**
     * @var DateTime $createdAt When the partner account was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $id The partner account's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?string $logoUrl The address of the logo shown on the hosted pages, loaded from there. Null when there is none.
     */
    #[JsonProperty('logoUrl')]
    public ?string $logoUrl;

    /**
     * @var string $name The partner's name, which its customers read on the hosted pages.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var array<string> $returnOrigins The origins a hosted page may send a customer back to, 20 at most.
     */
    #[JsonProperty('returnOrigins'), ArrayType(['string'])]
    public array $returnOrigins;

    /**
     * @var string $workspaceId The id of the partner's home workspace, whose plan its workspaces share.
     */
    #[JsonProperty('workspaceId')]
    public string $workspaceId;

    /**
     * @param array{
     *   createdAt: DateTime,
     *   id: string,
     *   name: string,
     *   returnOrigins: array<string>,
     *   workspaceId: string,
     *   accentColor?: ?string,
     *   logoUrl?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->accentColor = $values['accentColor'] ?? null;
        $this->createdAt = $values['createdAt'];
        $this->id = $values['id'];
        $this->logoUrl = $values['logoUrl'] ?? null;
        $this->name = $values['name'];
        $this->returnOrigins = $values['returnOrigins'];
        $this->workspaceId = $values['workspaceId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
