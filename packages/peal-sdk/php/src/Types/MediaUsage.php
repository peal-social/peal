<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The posts and articles that show a media, by what deleting it would do to them.
 */
class MediaUsage extends JsonSerializableType
{
    /**
     * @var array<string> $drafts The ids of the drafts that show it, which lose it when it is deleted.
     */
    #[JsonProperty('drafts'), ArrayType(['string'])]
    public array $drafts;

    /**
     * @var array<string> $scheduled The ids of the posts scheduled or publishing that show it, which keep it from being deleted.
     */
    #[JsonProperty('scheduled'), ArrayType(['string'])]
    public array $scheduled;

    /**
     * @var array<string> $draftArticles The ids of the articles not yet on their site nor on their way (drafts, failed ones and those to check) that show it, which lose it when it is deleted.
     */
    #[JsonProperty('draftArticles'), ArrayType(['string'])]
    public array $draftArticles;

    /**
     * @var array<string> $scheduledArticles The ids of the articles scheduled or publishing that show it, which keep it from being deleted.
     */
    #[JsonProperty('scheduledArticles'), ArrayType(['string'])]
    public array $scheduledArticles;

    /**
     * @param array{
     *   drafts: array<string>,
     *   scheduled: array<string>,
     *   draftArticles: array<string>,
     *   scheduledArticles: array<string>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->drafts = $values['drafts'];
        $this->scheduled = $values['scheduled'];
        $this->draftArticles = $values['draftArticles'];
        $this->scheduledArticles = $values['scheduledArticles'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
