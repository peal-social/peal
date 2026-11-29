<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * How a post goes out on a LinkedIn profile or company page: its commentary is the post's text. Scheduling needs none of them; a link (`linkUrl`) needs its `linkTitle`.
 */
class LinkedInOptions extends JsonSerializableType
{
    /**
     * @var ?bool $disableReshare Keeps others from resharing the post.
     */
    #[JsonProperty('disableReshare')]
    public ?bool $disableReshare;

    /**
     * @var ?string $documentTitle The title of the document the post shows, 400 characters at most.
     */
    #[JsonProperty('documentTitle')]
    public ?string $documentTitle;

    /**
     * @var ?string $linkDescription The description of the link the post shows, 4000 characters at most.
     */
    #[JsonProperty('linkDescription')]
    public ?string $linkDescription;

    /**
     * @var ?string $linkTitle The title of the link the post shows, 400 characters at most. Needed with `linkUrl`.
     */
    #[JsonProperty('linkTitle')]
    public ?string $linkTitle;

    /**
     * @var ?string $linkUrl The address of a link the post shows, 2000 characters at most.
     */
    #[JsonProperty('linkUrl')]
    public ?string $linkUrl;

    /**
     * @var ?array<LinkedInMention> $mentions The company pages the post names, 30 at most.
     */
    #[JsonProperty('mentions'), ArrayType([LinkedInMention::class])]
    public ?array $mentions;

    /**
     * @var ?value-of<LinkedInVisibility> $visibility Who sees the post.
     */
    #[JsonProperty('visibility')]
    public ?string $visibility;

    /**
     * @param array{
     *   disableReshare?: ?bool,
     *   documentTitle?: ?string,
     *   linkDescription?: ?string,
     *   linkTitle?: ?string,
     *   linkUrl?: ?string,
     *   mentions?: ?array<LinkedInMention>,
     *   visibility?: ?value-of<LinkedInVisibility>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->disableReshare = $values['disableReshare'] ?? null;
        $this->documentTitle = $values['documentTitle'] ?? null;
        $this->linkDescription = $values['linkDescription'] ?? null;
        $this->linkTitle = $values['linkTitle'] ?? null;
        $this->linkUrl = $values['linkUrl'] ?? null;
        $this->mentions = $values['mentions'] ?? null;
        $this->visibility = $values['visibility'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
