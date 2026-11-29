<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * What the workspace uses for one use: the provider it connected and the model asked, or null for both when it chose none, and its requests then go to the server's model, when `serverModel` says there is one, or to nobody.
 */
class AiCapabilityModel extends JsonSerializableType
{
    /**
     * @var value-of<AiCapability> $capability The use.
     */
    #[JsonProperty('capability')]
    public string $capability;

    /**
     * @var ?string $model The model asked for this use, or null when none is chosen.
     */
    #[JsonProperty('model')]
    public ?string $model;

    /**
     * @var ?value-of<AiProvider> $provider The connected provider chosen for this use, or null when none is.
     */
    #[JsonProperty('provider')]
    public ?string $provider;

    /**
     * @var bool $serverModel Whether the server's operator set up a model of their own for this use, which works for the workspace while it chooses none.
     */
    #[JsonProperty('serverModel')]
    public bool $serverModel;

    /**
     * @var ?DateTime $updatedAt When the choice was saved, in UTC (ISO 8601), or null while there is none.
     */
    #[JsonProperty('updatedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $updatedAt;

    /**
     * @param array{
     *   capability: value-of<AiCapability>,
     *   serverModel: bool,
     *   model?: ?string,
     *   provider?: ?value-of<AiProvider>,
     *   updatedAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->capability = $values['capability'];
        $this->model = $values['model'] ?? null;
        $this->provider = $values['provider'] ?? null;
        $this->serverModel = $values['serverModel'];
        $this->updatedAt = $values['updatedAt'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
