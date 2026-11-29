<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * A block of text a workspace keeps to end its posts with. Once added, it is text of the post, counted against each platform's limit.
 */
class Signature extends JsonSerializableType
{
    /**
     * @var DateTime $createdAt When the signature was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $id The signature's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var bool $isDefault Whether new posts that ask for the default signatures (`defaultSignatures`) take it, in its scope. A scope has one default at most.
     */
    #[JsonProperty('isDefault')]
    public bool $isDefault;

    /**
     * @var string $name The signature's name. No other signature of the workspace has it, whatever its case.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var SignatureScope $scope What it is meant for.
     */
    #[JsonProperty('scope')]
    public SignatureScope $scope;

    /**
     * @var string $text The text it puts under a post's text, after a blank line.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   createdAt: DateTime,
     *   id: string,
     *   isDefault: bool,
     *   name: string,
     *   scope: SignatureScope,
     *   text: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->createdAt = $values['createdAt'];
        $this->id = $values['id'];
        $this->isDefault = $values['isDefault'];
        $this->name = $values['name'];
        $this->scope = $values['scope'];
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
