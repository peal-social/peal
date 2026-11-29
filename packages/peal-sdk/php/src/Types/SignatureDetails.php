<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A signature's name, text, scope and default, as a member writes them.
 */
class SignatureDetails extends JsonSerializableType
{
    /**
     * @var ?bool $isDefault True to make it the default of its scope, instead of the one that was. Left out, it is no default.
     */
    #[JsonProperty('isDefault')]
    public ?bool $isDefault;

    /**
     * @var string $name The signature's name: 60 characters at most, on one line, with no spaces at either end. No other signature of the workspace may have it, whatever its case.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var ?SignatureScope $scope What it is meant for. Left out, the whole workspace.
     */
    #[JsonProperty('scope')]
    public ?SignatureScope $scope;

    /**
     * @var string $text The text it adds, 1 to 2000 characters, with no spaces at either end.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   name: string,
     *   text: string,
     *   isDefault?: ?bool,
     *   scope?: ?SignatureScope,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->isDefault = $values['isDefault'] ?? null;
        $this->name = $values['name'];
        $this->scope = $values['scope'] ?? null;
        $this->text = $values['text'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
